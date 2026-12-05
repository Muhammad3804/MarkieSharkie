import { pool } from '../../db/pool.js'
import { withTransaction } from '../../db/withTransaction.js'
import { AppError, notFoundError } from '../../lib/AppError.js'
import { validationError } from '../../lib/validation.js'
import { absolute } from '../venues/mappers.js'
import * as bookingsRepo from '../bookings/repository.js'
import { insertRequestedBooking, loadBooking, mapRace, slotTypeOf } from '../bookings/service.js'
import { deliverQuietly } from '../bookings/bookingEmails.js'
import { MIN_GUESTS, priceBooking } from '../bookings/pricing.js'
import { money as fromPaisa, paisa } from '../owner/money.js'
import { money as rupees } from '../bookings/format.js'
import { notifyQuotationEvent } from '../notifications/quotationNotices.js'
import * as repo from './repository.js'

// EUC-18 Negotiate Quotation (REQ-24; docs/booking-engine.md "Quotation", srs-alignment #2, #48).
//
//   request (customer: venue + slot + event details) --owner quotes amount, terms, valid until--> round 1 proposed
//   a proposed round --the other side--> accept | reject | counter (the round becomes 'countered', a new round
//   is proposed) ... until one side accepts or rejects. A proposed round past its valid-until date expires (5.1).
//   accepted --customer books at the agreed amount--> booked (a normal booking request the owner confirms).
//
// Only the side that did NOT make the round waiting for an answer may answer it (403 NOT_YOUR_TURN); the database
// allows one waiting round per negotiation. Every change locks the request row. The customer may withdraw an open
// request; the owner may turn one down before quoting. Nothing here holds the slot: someone else can still book it.

const MAX_ROUNDS = 10
const OWNER_VALIDITY_MAX_DAYS = 90
const CUSTOMER_COUNTER_DAYS = 7 // how long the owner has to answer a customer's counter-offer

const notFound = () => notFoundError('We couldn’t find that quotation.')
const iso = (value) => (value instanceof Date ? value.toISOString() : (value ?? null))
const karachiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date())
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const notYourTurn = (message = 'It’s the other side’s turn to reply. Wait for their answer.') =>
  new AppError(403, 'NOT_YOUR_TURN', message)
const closedError = (status) =>
  new AppError(
    409,
    'QUOTATION_CLOSED',
    {
      accepted: 'This quotation was already accepted. Book it at the agreed price.',
      booked: 'This quotation was already booked.',
      rejected: 'This quotation was rejected, so it’s closed.',
      expired: 'This quotation expired, so it’s closed. Request a new one.',
      withdrawn: 'This request was withdrawn, so it’s closed.',
    }[status] ?? 'This quotation is closed.',
  )

// ---------------------------------------------------------------- shape

function toRound(q) {
  return {
    id: q.quotation_id,
    round: q.round,
    amount: q.amount,
    terms: q.terms ?? '',
    validUntil: q.valid_until,
    status: q.status,
    proposedBy: q.proposed_by,
    createdAt: iso(q.created_at),
  }
}

// The standard price (menu × guests) for reference, so both sides can see how far the offer is from it.
function listPrice(r) {
  if (!r.menu_price_per_head) return null
  const price = priceBooking({
    guests: r.guest_count,
    menu: { price_per_head: r.menu_price_per_head, min_guests: r.menu_min_guests },
    addOns: [],
    advancePercent: 0,
  })
  return price.total
}

