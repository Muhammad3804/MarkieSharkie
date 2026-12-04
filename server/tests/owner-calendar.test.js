import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { api, bearer } from './helpers/app.js'
import { count, one, pool, resetDb } from './helpers/db.js'
import { signedIn } from './helpers/factories.js'
import { submitListing, useTempStorage } from './helpers/venues.js'
import { setImageDetector } from '../src/integrations/imageDetection.js'
import { testOutbox } from '../src/integrations/mailer.js'
import { settleVerifications } from '../src/modules/venues/imageVerification.js'
import { runBookingJobs } from '../src/modules/bookings/service.js'

// EUC-13 Manage Availability Calendar (REQ-16, REQ-17) and EUC-17 Log Offline Booking (REQ-23, REQ-20).
// Real-time delivery of these changes is tested in realtime.test.js.

let storage
beforeAll(() => {
  storage = useTempStorage()
})
afterAll(() => storage.cleanup())
beforeEach(async () => {
  await resetDb()
  testOutbox.length = 0
  setImageDetector(async () => ({ score: 0.05 }))
})
afterEach(async () => {
  await settleVerifications()
  setImageDetector(null)
})

const auth = (s) => ['Authorization', bearer(s.accessToken)]

// An approved venue ("Main hall" 400, "Lawn" 250), from the standard submission.
async function liveVenue() {
  const agent = api()
  const owner = await signedIn(agent, 'venue_owner')
  const admin = await signedIn(agent, 'admin')
  const { id } = await submitListing(agent, owner.accessToken)
  await settleVerifications()
  expect(
    (
      await agent
        .post(`/api/admin/venues/${id}/approve`)
        .set(...auth(admin))
        .send({})
    ).status,
  ).toBe(204)
  const silver = await one(`SELECT menu_id FROM menu_packages WHERE venue_id = $1 AND name = 'Silver'`, [id])
  return { agent, owner, admin, venueId: id, menuId: silver.menu_id }
}

async function slotIn(venueId, days, hall = 'Main hall', start = '19:00') {
  const row = await one(
    `SELECT t.slot_id FROM time_slots t JOIN halls h ON h.hall_id = t.hall_id
      WHERE t.venue_id = $1 AND h.name = $2 AND t.start_time = $4::time
        AND t.date = (now() AT TIME ZONE 'Asia/Karachi')::date + $3::int`,
    [venueId, hall, days, start],
  )
  return row.slot_id
}

const slotStatus = async (slotId) => (await one('SELECT status FROM time_slots WHERE slot_id = $1', [slotId])).status

const offlineBody = (slotId, overrides = {}) => ({
  slotId,
  clientName: 'Bilal Ahmed',
  clientPhone: '0321-7654321',
  eventType: 'barat',
  guestCount: 300,
  eventName: 'Bilal’s Barat',
  notes: 'Booked by phone, advance paid in cash',
  totalAmount: '450000',
  ...overrides,
})

const hold = (v, c, slotId) =>
  v.agent
    .post(`/api/slots/${slotId}/hold`)
    .set(...auth(c))
    .send({})
const block = (v, slotId, who = v.owner) =>
  v.agent
    .post(`/api/owner/slots/${slotId}/block`)
    .set(...auth(who))
    .send({})
const unblock = (v, slotId, who = v.owner) =>
  v.agent
    .post(`/api/owner/slots/${slotId}/unblock`)
    .set(...auth(who))
    .send({})
const logOffline = (v, body, who = v.owner) =>
  v.agent
    .post('/api/owner/bookings/offline')
    .set(...auth(who))
    .send(body)
const calendar = (v, query = '', who = v.owner) =>
  v.agent.get(`/api/owner/venues/${v.venueId}/calendar${query}`).set(...auth(who))

async function onlineBooking(v, c, slotId) {
  expect((await hold(v, c, slotId)).status).toBe(201)
  const res = await v.agent
    .post('/api/bookings')
    .set(...auth(c))
    .send({
      slotId,
      eventType: 'walima',
      guestCount: 150,
      menuPackageId: v.menuId,
      addOns: [],
      eventName: 'Ali & Sara’s Walima',
      hostName: 'Ali Khan',
      hostPhone: '0300-1234567',
    })
  expect(res.status).toBe(201)
  return res.body.booking
}

