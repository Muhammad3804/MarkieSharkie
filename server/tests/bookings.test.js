import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { api, bearer } from './helpers/app.js'
import { count, one, pool, resetDb } from './helpers/db.js'
import { signedIn } from './helpers/factories.js'
import { submitListing, useTempStorage } from './helpers/venues.js'
import { setImageDetector } from '../src/integrations/imageDetection.js'
import { settleVerifications } from '../src/modules/venues/imageVerification.js'
import { runBookingJobs } from '../src/modules/bookings/service.js'
import { deliverBookingEmail, retryBookingEmails } from '../src/modules/bookings/bookingEmails.js'
import { policyLines } from '../src/modules/bookings/format.js'
import { setBookingEmailSender, testOutbox } from '../src/integrations/mailer.js'

// The booking engine (EUC-14, 15, 16, 24, SYS-01; docs/booking-engine.md, srs-alignment #38).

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
  setBookingEmailSender(null)
  await settleVerifications()
  setImageDetector(null)
})

const auth = (s) => ['Authorization', bearer(s.accessToken)]

// An approved venue from the standard submission: "Main hall" (400 seated) and "Lawn" (250), Silver (Rs 2,500, min
// 100) and Gold menus, a Rs 45,000 DJ add-on, 25% advance, custom policy (30+ days: 100%, 7-30 days: 50%).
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
  const dj = await one(`SELECT add_on_id FROM add_ons WHERE venue_id = $1`, [id])
  return { agent, owner, admin, venueId: id, menuId: silver.menu_id, addOnId: dj.add_on_id }
}

// The dinner slot of a hall `days` from today.
async function slotIn(venueId, days, hall = 'Main hall') {
  const row = await one(
    `SELECT t.slot_id FROM time_slots t JOIN halls h ON h.hall_id = t.hall_id
      WHERE t.venue_id = $1 AND h.name = $2 AND t.start_time = '19:00'
        AND t.date = (now() AT TIME ZONE 'Asia/Karachi')::date + $3::int`,
    [venueId, hall, days],
  )
  return row.slot_id
}

const bookingBody = (v, slotId, overrides = {}) => ({
  slotId,
  eventType: 'walima',
  guestCount: 150,
  menuPackageId: v.menuId,
  addOns: [{ addOnId: v.addOnId, quantity: 2 }],
  eventName: 'Ali & Sara’s Walima',
  hostName: 'Ali Khan',
  hostPhone: '0300-1234567',
  specialRequests: 'Stage on the left please',
  ...overrides,
})

async function book(v, customer, days = 45) {
  const slotId = await slotIn(v.venueId, days)
  expect(
    (
      await v.agent
        .post(`/api/slots/${slotId}/hold`)
        .set(...auth(customer))
        .send({})
    ).status,
  ).toBe(201)
  const res = await v.agent
    .post('/api/bookings')
    .set(...auth(customer))
    .send(bookingBody(v, slotId))
  expect(res.status).toBe(201)
  return { slotId, booking: res.body.booking }
}