function toThread(r, rounds, { view, origin }) {
  const live = rounds.find((q) => q.status === 'proposed') ?? null
  const accepted = rounds.find((q) => q.status === 'accepted') ?? null
  return {
    id: r.request_id,
    status: r.status,
    turn: r.turn, // 'customer' | 'venue_owner' | null once closed
    view,
    venue: {
      id: r.venue_id,
      name: r.venue_name,
      city: r.venue_city,
      coverUrl: r.cover_url ? absolute(origin, r.cover_url) : null,
    },
    hall: r.hall_id ? { id: r.hall_id, name: r.hall_name, capacity: r.hall_capacity } : null,
    slot: {
      id: r.slot_id,
      date: r.event_date,
      startTime: r.start_time,
      endTime: r.end_time,
      slotType: slotTypeOf(r.start_time),
      free: r.slot_free, // someone else may have booked it meanwhile
    },
    eventType: r.event_type,
    guestCount: r.guest_count,
    menu: r.menu_package_id ? { id: r.menu_package_id, name: r.menu_name, pricePerHead: r.menu_price_per_head } : null,
    listPrice: listPrice(r),
    message: r.message ?? '',
    rounds: rounds.map(toRound),
    current: live ? toRound(live) : null,
    agreedAmount: accepted?.amount ?? null,
    closedBy: r.closed_by,
    closeReason: r.close_reason,
    bookingId: r.booking_id,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    closedAt: iso(r.closed_at),
    // The owner needs to reach the customer (as on a booking); the customer knows themselves (NFR-8).
    ...(view === 'customer' ? {} : { customer: { name: r.customer_name, phone: r.customer_phone } }),
  }
}

async function threads(db, rows, ctx) {
  const rounds = await repo.roundsOf(
    db,
    rows.map((r) => r.request_id),
  )
  return rows.map((r) =>
    toThread(
      r,
      rounds.filter((q) => q.request_id === r.request_id),
      ctx,
    ),
  )
}

async function loadThread(db, requestId, ctx) {
  const row = await repo.findRequest(db, requestId)
  return (await threads(db, [row], ctx))[0]
}

// ---------------------------------------------------------------- expiry (EUC-18 5.1)

// Rounds past their valid-until date, and requests whose event date passed while open, expire; both sides are told.
// Run lazily before reads and changes, and by the 30 s booking job.
export async function expireQuotations() {
  return withTransaction(async (client) => {
    const gone = await repo.expireDue(client)
    for (const { request_id: requestId, quotation_id: quotationId } of gone) {
      const r = await repo.findRequest(client, requestId)
      const round = quotationId
        ? (await repo.roundsOf(client, [requestId])).find((q) => q.quotation_id === quotationId)
        : null
      await notifyQuotationEvent(client, r, 'expired', { round })
    }
    return gone.length
  })
}

// ---------------------------------------------------------------- reads

function whoIs(user, r) {
  if (r.customer_id === user.id) return 'customer'
  if (r.owner_id === user.id) return 'venue_owner'
  return null
}

export async function getQuotation(user, requestId, { origin }) {
  await expireQuotations()
  const row = await repo.findRequest(pool, requestId)
  const view = row && whoIs(user, row)
  if (!view) throw notFound()
  return { quotation: (await threads(pool, [row], { view, origin }))[0] }
}

export async function listMyQuotations(user, { status, page, pageSize }, { origin }) {
  await expireQuotations()
  const rows = await repo.listCustomerRequests(pool, user.id, {
    status,
    limit: pageSize,
    offset: (page - 1) * pageSize,
  })
  const total = rows[0]?.total ?? 0
  return {
    data: await threads(pool, rows, { view: 'customer', origin }),
    page,
    pageSize,
    total,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
  }
}

export async function listOwnerQuotations(user, { tab, venueId, page, pageSize }, { origin }) {
  await expireQuotations()
  const rows = await repo.listOwnerRequests(pool, user.id, {
    tab,
    venueId,
    limit: pageSize,
    offset: (page - 1) * pageSize,
  })
  const total = rows[0]?.total ?? 0
  return {
    data: await threads(pool, rows, { view: 'venue_owner', origin }),
    page,
    pageSize,
    total,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
    counts: await repo.ownerCounts(pool, user.id),
  }
}

