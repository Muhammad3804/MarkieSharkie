import { env } from '../../config/env.js'
import { pool } from '../../db/pool.js'
import { afterCommit, withTransaction } from '../../db/withTransaction.js'
import { emitSlotChanges } from '../../realtime/index.js'
import { queryAll } from '../../db/queryAll.js'
import { absolute } from '../venues/mappers.js'
import { AppError, notFoundError } from '../../lib/AppError.js'
import { validationError } from '../../lib/validation.js'
import { MAX_ADD_ON_QUANTITY, MIN_GUESTS, policyTiers, priceBooking, refundOnCancel } from './pricing.js'
import * as repo from './repository.js'
import { deliverQuietly, queueBookingEmails, retryBookingEmails } from './bookingEmails.js'
import { REJECTED_PREFIX } from './format.js'
import { notifyBookingEvent } from '../notifications/bookingNotices.js'

// The booking engine (EUC-14, 15, 16, 24, SYS-01; docs/booking-engine.md, srs-alignment #1, #20, #38).
//
//   slot:    available --hold--> held --book--> booked --cancel / reject / expire--> available
//            (a hold past held_until counts as available: lazy release, plus the 30 s job)
//   booking: requested --owner confirms--> confirmed --event date passes--> completed
//            requested --owner rejects / customer cancels / event date passes--> cancelled (closed_as says which)
//            confirmed --customer cancels before the event date--> cancelled
// Anything else is 409 INVALID_TRANSITION. Every change locks the slot row, then the booking row, and writes
// booking_events in the same transaction. The DB constraints (one active booking per slot, no overlapping slots)
// are the last line of defence: a lost race is a 409, never a 500.

export const EXPIRED_REASON = 'Expired: the venue did not respond before the event date'
export { REJECTED_PREFIX }
export { bookingReference } from './format.js'
export const slotTypeOf = (startTime) => (startTime < '17:00' ? 'lunch' : 'dinner')
const iso = (value) => (value instanceof Date ? value.toISOString() : (value ?? null))
const notFound = () => notFoundError('We couldn’t find that booking.')
const unavailableVenue = () => notFoundError('This venue isn’t taking bookings right now.')
const invalidTransition = (status, action) =>
  new AppError(409, 'INVALID_TRANSITION', `This booking is ${status}, so it can’t be ${action}. Refresh the page.`)

// A race lost at the database (unique active booking per slot / no overlapping slot) is a 409, not a 500.
export function mapRace(err) {
  if (err?.code === '23505' || err?.code === '23P01') {
    return new AppError(409, 'SLOT_TAKEN', 'Someone else just booked this slot. Pick another date, time or hall.')
  }
  return err
}

// ---------------------------------------------------------------- holds (REQ-18, EUC-14 steps 1-3)

export async function holdSlot(user, slotId) {
  return withTransaction(async (client) => {
    const slot = await repo.lockSlot(client, slotId)
    if (!slot) throw notFoundError('We couldn’t find that time slot.')
    const venue = await repo.findBookableVenue(client, slot.venue_id)
    if (!venue?.bookable) throw unavailableVenue()
    if (slot.is_past) throw new AppError(409, 'PAST_DATE', 'That date has passed. Pick a date from today on.')
    const mine = slot.status === 'held' && slot.held_by === user.id && !slot.hold_expired
    const free = slot.status === 'available' || (slot.status === 'held' && slot.hold_expired)
    if (!free && !mine) {
      const message =
        slot.status === 'held'
          ? 'Someone else is booking this slot right now.'
          : slot.status === 'blocked'
            ? 'The venue isn’t taking bookings for this slot.'
            : 'This slot is already booked.'
      const alternatives = await repo.alternatives(client, {
        venueId: slot.venue_id,
        hallId: slot.hall_id,
        date: slot.date,
        startTime: slot.start_time,
      })
      throw new AppError(409, 'SLOT_UNAVAILABLE', message, { alternatives })
    }
    const released = await repo.releaseOtherHolds(client, {
      customerId: user.id,
      venueId: slot.venue_id,
      exceptSlotId: slotId,
    })
    // An own running hold is kept as it is (not extended), so the timer can't be reset forever.
    const held = mine ? null : await repo.setHold(client, { slotId, customerId: user.id, minutes: env.slotHoldMinutes })
    const heldUntil = held ? held.held_until : slot.held_until
    // REQ-16 / REQ-18: everyone watching the venue sees the slot taken (and this customer's other hold freed).
    await afterCommit(client, () => emitSlotChanges([...released, ...(held ? [held] : [])]))
    return {
      hold: {
        slotId,
        venueId: slot.venue_id,
        hallId: slot.hall_id,
        date: slot.date,
        slotType: slotTypeOf(slot.start_time),
        startTime: slot.start_time,
        endTime: slot.end_time,
        heldUntil: iso(heldUntil),
      },
    }
  })
}

