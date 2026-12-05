import { pool } from '../../db/pool.js'
import { withTransaction } from '../../db/withTransaction.js'
import { queryAll } from '../../db/queryAll.js'
import { AppError, notFoundError } from '../../lib/AppError.js'
import { validationError } from '../../lib/validation.js'
import { lockBooking } from '../bookings/repository.js'
import { money } from '../bookings/format.js'
import { paisa } from '../owner/money.js'
import { notifyPaymentEvent } from '../notifications/paymentNotices.js'
import * as repo from './repository.js'

// EUC-19 Track Payments (REQ-25, REQ-26; docs/booking-engine.md "Payments", srs-alignment #47).
// The platform only RECORDS payments made outside it (cash, bank transfer, JazzCash...); it never takes or moves
// money. The venue owner records an advance or balance payment on their own booking; the amount may not be more
// than the balance (EUC-19 3.1). The booking row is locked for the check and the insert, so two payments saved at
// the same moment can't overshoot the total. A wrong entry is voided with a reason, never deleted.
// The customer is notified of each one (REQ-26, UC-17).

const PAYABLE = ['held', 'confirmed', 'completed']
const MAX_YEARS_BACK = 2

const bookingNotFound = () => notFoundError('We couldn’t find that booking.')
const iso = (value) => (value instanceof Date ? value.toISOString() : (value ?? null))

// Today's date in Pakistan, 'YYYY-MM-DD'.
const karachiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date())
const yearsBefore = (day, years) => `${Number(day.slice(0, 4)) - years}${day.slice(4)}`

export function toPayment(row, { view } = {}) {
  return {
    id: row.payment_id,
    bookingId: row.booking_id,
    amount: row.amount,
    type: row.type,
    method: row.method,
    reference: row.reference ?? '',
    paidOn: row.paid_on,
    status: row.status === 'void' ? 'void' : 'recorded',
    recordedAt: iso(row.created_at),
    ...(view === 'customer' ? {} : { recordedBy: row.recorded_by_name ?? null }),
    void:
      row.status === 'void'
        ? {
            at: iso(row.voided_at),
            reason: row.void_reason,
            ...(view === 'customer' ? {} : { by: row.voided_by_name ?? null }),
          }
        : null,
  }
}

export function toSummary(s) {
  const total = paisa(s.total_amount)
  return {
    totalAmount: s.total_amount,
    advanceDue: s.advance_due,
    paid: s.paid,
    advancePaid: s.advance_paid,
    balance: s.balance,
    paymentCount: s.payment_count,
    // Nothing agreed yet (an offline booking without an amount) is not "fully paid".
    fullyPaid: total > 0 && paisa(s.balance) <= 0,
  }
}

async function history(db, bookingId, { view }) {
  const [rows, s] = await queryAll(db, [() => repo.listPayments(db, bookingId), () => repo.summary(db, bookingId)])
  return { summary: toSummary(s), payments: rows.map((r) => toPayment(r, { view })) }
}

// REQ-26: the booking's customer and its venue's owner see the history and the balance. Anyone else: 404.
export async function listPayments(user, bookingId) {
  const parties = await repo.bookingParties(pool, bookingId)
  const view = !parties
    ? null
    : parties.customer_id === user.id
      ? 'customer'
      : parties.owner_id === user.id
        ? 'owner'
        : null
  if (!view) throw bookingNotFound()
  return history(pool, bookingId, { view })
}

// REQ-48: the admin reviewing a dispute sees the payments too.
export const paymentsForAdmin = (bookingId) => history(pool, bookingId, { view: 'admin' })

function checkInput({ method, reference, paidOn }) {
  const today = karachiToday()
  const problems = []
  if (paidOn > today) problems.push({ field: 'paidOn', message: 'The payment date can’t be in the future.' })
  else if (paidOn < yearsBefore(today, MAX_YEARS_BACK))
    problems.push({ field: 'paidOn', message: `Enter a date in the last ${MAX_YEARS_BACK} years.` })
  if (method !== 'cash' && !reference)
    problems.push({ field: 'reference', message: 'Add the transaction ID, receipt or cheque number.' })
  if (problems.length) throw validationError(problems)
}

// Locks the owner's booking row (the one lock this needs; no slot change, so no lock-order question).
async function lockOwnBooking(client, user, bookingId) {
  const b = await lockBooking(client, bookingId)
  if (!b || b.owner_id !== user.id) throw bookingNotFound()
  return b
}

// EUC-19 steps 1-6.
export async function recordPayment(user, bookingId, input) {
  checkInput(input)
  return withTransaction(async (client) => {
    const b = await lockOwnBooking(client, user, bookingId)
    if (!PAYABLE.includes(b.status))
      throw new AppError(
        409,
        'NOT_PAYABLE',
        b.status === 'requested'
          ? 'Confirm the booking before recording payments on it.'
          : 'This booking is cancelled, so no new payments can be recorded on it.',
      )
    if (paisa(b.total_amount) <= 0)
      throw new AppError(
        409,
        'NO_AGREED_AMOUNT',
        'This booking has no agreed amount, so there is no balance to pay against.',
      )
    const before = await repo.summary(client, bookingId)
    // EUC-19 3.1: more than the balance due -> an error, nothing saved.
    if (paisa(input.amount) > paisa(before.balance)) {
      const message =
        paisa(before.balance) <= 0
          ? 'This booking is already fully paid.'
          : `That’s more than the balance due of ${money(before.balance)}. Enter ${money(before.balance)} or less.`
      throw new AppError(422, 'AMOUNT_EXCEEDS_BALANCE', message, [{ field: 'amount', message }])
    }
    const paymentId = await repo.insertPayment(client, { bookingId, ...input, recordedBy: user.id })
    if (input.type === 'advance') await repo.syncAdvanceAmount(client, bookingId)
    const [row, after] = await queryAll(client, [
      () => repo.findPayment(client, paymentId),
      () => repo.summary(client, bookingId),
    ])
    await notifyPaymentEvent(client, { bookingId, kind: 'recorded', payment: row, summary: after })
    return { payment: toPayment(row, { view: 'owner' }), summary: toSummary(after) }
  })
}

// A wrong entry is voided with a reason (kept in the history, out of the totals). Any booking status: a mistake on
// a cancelled or completed booking can still be corrected.
export async function voidPayment(user, bookingId, paymentId, { reason }) {
  return withTransaction(async (client) => {
    await lockOwnBooking(client, user, bookingId)
    const p = await repo.lockPayment(client, { paymentId, bookingId })
    if (!p) throw notFoundError('We couldn’t find that payment.')
    if (p.status === 'void') throw new AppError(409, 'ALREADY_VOID', 'This payment entry was already voided.')
    await repo.voidPayment(client, { paymentId, voidedBy: user.id, reason })
    if (p.type === 'advance') await repo.syncAdvanceAmount(client, bookingId)
    const [row, after] = await queryAll(client, [
      () => repo.findPayment(client, paymentId),
      () => repo.summary(client, bookingId),
    ])
    await notifyPaymentEvent(client, { bookingId, kind: 'voided', payment: row, summary: after })
    return { payment: toPayment(row, { view: 'owner' }), summary: toSummary(after) }
  })
}