// REQ-48: the admin reviewing a dispute sees the quotations behind the booking.
export async function quotationsForBooking(bookingId) {
  const ids = await repo.requestsOfBooking(pool, bookingId)
  const out = []
  for (const id of ids) out.push(await loadThread(pool, id, { view: 'admin', origin: null }))
  return out
}

// ---------------------------------------------------------------- steps 1-3: the request

export async function requestQuotation(user, body, { origin }) {
  try {
    return await withTransaction(async (client) => {
      const slot = await bookingsRepo.lockSlot(client, body.slotId)
      if (!slot) throw notFoundError('We couldn’t find that time slot.')
      const venue = await bookingsRepo.findBookableVenue(client, slot.venue_id)
      if (!venue?.bookable) throw notFoundError('This venue isn’t taking bookings right now.')
      if (slot.is_past) throw new AppError(409, 'PAST_DATE', 'That date has passed. Pick a date from today on.')
      if (slot.status === 'booked' || slot.status === 'blocked') {
        const alternatives = await bookingsRepo.alternatives(client, {
          venueId: slot.venue_id,
          hallId: slot.hall_id,
          date: slot.date,
          startTime: slot.start_time,
        })
        throw new AppError(
          409,
          'SLOT_UNAVAILABLE',
          slot.status === 'booked' ? 'This slot is already booked.' : 'The venue isn’t taking bookings for this slot.',
          { alternatives },
        )
      }
      const problems = []
      const hall = await bookingsRepo.findHall(client, slot.hall_id)
      if (body.guestCount < MIN_GUESTS)
        problems.push({ field: 'guestCount', message: `Events start at ${MIN_GUESTS} guests.` })
      if (hall && body.guestCount > hall.capacity)
        problems.push({
          field: 'guestCount',
          message: `${hall.name} holds up to ${hall.capacity.toLocaleString('en-US')} guests. Pick a larger hall or fewer guests.`,
        })
      if (body.menuPackageId) {
        const menu = await bookingsRepo.findLiveMenu(client, { venueId: venue.venue_id, menuId: body.menuPackageId })
        if (!menu)
          problems.push({ field: 'menuPackageId', message: 'That menu is no longer offered. Pick another one.' })
      }
      if (problems.length) throw validationError(problems)

      const requestId = await repo.insertRequest(client, { ...body, customerId: user.id, venueId: venue.venue_id })
      const row = await repo.findRequest(client, requestId)
      await notifyQuotationEvent(client, row, 'requested') // step 3
      return { quotation: await loadThread(client, requestId, { view: 'customer', origin }) }
    })
  } catch (err) {
    if (err?.code === '23505')
      throw new AppError(
        409,
        'ALREADY_REQUESTED',
        'You already have a quotation in progress for this slot. Open it from Quotations.',
      )
    throw err
  }
}

// ---------------------------------------------------------------- steps 4-8: answering

// Locks the request; checks it's this user's, still open, and (unless `anyTurn`) their turn.
async function lockForAnswer(client, user, requestId, { anyTurn = false } = {}) {
  const r = await repo.lockRequest(client, requestId)
  const role = r && whoIs(user, r)
  if (!role) throw notFound()
  if (r.status !== 'open') throw closedError(r.status)
  const live = await repo.liveRound(client, requestId)
  if (live?.is_expired)
    throw new AppError(409, 'QUOTATION_EXPIRED', 'This quotation has passed its valid-until date. Reload the page.')
  const turn = live ? (live.proposed_by === 'venue_owner' ? 'customer' : 'venue_owner') : 'venue_owner'
  if (!anyTurn && turn !== role) throw notYourTurn()
  return { r, role, live }
}

const finish = async (client, requestId, role, { origin }) => ({
  quotation: await loadThread(client, requestId, { view: role, origin }),
})