describe('holds (REQ-18) and double booking (REQ-20, SYS-01)', () => {
  it('two customers racing for the same slot: exactly one gets it, the other gets 409 with alternatives', async () => {
    const v = await liveVenue()
    const [a, b] = [await signedIn(v.agent, 'customer'), await signedIn(v.agent, 'customer')]
    const slotId = await slotIn(v.venueId, 20)
    const results = await Promise.all(
      [a, b].map((c) =>
        api()
          .post(`/api/slots/${slotId}/hold`)
          .set(...auth(c))
          .send({}),
      ),
    )
    expect(results.map((r) => r.status).sort()).toEqual([201, 409])
    const loser = results.find((r) => r.status === 409)
    expect(loser.body.error.code).toBe('SLOT_UNAVAILABLE')
    expect(loser.body.error.details.alternatives.dates.length).toBeGreaterThan(0)
    expect(loser.body.error.details.alternatives.halls.map((h) => h.name)).toContain('Lawn')
    // Racing to book: only the holder can, once.
    const winner = results[0].status === 201 ? a : b
    const other = winner === a ? b : a
    const posts = await Promise.all(
      [winner, winner, other].map((c) =>
        api()
          .post('/api/bookings')
          .set(...auth(c))
          .send(bookingBody(v, slotId)),
      ),
    )
    expect(posts.filter((r) => r.status === 201)).toHaveLength(1)
    expect(posts.filter((r) => r.status === 409)).toHaveLength(2)
    expect(await count(`SELECT count(*) FROM bookings WHERE slot_id = $1 AND status <> 'cancelled'`, [slotId])).toBe(1)
  })

  it('the database still refuses a second active booking for a slot (last line of defence)', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const { slotId } = await book(v, c)
    await expect(
      pool.query(
        `INSERT INTO bookings (slot_id, customer_id, venue_id, event_type, guest_count) SELECT $1, $2, venue_id, 'mehndi', 100 FROM time_slots WHERE slot_id = $1`,
        [slotId, c.user.id],
      ),
    ).rejects.toThrow(/bookings_one_active_per_slot/)
  })

  it('an expired hold is free for others; the original holder can no longer book; the job releases it', async () => {
    const v = await liveVenue()
    const [a, b] = [await signedIn(v.agent, 'customer'), await signedIn(v.agent, 'customer')]
    const slotId = await slotIn(v.venueId, 21)
    const held = await v.agent
      .post(`/api/slots/${slotId}/hold`)
      .set(...auth(a))
      .send({})
    expect(Date.parse(held.body.hold.heldUntil) - Date.now()).toBeGreaterThan(9 * 60_000) // default 10 minutes
    // Others see it held; the holder sees heldByMe.
    const date = (await one('SELECT to_char(date, $2) AS d FROM time_slots WHERE slot_id = $1', [slotId, 'YYYY-MM-DD']))
      .d
    const seen = async (s) =>
      (
        await api()
          .get(`/api/venues/${v.venueId}/availability?from=${date}&to=${date}`)
          .set(...(s ? auth(s) : ['x-n', '1']))
      ).body.halls
        .flatMap((h) => h.slots)
        .find((x) => x.slotId === slotId)
    expect(await seen(b)).toMatchObject({ status: 'held' })
    expect((await seen(b)).heldByMe).toBeUndefined()
    expect(await seen(a)).toMatchObject({ status: 'held', heldByMe: true })

    await pool.query(`UPDATE time_slots SET held_until = now() - interval '1 second' WHERE slot_id = $1`, [slotId])
    expect(await seen(null)).toMatchObject({ status: 'available' })
    const late = await v.agent
      .post('/api/bookings')
      .set(...auth(a))
      .send(bookingBody(v, slotId))
    expect(late.status).toBe(409)
    expect(late.body.error.code).toBe('HOLD_EXPIRED')
    expect(
      (
        await v.agent
          .post(`/api/slots/${slotId}/hold`)
          .set(...auth(b))
          .send({})
      ).status,
    ).toBe(201)

    await pool.query(`UPDATE time_slots SET held_until = now() - interval '1 second' WHERE slot_id = $1`, [slotId])
    const result = await runBookingJobs()
    expect(result.released).toBeGreaterThanOrEqual(1)
    expect((await one('SELECT status, held_by FROM time_slots WHERE slot_id = $1', [slotId])).status).toBe('available')
  })

  it('a new hold at the same venue gives the customer’s previous hold back', async () => {
    const v = await liveVenue()
    const a = await signedIn(v.agent, 'customer')
    const first = await slotIn(v.venueId, 22)
    const second = await slotIn(v.venueId, 23)
    await v.agent
      .post(`/api/slots/${first}/hold`)
      .set(...auth(a))
      .send({})
    await v.agent
      .post(`/api/slots/${second}/hold`)
      .set(...auth(a))
      .send({})
    expect((await one('SELECT status FROM time_slots WHERE slot_id = $1', [first])).status).toBe('available')
    expect((await one('SELECT status FROM time_slots WHERE slot_id = $1', [second])).status).toBe('held')
  })
})