export async function releaseHold(user, slotId) {
  await withTransaction(async (client) => {
    const slot = await repo.lockSlot(client, slotId)
    if (slot?.status === 'held' && slot.held_by === user.id) {
      const freed = await repo.setSlotStatus(client, slotId, 'available')
      await afterCommit(client, () => emitSlotChanges([freed]))
    }
  })
}

// REQ-18 "customer leaves without confirming": the realtime layer calls this when a customer's last live connection
// has been gone for its grace period. -> how many holds were released.
export async function releaseHoldsOfCustomer(customerId) {
  const freed = await repo.releaseHoldsOf(pool, customerId)
  emitSlotChanges(freed)
  return freed.length
}

// ---------------------------------------------------------------- book (REQ-19, REQ-20, EUC-14 steps 4-6, EUC-24)

// EUC-14 / REQ-19: the request is saved, then the customer's receipt and the owner's "new request" email go out
// after the commit (bookingEmails.js). A mail problem never affects the booking (NFR-2).
export async function createBooking(user, body) {
  const { emailIds, ...result } = await createBookingTx(user, body)
  await deliverQuietly(emailIds)
  return result
}

async function createBookingTx(user, body) {
  try {
    return await withTransaction(async (client) => {
      const slot = await repo.lockSlot(client, body.slotId)
      if (!slot) throw notFoundError('We couldn’t find that time slot.')
      if (slot.status !== 'held' || slot.held_by !== user.id || slot.hold_expired) {
        throw new AppError(409, 'HOLD_EXPIRED', 'Your hold on this slot has expired. Pick the slot again to continue.')
      }
      const venue = await repo.findBookableVenue(client, slot.venue_id)
      if (!venue?.bookable) throw unavailableVenue()
      if (slot.is_past) throw new AppError(409, 'PAST_DATE', 'That date has passed. Pick a date from today on.')

      const problems = []
      const hall = await repo.findHall(client, slot.hall_id)
      if (body.guestCount < MIN_GUESTS)
        problems.push({ field: 'guestCount', message: `Bookings start at ${MIN_GUESTS} guests.` })
      if (body.guestCount > hall.capacity)
        problems.push({
          field: 'guestCount',
          message: `${hall.name} holds up to ${hall.capacity.toLocaleString('en-US')} guests. Pick a larger hall or fewer guests.`,
        })
      let menu = null
      if (body.menuPackageId) {
        menu = await repo.findLiveMenu(client, { venueId: venue.venue_id, menuId: body.menuPackageId })
        if (!menu)
          problems.push({ field: 'menuPackageId', message: 'That menu is no longer offered. Pick another one.' })
      } else if ((await repo.countLiveMenus(client, venue.venue_id)) > 0) {
        problems.push({ field: 'menuPackageId', message: 'Pick a menu.' })
      }
      const wanted = body.addOns.filter((a) => a.quantity > 0)
      const rows = wanted.length
        ? await repo.findLiveAddOns(client, { venueId: venue.venue_id, ids: wanted.map((a) => a.addOnId) })
        : []
      const byId = new Map(rows.map((r) => [r.add_on_id, r]))
      wanted.forEach((a, i) => {
        if (!byId.has(a.addOnId))
          problems.push({ field: `addOns.${i}`, message: 'One of the add-ons is no longer available. Remove it.' })
      })
      if (problems.length) throw validationError(problems)

      const price = priceBooking({
        guests: body.guestCount,
        menu,
        addOns: wanted.map((a) => ({ row: byId.get(a.addOnId), quantity: a.quantity })),
        advancePercent: venue.advance_percent,
      })
      const { bookingId, emailIds } = await insertRequestedBooking(client, { user, slot, venue, menu, price, body })
      return { booking: await loadBooking(client, bookingId, { view: 'customer' }), emailIds }
    })
  } catch (err) {
    throw mapRace(err)
  }
}