// Step 4 (the owner's quotation) and step 7 (a counter-offer by either side).
export async function makeOffer(user, requestId, { amount, terms, validUntil }, { origin }) {
  await expireQuotations()
  return withTransaction(async (client) => {
    const { r, role, live } = await lockForAnswer(client, user, requestId)
    const today = karachiToday()
    let until
    if (role === 'venue_owner') {
      if (!validUntil) throw validationError([{ field: 'validUntil', message: 'Say how long this price is valid.' }])
      if (validUntil < today)
        throw validationError([{ field: 'validUntil', message: 'The valid-until date can’t be in the past.' }])
      if (validUntil > r.event_date)
        throw validationError([
          { field: 'validUntil', message: 'The quotation can’t stay valid after the event date.' },
        ])
      if (validUntil > addDays(today, OWNER_VALIDITY_MAX_DAYS))
        throw validationError([
          { field: 'validUntil', message: `Keep it within ${OWNER_VALIDITY_MAX_DAYS} days from today.` },
        ])
      until = validUntil
    } else {
      if (validUntil)
        throw validationError([{ field: 'validUntil', message: 'Only the venue sets how long a price is valid.' }])
      if (!live) throw notYourTurn('Wait for the venue’s quotation first.')
      until = [addDays(today, CUSTOMER_COUNTER_DAYS), r.event_date].sort()[0]
    }
    const last = await repo.lastRound(client, requestId)
    const round = (last?.round ?? 0) + 1
    if (round > MAX_ROUNDS)
      throw new AppError(
        409,
        'TOO_MANY_ROUNDS',
        `After ${MAX_ROUNDS} offers, accept or reject the latest one, or talk to each other directly.`,
      )
    if (live) await repo.setRoundStatus(client, live.quotation_id, 'countered')
    await repo.insertRound(client, {
      requestId,
      amount,
      terms,
      validUntil: until,
      round,
      proposedBy: role,
      previousId: last?.quotation_id,
    })
    await repo.touchRequest(client, requestId)
    const row = await repo.findRequest(client, requestId)
    await notifyQuotationEvent(client, row, role === 'venue_owner' ? 'quoted' : 'countered', {
      round: { round, amount, valid_until: until },
    })
    return finish(client, requestId, role, { origin })
  })
}

// Step 6 / 7: accept the round waiting for this user's answer.
export async function acceptQuotation(user, requestId, { origin }) {
  await expireQuotations()
  return withTransaction(async (client) => {
    const { role, live } = await lockForAnswer(client, user, requestId)
    if (!live) throw notYourTurn('There is no quotation to accept yet.')
    await repo.setRoundStatus(client, live.quotation_id, 'accepted')
    await repo.closeRequest(client, { requestId, status: 'accepted', closedBy: role })
    const row = await repo.findRequest(client, requestId)
    await notifyQuotationEvent(client, row, 'accepted', { round: live, actor: role }) // step 8
    return finish(client, requestId, role, { origin })
  })
}

// Step 6 / 7: reject. The owner may also turn a request down before quoting.
export async function rejectQuotation(user, requestId, { reason }, { origin }) {
  await expireQuotations()
  return withTransaction(async (client) => {
    const { role, live } = await lockForAnswer(client, user, requestId)
    if (!live && role !== 'venue_owner') throw notYourTurn('Wait for the venue’s quotation first.')
    if (live) await repo.setRoundStatus(client, live.quotation_id, 'rejected')
    await repo.closeRequest(client, { requestId, status: 'rejected', closedBy: role, reason: reason || null })
    const row = await repo.findRequest(client, requestId)
    await notifyQuotationEvent(client, row, 'rejected', { round: live, actor: role, reason }) // step 8
    return finish(client, requestId, role, { origin })
  })
}

// The customer stops an open negotiation at any point (a waiting round, whoever made it, is closed as rejected).
export async function withdrawQuotation(user, requestId, { reason }, { origin }) {
  await expireQuotations()
  return withTransaction(async (client) => {
    const { role, live } = await lockForAnswer(client, user, requestId, { anyTurn: true })
    if (role !== 'customer') throw new AppError(403, 'FORBIDDEN', 'Only the customer can withdraw a request.')
    if (live) await repo.setRoundStatus(client, live.quotation_id, 'rejected')
    await repo.closeRequest(client, { requestId, status: 'withdrawn', closedBy: 'customer', reason: reason || null })
    const row = await repo.findRequest(client, requestId)
    await notifyQuotationEvent(client, row, 'withdrawn', { reason })
    return finish(client, requestId, role, { origin })
  })
}