describe('POST /api/bookings (EUC-14, EUC-24)', () => {
  it('stores the request with a price snapshot in paisa-exact amounts and books the slot', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const { slotId, booking } = await book(v, c)
    // 150 guests × Rs 2,500 + 2 × Rs 45,000 = Rs 465,000; 25% advance = Rs 116,250.
    expect(booking).toMatchObject({
      status: 'requested',
      guestCount: 150,
      billableGuests: 150,
      menuPricePerHead: '2500.00',
      totalAmount: '465000.00',
      advancePercent: 25,
      advanceDue: '116250.00',
      hallName: 'Main hall',
      eventName: 'Ali & Sara’s Walima',
      hostPhone: '+923001234567',
      specialRequests: 'Stage on the left please',
      addOns: [expect.objectContaining({ name: 'DJ and sound', quantity: 2, unitPrice: '45000.00' })],
      policy: {
        policy: 'custom',
        tiers: [
          { fromDays: 30, toDays: null, percent: 100 },
          { fromDays: 7, toDays: 30, percent: 50 },
        ],
      },
    })
    expect(booking.events).toEqual([expect.objectContaining({ from: null, to: 'requested', by: 'customer' })])
    expect((await one('SELECT status FROM time_slots WHERE slot_id = $1', [slotId])).status).toBe('booked')
  })

  it('emails the customer a receipt once the request is in', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const { booking } = await book(v, c)
    const mail = testOutbox.filter((m) => m.kind === 'booking_requested' && m.audience === 'customer')
    expect(mail).toHaveLength(1)
    expect(mail[0].to).toBe(c.body.email)
    expect(mail[0].subject).toMatch(/Booking request sent: Ali & Sara’s Walima \(MS-[0-9A-F]{6}\)/)
    expect(mail[0].text).toMatch(/Total: Rs\. 465,000/)
    expect(mail[0].text).toMatch(/Main hall/)
    expect(mail[0].reference).toBe(`MS-${booking.bookingId.replace(/-/g, '').slice(0, 6).toUpperCase()}`)
  })

  it('a mail failure never affects the booking', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    setBookingEmailSender(async () => {
      throw new Error('SMTP down')
    })
    const { booking } = await book(v, c)
    expect(booking.status).toBe('requested')
    expect(await count('SELECT count(*) FROM bookings WHERE booking_id = $1', [booking.bookingId])).toBe(1)
  })

  it('bills the menu minimum when fewer guests come', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const slotId = await slotIn(v.venueId, 46)
    await v.agent
      .post(`/api/slots/${slotId}/hold`)
      .set(...auth(c))
      .send({})
    const res = await v.agent
      .post('/api/bookings')
      .set(...auth(c))
      .send(bookingBody(v, slotId, { guestCount: 60, addOns: [] }))
    expect(res.body.booking).toMatchObject({ guestCount: 60, billableGuests: 100, totalAmount: '250000.00' })
  })

  it('refuses too many guests, too few, a missing menu and an add-on that isn’t offered', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const slotId = await slotIn(v.venueId, 47)
    await v.agent
      .post(`/api/slots/${slotId}/hold`)
      .set(...auth(c))
      .send({})
    const post = (o) =>
      v.agent
        .post('/api/bookings')
        .set(...auth(c))
        .send(bookingBody(v, slotId, o))
    expect((await post({ guestCount: 500 })).body.error.details[0]).toMatchObject({
      field: 'guestCount',
      message: expect.stringMatching(/holds up to 400/),
    })
    expect((await post({ guestCount: 10 })).body.error.details[0].message).toMatch(/start at 25/)
    expect((await post({ menuPackageId: null })).body.error.details[0]).toMatchObject({ field: 'menuPackageId' })
    await pool.query('UPDATE add_ons SET is_available = false WHERE add_on_id = $1', [v.addOnId])
    expect((await post({})).body.error.details[0].field).toBe('addOns.0')
    expect((await post({ hostPhone: '12345' })).status).toBe(400)
    expect(await count('SELECT count(*) FROM bookings WHERE customer_id = $1', [c.user.id])).toBe(0)
  })

  it('a later menu or add-on price edit never changes an existing booking (price snapshot)', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const { booking } = await book(v, c)
    const menuEdit = {
      name: 'Silver',
      description: 'Starter, two mains, dessert.',
      pricePerHead: '9999',
      minGuests: '100',
      isCustomizable: false,
      sections: [{ name: 'Main course', items: [{ name: 'Chicken karahi' }] }],
    }
    expect(
      (
        await v.agent
          .put(`/api/owner/venues/${v.venueId}/menus/${v.menuId}`)
          .set(...auth(v.owner))
          .send(menuEdit)
      ).status,
    ).toBe(200)
    expect(
      (
        await v.agent
          .put(`/api/owner/venues/${v.venueId}/add-ons/${v.addOnId}`)
          .set(...auth(v.owner))
          .send({ type: 'sound_system', name: 'DJ', description: '', price: '99999' })
      ).status,
    ).toBe(200)
    const after = (await v.agent.get(`/api/bookings/${booking.bookingId}`).set(...auth(c))).body.booking
    expect(after).toMatchObject({
      totalAmount: '465000.00',
      menuPricePerHead: '2500.00',
      advanceDue: '116250.00',
      menuName: 'Silver',
    })
    expect(after.addOns[0]).toMatchObject({ unitPrice: '45000.00', quantity: 2 })
  })
})