// The second half of a booking request, shared by the booking flow and booking an agreed quotation (EUC-18): the
// cancellation policy snapshot, the row, its add-ons, the slot booked (emitted after the commit), the history event,
// the emails and the owner's notification. The slot must be locked by the caller. -> { bookingId, emailIds }
export async function insertRequestedBooking(client, { user, slot, venue, menu, price, body }) {
  const tiers = venue.cancellation_policy === 'custom' ? await repo.findTiers(client, venue.venue_id) : []
  const policySnapshot = {
    policy: venue.cancellation_policy,
    tiers: policyTiers(venue.cancellation_policy, tiers),
    note: venue.cancellation_note,
  }
  const bookingId = await repo.insertBooking(client, {
    slotId: slot.slot_id,
    customerId: user.id,
    venueId: venue.venue_id,
    hallId: slot.hall_id,
    menuId: menu?.menu_id ?? null,
    menuPricePerHead: price.menuPricePerHead,
    eventType: body.eventType,
    guests: body.guestCount,
    billable: price.billable,
    total: price.total,
    hallCharge: price.hallCharge,
    advancePercent: venue.advance_percent,
    advanceDue: price.advanceDue,
    policySnapshot,
    notes: body.specialRequests || null,
    eventName: body.eventName,
    hostName: body.hostName,
    hostPhone: body.hostPhone,
  })
  await repo.insertBookingAddOns(client, bookingId, price.addOns)
  const booked = await repo.setSlotStatus(client, slot.slot_id, 'booked')
  await afterCommit(client, () => emitSlotChanges([booked])) // REQ-19 "update the calendar in real time"
  await repo.insertEvent(client, { bookingId, to: 'requested', actorId: user.id, actorRole: 'customer' })
  const emailIds = await queueBookingEmails(client, bookingId, 'requested')
  await notifyBookingEvent(client, bookingId, 'requested') // REQ-19 "notify the Venue Owner", REQ-45
  return { bookingId, emailIds }
}

// ---------------------------------------------------------------- reads

function toBooking(row, addOns = [], events = null, { view }) {
  const snapshot = row.policy_snapshot ?? { policy: 'strict', tiers: [], note: null }
  const closedAs = row.closed_as
  return {
    bookingId: row.booking_id,
    slotId: row.slot_id,
    venueId: row.venue_id,
    venueName: row.venue_name,
    venueCity: row.venue_city,
    coverUrl: row.cover_url ?? null,
    hallId: row.hall_id,
    hallName: row.hall_name,
    date: row.event_date,
    slotType: slotTypeOf(row.start_time),
    startTime: row.start_time,
    endTime: row.end_time,
    status: row.status,
    closedAs,
    source: row.source,
    eventType: row.event_type,
    eventName: row.event_name ?? '',
    hostName: row.host_name ?? row.client_name ?? '',
    hostPhone: row.host_phone ?? row.client_phone ?? '',
    specialRequests: row.customer_notes ?? '',
    guestCount: row.guest_count,
    billableGuests: row.billable_guests ?? row.guest_count,
    menuPackageId: row.menu_package_id,
    menuName: row.menu_name,
    menuPricePerHead: row.menu_price_per_head,
    hallCharge: row.hall_charge,
    addOns: addOns.map((a) => ({
      addOnId: a.add_on_id,
      name: a.name,
      type: a.type,
      quantity: a.quantity,
      unitPrice: a.unit_price,
    })),
    totalAmount: row.total_amount,
    advancePercent: row.advance_percent ?? 0,
    advanceDue: row.advance_due,
    advanceAmount: row.advance_amount,
    // EUC-19 / REQ-26: recorded payments (void entries excluded) and what is still due.
    amountPaid: row.amount_paid,
    balanceDue: row.balance_due,
    // EUC-32 / REQ-46: outdoor venue or hall, the active weather advisory (or null), and the latest forecast check.
    outdoor: row.outdoor,
    weather: row.outdoor
      ? {
          advisory: row.weather_advisory
            ? { ...row.weather_advisory, updatedAt: new Date(row.weather_advisory.updatedAt).toISOString() }
            : null,
          check: row.weather_check
            ? {
                status: row.weather_check.status,
                checkedAt: new Date(row.weather_check.checkedAt).toISOString(),
                summary: row.weather_check.summary ?? null,
              }
            : null,
        }
      : null,
    cancellationReason: row.cancellation_reason,
    refundPercent: row.refund_percent,
    refundAmount: row.refund_amount,
    policy: snapshot,
    // EUC-29: the customer's review of this booking (one per booking), or null. A review an admin hid (REQ-44) is
    // shown to its author as hidden; the owner doesn't see it.
    review:
      row.review && !(view === 'owner' && row.review.hidden)
        ? {
            id: row.review.id,
            rating: row.review.rating,
            comment: row.review.comment ?? '',
            createdAt: new Date(row.review.createdAt).toISOString(), // jsonb gives Postgres's own format
            hidden: row.review.hidden,
          }
        : null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    // The owner needs to reach the customer; the customer already knows themselves (NFR-8: no extra exposure).
    // The customer reaches the venue on its business number once the venue has confirmed (EUC-32 step 6).
    ...(view === 'customer' && ['confirmed', 'completed'].includes(row.status) ? { venuePhone: row.venue_phone } : {}),
    ...(view === 'owner'
      ? {
          customer: {
            name: row.customer_name ?? row.client_name,
            phone: row.customer_phone ?? row.client_phone,
            email: row.customer_email,
          },
        }
      : {}),
    ...(events
      ? {
          events: events.map((e) => ({
            from: e.from_status,
            to: e.to_status,
            by: e.actor_role,
            byName: e.actor_role === 'system' ? null : e.actor_name,
            reason: e.reason,
            at: iso(e.created_at),
          })),
        }
      : {}),
  }
}