// ---------------------------------------------------------------- after acceptance: book at the agreed price

// One transaction: lock the request, then the slot; the slot must still be free (or held by this customer). The
// booking is a normal request (status 'requested', the owner confirms it, emails + notification as usual) whose
// total is the agreed amount; the advance is the venue's advance % of it. -> { booking, quotation }
export async function bookQuotation(user, requestId, body, { origin }) {
  let emailIds = []
  try {
    const result = await withTransaction(async (client) => {
      const r = await repo.lockRequest(client, requestId)
      if (!r || r.customer_id !== user.id) throw notFound()
      if (r.status !== 'accepted') {
        if (r.status === 'open')
          throw new AppError(409, 'NOT_ACCEPTED', 'Agree on a price first: accept the venue’s quotation.')
        throw closedError(r.status)
      }
      const slot = await bookingsRepo.lockSlot(client, r.slot_id)
      if (slot.is_past) throw new AppError(409, 'PAST_DATE', 'That date has passed.')
      const mine = slot.status === 'held' && slot.held_by === user.id && !slot.hold_expired
      const free = slot.status === 'available' || (slot.status === 'held' && slot.hold_expired)
      if (!free && !mine)
        throw new AppError(
          409,
          'SLOT_TAKEN',
          slot.status === 'held'
            ? 'Someone else is booking this slot right now. Try again in a few minutes.'
            : 'This slot was booked by someone else. Request a quotation for another date.',
        )
      const venue = await bookingsRepo.findBookableVenue(client, r.venue_id)
      if (!venue?.bookable) throw notFoundError('This venue isn’t taking bookings right now.')
      const hall = await bookingsRepo.findHall(client, slot.hall_id)
      if (hall && r.guest_count > hall.capacity)
        throw new AppError(409, 'OVER_CAPACITY', `${hall.name} now holds up to ${hall.capacity} guests.`)
      const menu = r.menu_package_id
        ? await bookingsRepo.findLiveMenu(client, { venueId: r.venue_id, menuId: r.menu_package_id })
        : null
      const rounds = await repo.roundsOf(client, [requestId])
      const agreed = rounds.find((q) => q.status === 'accepted')
      const totalPaisa = paisa(agreed.amount)
      const advancePaisa = Math.min(totalPaisa, Math.round((totalPaisa * venue.advance_percent) / 100 / 100) * 100)
      const price = {
        menuPricePerHead: menu?.price_per_head ?? null,
        billable: r.guest_count,
        total: fromPaisa(totalPaisa),
        hallCharge: '0.00',
        advanceDue: fromPaisa(advancePaisa),
        addOns: [],
      }
      const agreedNote = `Agreed quotation: ${rupees(agreed.amount)}${agreed.terms ? `. Terms: ${agreed.terms}` : ''}`
      const notes = [body.specialRequests, agreedNote].filter(Boolean).join('\n\n').slice(0, 500)
      const created = await insertRequestedBooking(client, {
        user,
        slot,
        venue,
        menu,
        price,
        body: { ...body, eventType: r.event_type, guestCount: r.guest_count, specialRequests: notes },
      })
      emailIds = created.emailIds
      await repo.markBooked(client, { requestId, bookingId: created.bookingId })
      return {
        booking: await loadBooking(client, created.bookingId, { view: 'customer', origin }),
        quotation: await loadThread(client, requestId, { view: 'customer', origin }),
      }
    })
    await deliverQuietly(emailIds)
    return result
  } catch (err) {
    throw mapRace(err)
  }
}
