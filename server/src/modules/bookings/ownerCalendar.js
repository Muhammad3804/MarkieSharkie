import { pool } from '../../db/pool.js'
import { afterCommit, withTransaction } from '../../db/withTransaction.js'
import { AppError, notFoundError } from '../../lib/AppError.js'
import { validationError } from '../../lib/validation.js'
import { emitSlotChanges } from '../../realtime/index.js'
import { bookingReference } from './format.js'
import * as repo from './repository.js'
import { loadBooking, lockForChange, mapRace, settle, slotTypeOf } from './service.js'

// EUC-13 Manage Availability Calendar (REQ-16, REQ-17) and EUC-17 Log Offline Booking (REQ-23, REQ-20),
// docs/booking-engine.md "Owner actions". Every change locks the slot row first (same order as the booking engine),
// checks ownership (someone else's venue or slot is a 404, never a 403), and emits slot:updated after the COMMIT.
//
//   slot: available --block--> blocked --unblock--> available        (REQ-17)
//         available --offline booking--> booked                      (REQ-23; booking confirmed, source offline)
//         booked (offline) --owner cancels--> available              (design addition, srs-alignment #44)
// A booked slot can't be blocked (EUC-13 3.1); a held one can't either (a customer is booking it right now).
// A slot taken meanwhile is a 409 with other free slots (EUC-17 6.1). The database still refuses a second active
// booking per slot (bookings_one_active_per_slot) if two writers ever get past the lock.

const DAY_MS = 86_400_000
const MAX_DAYS = 92
const todayKarachi = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date())
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)
const iso = (value) => (value instanceof Date ? value.toISOString() : (value ?? null))

const venueNotFound = () => notFoundError('We couldn’t find that venue.')
const slotNotFound = () => notFoundError('We couldn’t find that time slot.')
const pastDate = () => new AppError(409, 'PAST_DATE', 'That date has passed, so the slot can’t be changed.')

async function ownedVenue(db, user, venueId) {
  const venue = await repo.findVenueForCalendar(db, venueId)
  if (!venue || venue.owner_id !== user.id) throw venueNotFound()
  return venue
}

// The slot, locked, if it belongs to one of the owner's venues (404 otherwise).
async function lockOwnedSlot(client, user, slotId) {
  const slot = await repo.lockSlot(client, slotId)
  if (!slot) throw slotNotFound()
  await ownedVenue(client, user, slot.venue_id).catch(() => {
    throw slotNotFound()
  })
  return slot
}

const isFree = (slot) => slot.status === 'available' || (slot.status === 'held' && slot.hold_expired)

function toCalendarSlot(row) {
  return {
    slotId: row.slot_id,
    hallId: row.hall_id,
    date: row.date,
    startTime: row.start_time,
    endTime: row.end_time,
    slotType: slotTypeOf(row.start_time),
    status: row.status,
    heldUntil: iso(row.held_until),
    isPast: row.is_past,
    booking: row.booking_id
      ? {
          bookingId: row.booking_id,
          reference: bookingReference(row.booking_id),
          status: row.booking_status,
          source: row.source,
          eventType: row.event_type,
          eventName: row.event_name ?? '',
          guestCount: row.guest_count,
          partyName: row.party_name ?? '',
        }
      : null,
  }
}

// EUC-13 steps 1-2: the time-slot calendar of one of the owner's venues, every hall, each slot's status and, when
// booked, its booking. At most 92 days per request; defaults to today + 30 days.
export async function getOwnerCalendar(user, venueId, { from, to } = {}) {
  const venue = await ownedVenue(pool, user, venueId)
  await settle() // stale requests expire first, so the calendar never shows them as booked
  const start = from ?? todayKarachi()
  let end = to ?? addDays(start, 30)
  if (Date.parse(end) - Date.parse(start) > (MAX_DAYS - 1) * DAY_MS) end = addDays(start, MAX_DAYS - 1)
  const [halls, slots] = [
    await repo.venueHalls(pool, venueId),
    await repo.ownerCalendarSlots(pool, venueId, { from: start, to: end }),
  ]
  return {
    venue: {
      venueId: venue.venue_id,
      name: venue.name,
      approvalStatus: venue.approval_status,
      isActive: venue.is_active,
    },
    today: todayKarachi(),
    from: start,
    to: end,
    halls: halls.map((h) => ({ hallId: h.hall_id, name: h.name, capacity: h.capacity })),
    slots: slots.map(toCalendarSlot),
  }
}

async function changeSlot(user, slotId, decide) {
  return withTransaction(async (client) => {
    const slot = await lockOwnedSlot(client, user, slotId)
    if (slot.is_past) throw pastDate()
    const next = decide(slot)
    if (!next) return { slotId, status: slot.status === 'held' ? 'available' : slot.status, changed: false }
    const row = await repo.setSlotStatus(client, slotId, next)
    await afterCommit(client, () => emitSlotChanges([row]))
    return { slotId, status: row.status, changed: true }
  })
}