export async function loadBooking(db, bookingId, { view, origin = null }) {
  const row = await repo.findBooking(db, bookingId)
  const [addOns, events] = await queryAll(db, [
    () => repo.bookingAddOns(db, [bookingId]),
    () => repo.bookingEvents(db, bookingId),
  ])
  const out = toBooking(row, addOns, events, { view })
  out.coverUrl = row.cover_url ? absolute(origin, row.cover_url) : null
  return out
}

async function withAddOns(db, rows, { view, origin }) {
  const addOns = rows.length
    ? await repo.bookingAddOns(
        db,
        rows.map((r) => r.booking_id),
      )
    : []
  return rows.map((row) => {
    const out = toBooking(
      row,
      addOns.filter((a) => a.booking_id === row.booking_id),
      null,
      { view },
    )
    out.coverUrl = row.cover_url ? absolute(origin, row.cover_url) : null
    return out
  })
}

// The nightly jobs, run lazily before reads so a stale request never shows as pending (docs/booking-engine.md).
export const settle = (db = pool) => repo.settleBookings(db, EXPIRED_REASON)

export async function listMyBookings(user, { page, pageSize }, { origin }) {
  await settle()
  const rows = await repo.listCustomerBookings(pool, user.id, { limit: pageSize, offset: (page - 1) * pageSize })
  const total = rows[0]?.total ?? 0
  return {
    data: await withAddOns(pool, rows, { view: 'customer', origin }),
    page,
    pageSize,
    total,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
  }
}

// The booking's customer, or the owner of its venue. Anyone else gets 404 (ids can't be probed).
export async function getBooking(user, bookingId, { origin }) {
  await settle()
  const row = await repo.findBooking(pool, bookingId)
  if (!row) throw notFound()
  const view = row.customer_id === user.id ? 'customer' : row.owner_id === user.id ? 'owner' : null
  if (!view) throw notFound()
  return { booking: await loadBooking(pool, bookingId, { view, origin }) }
}

export async function listOwnerBookings(user, { status, venueId, page, pageSize }, { origin }) {
  await settle()
  const rows = await repo.listOwnerBookings(pool, user.id, {
    status,
    venueId,
    limit: pageSize,
    offset: (page - 1) * pageSize,
  })
  const total = rows[0]?.total ?? 0
  return {
    data: await withAddOns(pool, rows, { view: 'owner', origin }),
    page,
    pageSize,
    total,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
    counts: await repo.ownerCounts(pool, user.id),
  }
}

// ---------------------------------------------------------------- transitions (EUC-15, EUC-16)

// Locks the slot, then the booking; settles it first (an expired request can't be confirmed).
export async function lockForChange(client, bookingId) {
  const slotId = await repo.findSlotIdOfBooking(client, bookingId)
  if (!slotId) throw notFound()
  await repo.lockSlot(client, slotId)
  await repo.settleBookings(client, EXPIRED_REASON)
  const booking = await repo.lockBooking(client, bookingId)
  if (!booking) throw notFound()
  return booking
}