describe('EUC-13 the owner’s calendar (REQ-16)', () => {
  it('shows every hall and slot with its status; booked slots carry the booking, held ones never say who', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const bookedSlot = await slotIn(v.venueId, 10)
    const heldSlot = await slotIn(v.venueId, 10, 'Lawn')
    const booking = await onlineBooking(v, c, bookedSlot)
    await hold(v, c, heldSlot)

    const res = await calendar(v, '?from=2000-01-01&to=2100-01-01')
    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.body.halls.map((h) => h.name).sort()).toEqual(['Lawn', 'Main hall'])
    expect(res.body.venue).toMatchObject({ venueId: v.venueId, approvalStatus: 'approved' })
    // The range is capped at 92 days.
    expect(res.body.from).toBe('2000-01-01')
    expect(res.body.to).toBe('2000-04-01')

    const full = await calendar(v, '?to=' + new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10))
    const byId = new Map(full.body.slots.map((s) => [s.slotId, s]))
    expect(byId.get(bookedSlot)).toMatchObject({
      status: 'booked',
      booking: {
        bookingId: booking.bookingId,
        reference: expect.stringMatching(/^MS-[0-9A-F]{6}$/),
        status: 'requested',
        source: 'online',
        eventType: 'walima',
        guestCount: 150,
        partyName: c.body.name,
      },
    })
    expect(byId.get(heldSlot)).toMatchObject({ status: 'held', heldUntil: expect.any(String), booking: null })
    expect(JSON.stringify(byId.get(heldSlot))).not.toContain(c.user.id)
    expect([...byId.values()].filter((s) => s.status === 'available').length).toBeGreaterThan(10)
  })

  it('only the owner: another owner and an unknown venue get 404, a customer 403, a visitor 401', async () => {
    const v = await liveVenue()
    const other = await signedIn(v.agent, 'venue_owner')
    const c = await signedIn(v.agent, 'customer')
    expect((await calendar(v, '', other)).status).toBe(404)
    expect((await calendar(v, '', c)).status).toBe(403)
    expect((await v.agent.get(`/api/owner/venues/${v.venueId}/calendar`)).status).toBe(401)
    expect(
      (await v.agent.get('/api/owner/venues/00000000-0000-4000-8000-000000000000/calendar').set(...auth(v.owner)))
        .status,
    ).toBe(404)
    expect((await calendar(v, '?from=2026-13-01')).status).toBe(400)
    expect((await calendar(v, '?from=2027-01-10&to=2027-01-01')).status).toBe(400)
  })
})

describe('EUC-13 block and unblock (REQ-17)', () => {
  it('blocks a free slot: customers can’t hold it; unblocking frees it again', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const slotId = await slotIn(v.venueId, 12)
    const res = await block(v, slotId)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ slotId, status: 'blocked', changed: true })
    expect(await slotStatus(slotId)).toBe('blocked')

    const refused = await hold(v, c, slotId)
    expect(refused.status).toBe(409)
    expect(refused.body.error).toMatchObject({ code: 'SLOT_UNAVAILABLE' })
    expect(refused.body.error.message).toMatch(/isn’t taking bookings for this slot/)
    const pub = await v.agent.get(`/api/venues/${v.venueId}/availability`)
    const slots = pub.body.halls.flatMap((h) => h.slots)
    expect(slots.find((s) => s.slotId === slotId).status).toBe('blocked')

    // A double click changes nothing.
    expect((await block(v, slotId)).body).toEqual({ slotId, status: 'blocked', changed: false })
    expect((await unblock(v, slotId)).body).toEqual({ slotId, status: 'available', changed: true })
    expect((await unblock(v, slotId)).body).toEqual({ slotId, status: 'available', changed: false })
    expect((await hold(v, c, slotId)).status).toBe(201)
  })

  it('EUC-13 3.1: a booked slot can’t be blocked; a held one neither; an expired hold can', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const booked = await slotIn(v.venueId, 14)
    await onlineBooking(v, c, booked)
    const res = await block(v, booked)
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('SLOT_BOOKED')
    expect(res.body.error.message).toMatch(/booked, so it can’t be blocked/)
    expect(await slotStatus(booked)).toBe('booked')

    const held = await slotIn(v.venueId, 14, 'Lawn')
    await hold(v, c, held)
    expect((await block(v, held)).body.error.code).toBe('SLOT_HELD')
    await pool.query(`UPDATE time_slots SET held_until = now() - interval '1 second' WHERE slot_id = $1`, [held])
    expect((await block(v, held)).body).toMatchObject({ status: 'blocked', changed: true })
    expect(await one('SELECT held_by FROM time_slots WHERE slot_id = $1', [held])).toEqual({ held_by: null })

    // Unblocking something that isn't blocked.
    const un = await unblock(v, booked)
    expect(un.status).toBe(409)
    expect(un.body.error.code).toBe('NOT_BLOCKED')
  })

  it('refuses past slots and slots of someone else’s venue (404)', async () => {
    const v = await liveVenue()
    const other = await signedIn(v.agent, 'venue_owner')
    const c = await signedIn(v.agent, 'customer')
    const slotId = await slotIn(v.venueId, 20)
    expect((await block(v, slotId, other)).status).toBe(404)
    expect((await block(v, slotId, c)).status).toBe(403)
    expect((await block(v, '00000000-0000-4000-8000-000000000000')).status).toBe(404)
    await pool.query(`UPDATE time_slots SET date = current_date - 5 WHERE slot_id = $1`, [slotId])
    const past = await block(v, slotId)
    expect(past.status).toBe(409)
    expect(past.body.error.code).toBe('PAST_DATE')
  })

  it('an owner blocking while a customer holds the same slot: exactly one wins (row lock)', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    for (let i = 0; i < 5; i += 1) {
      const slotId = await slotIn(v.venueId, 21 + i)
      const [b, h] = await Promise.all([block(v, slotId), hold(v, c, slotId)])
      expect([b.status === 200, h.status === 201].filter(Boolean)).toHaveLength(1)
      const status = await slotStatus(slotId)
      if (b.status === 200) expect([status, h.status]).toEqual(['blocked', 409])
      else expect([status, b.status, b.body.error.code]).toEqual(['held', 409, 'SLOT_HELD'])
    }
  })
})