// EUC-13 step 3 / REQ-17: block a free slot. Blocking an already blocked slot changes nothing (a double click).
export const blockSlot = (user, slotId) =>
  changeSlot(user, slotId, (slot) => {
    if (slot.status === 'blocked') return null
    if (slot.status === 'booked')
      throw new AppError(
        409,
        'SLOT_BOOKED',
        'This slot is booked, so it can’t be blocked. Cancel or decline the booking first.',
      )
    if (!isFree(slot))
      throw new AppError(
        409,
        'SLOT_HELD',
        'A customer is booking this slot right now. Try again in a few minutes, when their hold ends.',
      )
    return 'blocked'
  })

// EUC-13 step 3: unblock a blocked slot. Unblocking a free slot changes nothing.
export const unblockSlot = (user, slotId) =>
  changeSlot(user, slotId, (slot) => {
    if (slot.status === 'blocked') return 'available'
    if (isFree(slot)) return null
    throw new AppError(409, 'NOT_BLOCKED', `This slot is ${slot.status}, not blocked. Refresh the calendar.`)
  })

// EUC-17 / REQ-23: record a booking made by phone or in person. Steps 6-7: the slot must still be free (6.1: 409 with
// other free slots), then the booking is saved as offline + confirmed and the slot booked, in one transaction.
export async function createOfflineBooking(user, body, { origin }) {
  try {
    return await withTransaction(async (client) => {
      const slot = await lockOwnedSlot(client, user, body.slotId)
      if (slot.is_past) throw new AppError(409, 'PAST_DATE', 'That date has passed. Pick a date from today on.')
      if (slot.status === 'blocked')
        throw new AppError(
          409,
          'SLOT_BLOCKED',
          'You’ve blocked this slot. Unblock it first if you want to book it for this client.',
        )
      if (!isFree(slot)) {
        const alternatives = await repo.alternatives(client, {
          venueId: slot.venue_id,
          hallId: slot.hall_id,
          date: slot.date,
          startTime: slot.start_time,
        })
        throw new AppError(
          409,
          'SLOT_TAKEN',
          slot.status === 'held'
            ? 'A customer is booking this slot right now. Pick another slot.'
            : 'This slot was just booked. Pick another slot.',
          { alternatives },
        )
      }
      const hall = await repo.findHall(client, slot.hall_id)
      if (body.guestCount > hall.capacity)
        throw validationError([
          {
            field: 'guestCount',
            message: `${hall.name} holds up to ${hall.capacity.toLocaleString('en-US')} guests.`,
          },
        ])
      const bookingId = await repo.insertOfflineBooking(client, {
        slotId: slot.slot_id,
        venueId: slot.venue_id,
        hallId: slot.hall_id,
        eventType: body.eventType,
        guests: body.guestCount,
        total: body.totalAmount,
        clientName: body.clientName,
        clientPhone: body.clientPhone,
        eventName: body.eventName || null,
        notes: body.notes || null,
      })
      const booked = await repo.setSlotStatus(client, slot.slot_id, 'booked')
      await repo.insertEvent(client, {
        bookingId,
        to: 'confirmed',
        actorId: user.id,
        actorRole: 'venue_owner',
        reason: 'Offline booking logged by the venue',
      })
      await afterCommit(client, () => emitSlotChanges([booked])) // EUC-17 step 8
      return { booking: await loadBooking(client, bookingId, { view: 'owner', origin }) }
    })
  } catch (err) {
    throw mapRace(err)
  }
}

// Design addition (srs-alignment #44): an offline booking has no customer account to cancel it, so the owner can, with
// a reason, before the event date. Online bookings stay with the customer (cancel) or the decline flow.
export async function cancelOfflineBooking(user, bookingId, { reason }, { origin }) {
  return withTransaction(async (client) => {
    const b = await lockForChange(client, bookingId)
    if (b.owner_id !== user.id) throw notFoundError('We couldn’t find that booking.')
    if (b.source !== 'offline')
      throw new AppError(
        409,
        'NOT_OFFLINE',
        'Only bookings you logged yourself can be cancelled here. Decline a request instead, or ask the customer.',
      )
    if (b.status !== 'confirmed')
      throw new AppError(409, 'INVALID_TRANSITION', `This booking is ${b.status}, so it can’t be cancelled.`)
    if (b.days_before <= 0)
      throw new AppError(409, 'INVALID_TRANSITION', 'Bookings can only be cancelled before the event date.')
    await repo.closeBooking(client, { bookingId, closedAs: 'cancelled', reason })
    const freed = await repo.setSlotStatus(client, b.slot_id, 'available')
    await repo.insertEvent(client, {
      bookingId,
      from: 'confirmed',
      to: 'cancelled',
      actorId: user.id,
      actorRole: 'venue_owner',
      reason,
    })
    await afterCommit(client, () => emitSlotChanges([freed]))
    return { booking: await loadBooking(client, bookingId, { view: 'owner', origin }) }
  })
}