// EUC-16 / REQ-22: the customer cancels before the event date. The refund is recorded from the policy snapshot.
export async function cancelBooking(user, bookingId, { reason }, { origin }) {
  const { emailIds, ...result } = await withTransaction(async (client) => {
    const b = await lockForChange(client, bookingId)
    if (b.customer_id !== user.id) throw notFound()
    if (!['requested', 'held', 'confirmed'].includes(b.status)) throw invalidTransition(b.status, 'cancelled')
    if (b.days_before <= 0)
      throw new AppError(409, 'INVALID_TRANSITION', 'Bookings can only be cancelled before the event date.')
    const refund = refundOnCancel({
      snapshot: b.policy_snapshot,
      advanceDue: b.advance_due,
      wasConfirmed: b.status === 'confirmed',
      daysBefore: b.days_before,
    })
    await repo.closeBooking(client, {
      bookingId,
      closedAs: 'cancelled',
      reason,
      refundPercent: refund.percent,
      refundAmount: refund.amount,
    })
    const freed = await repo.setSlotStatus(client, b.slot_id, 'available')
    await afterCommit(client, () => emitSlotChanges([freed]))
    await repo.insertEvent(client, {
      bookingId,
      from: b.status,
      to: 'cancelled',
      actorId: user.id,
      actorRole: 'customer',
      reason,
    })
    const emailIds = await queueBookingEmails(client, bookingId, 'cancelled') // REQ-22 "owner notified"
    await notifyBookingEvent(client, bookingId, 'cancelled')
    return { booking: await loadBooking(client, bookingId, { view: 'customer', origin }), emailIds }
  })
  await deliverQuietly(emailIds)
  return result
}

// change() makes the transition and returns the email kind for the customer ('confirmed' | 'declined').
async function ownerTransition(user, bookingId, { origin }, change) {
  const { emailIds, ...result } = await withTransaction(async (client) => {
    const b = await lockForChange(client, bookingId)
    if (b.owner_id !== user.id) throw notFound()
    const kind = await change(client, b)
    const emailIds = await queueBookingEmails(client, bookingId, kind)
    await notifyBookingEvent(client, bookingId, kind)
    return { booking: await loadBooking(client, bookingId, { view: 'owner', origin }), emailIds }
  })
  await deliverQuietly(emailIds)
  return result
}

// EUC-15 / REQ-21: confirm (requested -> confirmed directly; payments are recorded on confirmed bookings, #38, #47).
export const confirmBooking = (user, bookingId, ctx) =>
  ownerTransition(user, bookingId, ctx, async (client, b) => {
    if (!['requested', 'held'].includes(b.status)) throw invalidTransition(b.status, 'confirmed')
    await repo.setBookingStatus(client, bookingId, 'confirmed')
    await repo.insertEvent(client, {
      bookingId,
      from: b.status,
      to: 'confirmed',
      actorId: user.id,
      actorRole: 'venue_owner',
    })
    return 'confirmed'
  })

// EUC-15 3.1: reject with a reason; the slot is free again.
export const rejectBooking = (user, bookingId, { reason }, ctx) =>
  ownerTransition(user, bookingId, ctx, async (client, b) => {
    if (!['requested', 'held'].includes(b.status)) throw invalidTransition(b.status, 'rejected')
    await repo.closeBooking(client, {
      bookingId,
      closedAs: 'rejected',
      reason: `${REJECTED_PREFIX}${reason}`,
      refundPercent: 0,
      refundAmount: '0.00',
    })
    const freed = await repo.setSlotStatus(client, b.slot_id, 'available')
    await afterCommit(client, () => emitSlotChanges([freed]))
    await repo.insertEvent(client, {
      bookingId,
      from: b.status,
      to: 'cancelled',
      actorId: user.id,
      actorRole: 'venue_owner',
      reason,
    })
    return 'declined'
  })

// ---------------------------------------------------------------- jobs (REQ-18)

// The 30 s job: expired holds back to available, stale requests expired, past events completed (both queue their
// emails in the same statement), then any unsent booking emails delivered.
export async function runBookingJobs() {
  const released = await repo.releaseExpiredHolds(pool)
  emitSlotChanges(released) // already committed (one statement on the pool)
  const settled = await settle()
  const emails = await retryBookingEmails()
  return { released: released.length, ...settled, emails }
}

export { MAX_ADD_ON_QUANTITY }