describe('owner decisions and cancellation (EUC-15, EUC-16)', () => {
  it('owner confirms; the customer cancels later with the refund recorded from the snapshot', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const { booking, slotId } = await book(v, c, 45)
    const inbox = await v.agent.get('/api/owner/bookings').set(...auth(v.owner))
    expect(inbox.body.counts).toMatchObject({ requested: 1 })
    expect(inbox.body.data[0].customer).toMatchObject({ phone: c.user.phone ?? expect.any(String) })
    const confirmed = await v.agent
      .post(`/api/owner/bookings/${booking.bookingId}/confirm`)
      .set(...auth(v.owner))
      .send({})
    expect(confirmed.body.booking.status).toBe('confirmed')

    // The owner changes the policy later: the booking keeps its own (45 days before: 100% of the advance).
    await pool.query(`UPDATE venues SET cancellation_policy = 'strict' WHERE venue_id = $1`, [v.venueId])
    expect(
      (
        await v.agent
          .post(`/api/bookings/${booking.bookingId}/cancel`)
          .set(...auth(c))
          .send({ reason: 'x' })
      ).status,
    ).toBe(400)
    const cancelled = await v.agent
      .post(`/api/bookings/${booking.bookingId}/cancel`)
      .set(...auth(c))
      .send({ reason: 'Family emergency' })
    expect(cancelled.status).toBe(200)
    expect(cancelled.body.booking).toMatchObject({
      status: 'cancelled',
      closedAs: 'cancelled',
      refundPercent: 100,
      refundAmount: '116250.00',
    })
    expect((await one('SELECT status FROM time_slots WHERE slot_id = $1', [slotId])).status).toBe('available')
    const events = (await v.agent.get(`/api/bookings/${booking.bookingId}`).set(...auth(c))).body.booking.events
    expect(events.map((e) => `${e.from}->${e.to}:${e.by}`)).toEqual([
      'null->requested:customer',
      'requested->confirmed:venue_owner',
      'confirmed->cancelled:customer',
    ])
  })

  it('cancelling a request that was never confirmed records no refund; 10 days out is 50% of nothing', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const { booking } = await book(v, c, 10)
    const res = await v.agent
      .post(`/api/bookings/${booking.bookingId}/cancel`)
      .set(...auth(c))
      .send({ reason: 'Changed our plans' })
    expect(res.body.booking).toMatchObject({ refundPercent: 50, refundAmount: '0.00' })
  })

  it('owner rejects with a required reason; the slot is free again', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const { booking, slotId } = await book(v, c)
    expect(
      (
        await v.agent
          .post(`/api/owner/bookings/${booking.bookingId}/reject`)
          .set(...auth(v.owner))
          .send({})
      ).status,
    ).toBe(400)
    const res = await v.agent
      .post(`/api/owner/bookings/${booking.bookingId}/reject`)
      .set(...auth(v.owner))
      .send({ reason: 'Hall under renovation that week' })
    expect(res.body.booking).toMatchObject({
      status: 'cancelled',
      closedAs: 'rejected',
      cancellationReason: 'Rejected by the venue: Hall under renovation that week',
    })
    expect((await one('SELECT status FROM time_slots WHERE slot_id = $1', [slotId])).status).toBe('available')
  })

  it('illegal transitions are 409', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const { booking } = await book(v, c)
    await v.agent
      .post(`/api/owner/bookings/${booking.bookingId}/reject`)
      .set(...auth(v.owner))
      .send({ reason: 'Not available sorry' })
    const confirm = await v.agent
      .post(`/api/owner/bookings/${booking.bookingId}/confirm`)
      .set(...auth(v.owner))
      .send({})
    expect(confirm.status).toBe(409)
    expect(confirm.body.error.code).toBe('INVALID_TRANSITION')
    expect(
      (
        await v.agent
          .post(`/api/bookings/${booking.bookingId}/cancel`)
          .set(...auth(c))
          .send({ reason: 'Too late now' })
      ).status,
    ).toBe(409)

    // Confirmed bookings can't be rejected; completed ones can't be cancelled.
    const second = await book(v, c, 50)
    await v.agent
      .post(`/api/owner/bookings/${second.booking.bookingId}/confirm`)
      .set(...auth(v.owner))
      .send({})
    expect(
      (
        await v.agent
          .post(`/api/owner/bookings/${second.booking.bookingId}/reject`)
          .set(...auth(v.owner))
          .send({ reason: 'Changed my mind' })
      ).status,
    ).toBe(409)
    await pool.query(`UPDATE time_slots SET date = current_date - 3 WHERE slot_id = $1`, [second.slotId])
    expect(
      (
        await v.agent
          .post(`/api/bookings/${second.booking.bookingId}/cancel`)
          .set(...auth(c))
          .send({ reason: 'After the event' })
      ).status,
    ).toBe(409)
    // The refused change rolled back; the next read settles it (the nightly job, run lazily).
    expect((await v.agent.get(`/api/bookings/${second.booking.bookingId}`).set(...auth(c))).body.booking.status).toBe(
      'completed',
    )
  })

  it('a request the venue never answered expires after the event date', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const { booking, slotId } = await book(v, c, 30)
    await pool.query(`UPDATE time_slots SET date = current_date - 1 WHERE slot_id = $1`, [slotId])
    const list = await v.agent.get('/api/bookings').set(...auth(c))
    expect(list.body.data[0]).toMatchObject({ bookingId: booking.bookingId, status: 'cancelled', closedAs: 'expired' })
    expect(
      (
        await v.agent
          .post(`/api/owner/bookings/${booking.bookingId}/confirm`)
          .set(...auth(v.owner))
          .send({})
      ).status,
    ).toBe(409)
  })
})