describe('EUC-17 offline bookings (REQ-23, REQ-20)', () => {
  it('logs a booking made by phone: confirmed, offline, the slot booked, visible to the owner only', async () => {
    const v = await liveVenue()
    const slotId = await slotIn(v.venueId, 15)
    const res = await logOffline(v, offlineBody(slotId))
    expect(res.status).toBe(201)
    expect(res.body.booking).toMatchObject({
      slotId,
      status: 'confirmed',
      source: 'offline',
      eventType: 'barat',
      eventName: 'Bilal’s Barat',
      guestCount: 300,
      totalAmount: '450000.00',
      specialRequests: 'Booked by phone, advance paid in cash',
      customer: { name: 'Bilal Ahmed', phone: '+923217654321' },
    })
    expect(res.body.booking.events).toEqual([
      expect.objectContaining({
        from: null,
        to: 'confirmed',
        by: 'venue_owner',
        reason: 'Offline booking logged by the venue',
      }),
    ])
    expect(await slotStatus(slotId)).toBe('booked')
    const row = await one('SELECT customer_id, client_phone FROM bookings WHERE booking_id = $1', [
      res.body.booking.bookingId,
    ])
    expect(row).toEqual({ customer_id: null, client_phone: '+923217654321' })

    // In the owner's inbox and calendar; nothing emailed (no customer account, the owner did it).
    const inbox = await v.agent.get('/api/owner/bookings?status=confirmed').set(...auth(v.owner))
    expect(inbox.body.data.map((b) => b.bookingId)).toEqual([res.body.booking.bookingId])
    const cal = await calendar(v, '?to=' + new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10))
    expect(cal.body.slots.find((s) => s.slotId === slotId).booking).toMatchObject({
      source: 'offline',
      status: 'confirmed',
      partyName: 'Bilal Ahmed',
    })
    expect(await count('SELECT count(*) FROM booking_emails')).toBe(0)

    // Customers see it as booked, without any of the client's details.
    const pub = await v.agent.get(`/api/venues/${v.venueId}/availability`)
    expect(JSON.stringify(pub.body)).not.toContain('Bilal')
    expect(pub.body.halls.flatMap((h) => h.slots).find((s) => s.slotId === slotId).status).toBe('booked')
  })

  it('EUC-17 6.1: a slot taken meanwhile is refused with other free slots; blocked and past slots too', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const held = await slotIn(v.venueId, 16)
    await hold(v, c, held)
    const res = await logOffline(v, offlineBody(held))
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('SLOT_TAKEN')
    expect(res.body.error.message).toMatch(/Pick another slot/)
    expect(res.body.error.details.alternatives).toMatchObject({ dates: expect.any(Array), halls: expect.any(Array) })

    const booked = await slotIn(v.venueId, 17)
    await onlineBooking(v, c, booked)
    expect((await logOffline(v, offlineBody(booked))).body.error.code).toBe('SLOT_TAKEN')

    const blocked = await slotIn(v.venueId, 18)
    await block(v, blocked)
    expect((await logOffline(v, offlineBody(blocked))).body.error.code).toBe('SLOT_BLOCKED')

    const past = await slotIn(v.venueId, 19)
    await pool.query(`UPDATE time_slots SET date = current_date - 2 WHERE slot_id = $1`, [past])
    expect((await logOffline(v, offlineBody(past))).body.error.code).toBe('PAST_DATE')
    expect(await count(`SELECT count(*) FROM bookings WHERE source = 'offline'`)).toBe(0)
  })

  it('validates the REQ-23 fields and the hall’s capacity', async () => {
    const v = await liveVenue()
    const other = await signedIn(v.agent, 'venue_owner')
    const slotId = await slotIn(v.venueId, 22, 'Lawn')
    const bad = await logOffline(v, {
      slotId,
      clientName: 'A',
      clientPhone: '12345',
      eventType: 'party',
      guestCount: 0,
    })
    expect(bad.status).toBe(400)
    expect(bad.body.error.details.map((d) => d.field).sort()).toEqual([
      'clientName',
      'clientPhone',
      'eventType',
      'guestCount',
    ])
    const big = await logOffline(v, offlineBody(slotId, { guestCount: 251 }))
    expect(big.status).toBe(400)
    expect(big.body.error.details[0]).toMatchObject({
      field: 'guestCount',
      message: expect.stringMatching(/Lawn holds up to 250/),
    })
    expect((await logOffline(v, offlineBody(slotId, { totalAmount: '12.345' }))).status).toBe(400)
    expect((await logOffline(v, offlineBody(slotId, { eventName: 'ab' }))).status).toBe(400)
    expect((await logOffline(v, offlineBody(slotId), other)).status).toBe(404)
    expect(await slotStatus(slotId)).toBe('available')
  })

  it('REQ-20: an offline booking racing a customer for the same slot, exactly one gets it', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    for (let i = 0; i < 5; i += 1) {
      const slotId = await slotIn(v.venueId, 30 + i)
      const [off, h] = await Promise.all([logOffline(v, offlineBody(slotId)), hold(v, c, slotId)])
      expect([off.status === 201, h.status === 201].filter(Boolean)).toHaveLength(1)
      const status = await slotStatus(slotId)
      expect(status).toBe(off.status === 201 ? 'booked' : 'held')
    }
    expect(
      await count(
        `SELECT count(*) FROM (SELECT t.slot_id FROM bookings b JOIN time_slots t USING (slot_id)
          WHERE b.status <> 'cancelled' GROUP BY t.slot_id HAVING count(*) > 1) dupes`,
      ),
    ).toBe(0)
  })

  it('the owner can cancel an offline booking (srs-alignment #44), never an online one', async () => {
    const v = await liveVenue()
    const other = await signedIn(v.agent, 'venue_owner')
    const c = await signedIn(v.agent, 'customer')
    const slotId = await slotIn(v.venueId, 25)
    const { booking } = (await logOffline(v, offlineBody(slotId))).body
    const cancel = (id, who = v.owner, reason = 'Client called to cancel') =>
      v.agent
        .post(`/api/owner/bookings/${id}/cancel`)
        .set(...auth(who))
        .send({ reason })
    expect((await cancel(booking.bookingId, other)).status).toBe(404)
    expect((await cancel(booking.bookingId, c)).status).toBe(403)
    expect((await cancel(booking.bookingId, v.owner, 'no')).status).toBe(400)
    const res = await cancel(booking.bookingId)
    expect(res.status).toBe(200)
    expect(res.body.booking).toMatchObject({
      status: 'cancelled',
      closedAs: 'cancelled',
      cancellationReason: 'Client called to cancel',
    })
    expect(await slotStatus(slotId)).toBe('available')
    expect((await cancel(booking.bookingId)).body.error.code).toBe('INVALID_TRANSITION')

    const online = await onlineBooking(v, c, await slotIn(v.venueId, 26))
    const refused = await cancel(online.bookingId)
    expect(refused.status).toBe(409)
    expect(refused.body.error.code).toBe('NOT_OFFLINE')
  })

  it('an offline event completes with the nightly job; only the owner is emailed', async () => {
    const v = await liveVenue()
    const slotId = await slotIn(v.venueId, 27)
    const { booking } = (await logOffline(v, offlineBody(slotId))).body
    await pool.query(`UPDATE time_slots SET date = current_date - 1 WHERE slot_id = $1`, [slotId])
    await runBookingJobs()
    expect((await one('SELECT status FROM bookings WHERE booking_id = $1', [booking.bookingId])).status).toBe(
      'completed',
    )
    const mail = testOutbox.filter((m) => m.kind === 'booking_completed')
    expect(mail.map((m) => m.audience)).toEqual(['owner'])
    expect(mail[0].text).toContain('Bilal’s Barat')
  })
})

describe('offline bookings and disputes', () => {
  it('can’t be disputed: there is no customer account on the other side', async () => {
    const v = await liveVenue()
    const slotId = await slotIn(v.venueId, 28)
    const { booking } = (await logOffline(v, offlineBody(slotId))).body
    const res = await v.agent
      .post(`/api/bookings/${booking.bookingId}/disputes`)
      .set(...auth(v.owner))
      .send({ category: 'other', description: 'The client did not turn up on the day at all.', evidenceIds: [] })
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('NOT_DISPUTABLE')
  })
})