describe('roles and ownership', () => {
  it('nobody can read or change another user’s booking', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const { booking } = await book(v, c)
    const stranger = await signedIn(v.agent, 'customer')
    const otherOwner = await signedIn(v.agent, 'venue_owner')
    const id = booking.bookingId
    expect((await v.agent.get(`/api/bookings/${id}`).set(...auth(stranger))).status).toBe(404)
    expect(
      (
        await v.agent
          .post(`/api/bookings/${id}/cancel`)
          .set(...auth(stranger))
          .send({ reason: 'Not mine at all' })
      ).status,
    ).toBe(404)
    expect((await v.agent.get(`/api/bookings/${id}`).set(...auth(otherOwner))).status).toBe(404)
    expect(
      (
        await v.agent
          .post(`/api/owner/bookings/${id}/confirm`)
          .set(...auth(otherOwner))
          .send({})
      ).status,
    ).toBe(404)
    expect((await v.agent.get('/api/owner/bookings').set(...auth(otherOwner))).body.data).toEqual([])
    expect((await v.agent.get('/api/bookings').set(...auth(stranger))).body.data).toEqual([])
    // Owners see their own venue's booking, with the customer's contact; customers can't use owner routes.
    expect((await v.agent.get(`/api/bookings/${id}`).set(...auth(v.owner))).body.booking.customer).toBeDefined()
    expect((await v.agent.get(`/api/bookings/${id}`).set(...auth(c))).body.booking.customer).toBeUndefined()
    expect((await v.agent.get('/api/owner/bookings').set(...auth(c))).status).toBe(403)
    expect(
      (
        await v.agent
          .post(`/api/slots/${booking.slotId}/hold`)
          .set(...auth(v.owner))
          .send({})
      ).status,
    ).toBe(403)
    expect((await api().post('/api/bookings').send({})).status).toBe(401)
    expect((await one('SELECT status FROM bookings WHERE booking_id = $1', [id])).status).toBe('requested')
  })

  it('a venue that isn’t live can’t be held', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const slotId = await slotIn(v.venueId, 25)
    await pool.query('UPDATE venues SET is_active = false WHERE venue_id = $1', [v.venueId])
    expect(
      (
        await v.agent
          .post(`/api/slots/${slotId}/hold`)
          .set(...auth(c))
          .send({})
      ).status,
    ).toBe(404)
  })
})

// srs-alignment #43: one email per booking event and recipient (REQ-19, REQ-21, REQ-22), at most once, retried.
describe('booking emails (REQ-19, REQ-21, REQ-22)', () => {
  const mail = (kind, audience) => testOutbox.filter((m) => m.kind === `booking_${kind}` && m.audience === audience)
  const rows = (bookingId) =>
    pool
      .query(
        `SELECT kind, audience, status, attempts, last_error, sent_at FROM booking_emails
          WHERE booking_id = $1 ORDER BY created_at, kind, audience`,
        [bookingId],
      )
      .then((r) => r.rows)
  const confirm = (v, id) =>
    v.agent
      .post(`/api/owner/bookings/${id}/confirm`)
      .set(...auth(v.owner))
      .send({})
  const cancel = (v, c, id, reason = 'Family emergency') =>
    v.agent
      .post(`/api/bookings/${id}/cancel`)
      .set(...auth(c))
      .send({ reason })

  it('a new request: the customer gets the receipt and the owner a "new request" email, without the phone', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const { booking } = await book(v, c)
    const [owner] = mail('requested', 'owner')
    expect(mail('requested', 'customer')).toHaveLength(1)
    expect(owner.to).toBe(v.owner.body.email)
    expect(owner.subject).toMatch(/^New booking request: Ali & Sara’s Walima on \w+day, \d+ \w+ \d{4} \(MS-/)
    expect(owner.text).toContain(`${c.body.name} wants to book`)
    expect(owner.text).toContain('Their note: “Stage on the left please”')
    expect(owner.text).toContain('Guests: 150')
    expect(owner.text).toContain('/owner/bookings')
    expect(owner.text).not.toContain(c.body.phone.slice(-7))
    expect(owner.html).not.toContain('<script')
    expect(await rows(booking.bookingId)).toEqual([
      expect.objectContaining({ kind: 'requested', audience: 'customer', status: 'sent', attempts: 1 }),
      expect.objectContaining({ kind: 'requested', audience: 'owner', status: 'sent', attempts: 1 }),
    ])
  })

  it('confirm emails only the customer (advance, policy); cancelling then emails both with the recorded refund', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const { booking } = await book(v, c, 45)
    expect((await confirm(v, booking.bookingId)).status).toBe(200)
    const [confirmed] = mail('confirmed', 'customer')
    expect(confirmed.to).toBe(c.body.email)
    expect(confirmed.subject).toMatch(/^Booking confirmed: Ali & Sara’s Walima \(MS-/)
    expect(confirmed.text).toContain('pay the advance of Rs. 116,250 to the venue directly')
    expect(confirmed.text).toContain('30 or more days before: 100% back; 7 to 29 days before: 50% back')
    expect(confirmed.text).toContain('less than 7 days before: no refund')
    expect(mail('confirmed', 'owner')).toHaveLength(0)

    expect((await cancel(v, c, booking.bookingId)).status).toBe(200)
    const [toCustomer] = mail('cancelled', 'customer')
    const [toOwner] = mail('cancelled', 'owner')
    expect(toCustomer.text).toContain('Your reason: “Family emergency”')
    expect(toCustomer.text).toContain('Refund recorded: Rs. 116,250 (100% of the advance)')
    expect(toCustomer.text).toContain('The venue returns it to you directly')
    expect(toOwner.to).toBe(v.owner.body.email)
    expect(toOwner.text).toContain('The slot is open for bookings again')
    expect(toOwner.text).toContain('Please return it to the customer directly')
    expect((await rows(booking.bookingId)).map((r) => `${r.kind}/${r.audience}/${r.status}`).sort()).toEqual([
      'cancelled/customer/sent',
      'cancelled/owner/sent',
      'confirmed/customer/sent',
      'requested/customer/sent',
      'requested/owner/sent',
    ])
  })

  it('cancelling a request that was never confirmed says nothing is owed', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const { booking } = await book(v, c, 10)
    await cancel(v, c, booking.bookingId, 'Changed our plans')
    for (const audience of ['customer', 'owner'])
      expect(mail('cancelled', audience)[0].text).toContain('never confirmed, so no advance was due')
  })

  it('a decline emails the customer the venue’s reason (without the internal prefix)', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const { booking } = await book(v, c)
    await v.agent
      .post(`/api/owner/bookings/${booking.bookingId}/reject`)
      .set(...auth(v.owner))
      .send({ reason: 'Hall under renovation that week' })
    const [declined] = mail('declined', 'customer')
    expect(declined.subject).toMatch(/^Booking request declined:/)
    expect(declined.text).toContain('Their reason: “Hall under renovation that week”')
    expect(declined.text).not.toContain('Rejected by the venue:')
    expect(declined.text).toContain('/explore')
    expect(mail('declined', 'owner')).toHaveLength(0)
  })

  it('the job emails expired requests and completed events to both, once, however often it runs', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const stale = await book(v, c, 30)
    const done = await book(v, c, 31)
    await confirm(v, done.booking.bookingId)
    await pool.query(`UPDATE time_slots SET date = current_date - 1 WHERE slot_id = $1`, [stale.slotId])
    await pool.query(`UPDATE time_slots SET date = current_date - 2 WHERE slot_id = $1`, [done.slotId])
    // A lazy settle on a read queues the emails; the job sends them.
    await v.agent.get('/api/bookings').set(...auth(c))
    expect(mail('expired', 'customer')).toHaveLength(0)
    const first = await runBookingJobs()
    expect(first.emails).toBe(4)
    await runBookingJobs()
    await runBookingJobs()
    for (const kind of ['expired', 'completed'])
      for (const audience of ['customer', 'owner']) expect(mail(kind, audience)).toHaveLength(1)
    expect(mail('expired', 'customer')[0].text).toContain('didn’t confirm or decline your request')
    expect(mail('expired', 'owner')[0].text).toContain('The customer has been told')
    expect(mail('completed', 'customer')[0].text).toContain('report a problem')
    expect(
      await count(`SELECT count(*) FROM booking_emails WHERE status = 'sent' AND kind IN ('expired', 'completed')`),
    ).toBe(4)
  })

  it('a refused change queues nothing (the transaction rolls back)', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const { booking } = await book(v, c)
    await cancel(v, c, booking.bookingId)
    expect((await confirm(v, booking.bookingId)).status).toBe(409)
    expect(await count(`SELECT count(*) FROM booking_emails WHERE kind = 'confirmed'`)).toBe(0)
  })

  it('a mail failure is recorded (code only) and retried until sent, never twice', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    setBookingEmailSender(async () => {
      throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:587 user@example.pk'), { code: 'ECONNREFUSED' })
    })
    const { booking } = await book(v, c)
    expect(booking.status).toBe('requested')
    let saved = await rows(booking.bookingId)
    expect(saved).toEqual([
      expect.objectContaining({ status: 'failed', attempts: 1, last_error: 'ECONNREFUSED', sent_at: null }),
      expect.objectContaining({ status: 'failed', attempts: 1, last_error: 'ECONNREFUSED', sent_at: null }),
    ])
    // Backoff: right after a failure the job leaves it alone.
    expect(await retryBookingEmails()).toBe(0)

    setBookingEmailSender(null)
    expect(await retryBookingEmails({ backoffMinutes: 0 })).toBe(2)
    saved = await rows(booking.bookingId)
    expect(saved.map((r) => [r.status, r.attempts, r.last_error])).toEqual([
      ['sent', 2, null],
      ['sent', 2, null],
    ])
    expect(mail('requested', 'customer')).toHaveLength(1)
    expect(mail('requested', 'owner')).toHaveLength(1)

    // A sent email is never sent again.
    const { email_id: id } = await one(`SELECT email_id FROM booking_emails WHERE booking_id = $1 LIMIT 1`, [
      booking.bookingId,
    ])
    expect(await deliverBookingEmail(id)).toBe('busy')
    expect(await retryBookingEmails({ backoffMinutes: 0 })).toBe(0)
    expect(testOutbox.filter((m) => m.kind === 'booking_requested')).toHaveLength(2)
  })

  it('gives up after 5 attempts and skips a deleted (anonymised) recipient', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    setBookingEmailSender(async () => {
      throw new Error('down')
    })
    const { booking } = await book(v, c)
    for (let i = 0; i < 6; i += 1) await retryBookingEmails({ backoffMinutes: 0 })
    expect((await rows(booking.bookingId)).map((r) => [r.status, r.attempts])).toEqual([
      ['failed', 5],
      ['failed', 5],
    ])

    setBookingEmailSender(null)
    await pool.query(`UPDATE users SET deleted_at = now() WHERE user_id = $1`, [c.user.id])
    await pool.query(`UPDATE booking_emails SET attempts = 0 WHERE booking_id = $1`, [booking.bookingId])
    await retryBookingEmails({ backoffMinutes: 0 })
    const after = await rows(booking.bookingId)
    expect(after.find((r) => r.audience === 'customer')).toMatchObject({
      status: 'skipped',
      last_error: 'NO_RECIPIENT',
    })
    expect(after.find((r) => r.audience === 'owner')).toMatchObject({ status: 'sent' })
    expect(mail('requested', 'customer')).toHaveLength(0)
  })

  it('the database refuses a second copy and an owner confirm / decline email', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const { booking } = await book(v, c)
    const insert = (kind, audience) =>
      pool.query(`INSERT INTO booking_emails (booking_id, kind, audience, recipient_id) VALUES ($1, $2, $3, $4)`, [
        booking.bookingId,
        kind,
        audience,
        v.owner.user.id,
      ])
    await expect(insert('requested', 'owner')).rejects.toMatchObject({ code: '23505' })
    await expect(insert('confirmed', 'owner')).rejects.toMatchObject({ code: '23514' })
  })

  it('describes cancellation policies in words', () => {
    expect(policyLines({ tiers: [{ fromDays: 0, toDays: null, percent: 0 }] })).toEqual(['at any time: no refund'])
    expect(
      policyLines({
        tiers: [
          { fromDays: 0, toDays: 7, percent: 0 },
          { fromDays: 7, toDays: null, percent: 100 },
        ],
      }),
    ).toEqual(['7 or more days before: 100% back', 'less than 7 days before: no refund'])
    expect(policyLines(null)).toEqual([])
  })
})
