import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { api, bearer } from './helpers/app.js'
import { count, one, pool, resetDb } from './helpers/db.js'
import { signedIn } from './helpers/factories.js'
import { submitListing, useTempStorage } from './helpers/venues.js'
import { setImageDetector } from '../src/integrations/imageDetection.js'
import { settleVerifications } from '../src/modules/venues/imageVerification.js'
import { expireQuotations } from '../src/modules/quotations/service.js'

// EUC-18 Negotiate Quotation (REQ-24): request -> quotation (amount, terms, valid until) -> accept / reject / counter,
// repeating until one side accepts or rejects; Proposed / Countered / Accepted / Rejected / Expired kept per round;
// expired after the valid-until date (5.1); both sides notified. Then the customer books at the agreed price.

let storage
beforeAll(() => {
  storage = useTempStorage()
})
afterAll(() => storage.cleanup())
beforeEach(async () => {
  await resetDb()
  setImageDetector(async () => ({ score: 0.05 }))
})
afterEach(async () => {
  await settleVerifications()
  setImageDetector(null)
})

const auth = (s) => ['Authorization', bearer(s.accessToken)]
const karachiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date())
const inDays = (n) => new Date(Date.parse(`${karachiToday()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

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
  const customer = await signedIn(agent, 'customer')
  return { agent, owner, admin, customer, venueId: id, menuId: silver.menu_id }
}

async function slotIn(venueId, days) {
  return (
    await one(
      `SELECT t.slot_id FROM time_slots t JOIN halls h ON h.hall_id = t.hall_id
        WHERE t.venue_id = $1 AND h.name = 'Main hall' AND t.start_time = '19:00'
          AND t.date = (now() AT TIME ZONE 'Asia/Karachi')::date + $2::int`,
      [venueId, days],
    )
  ).slot_id
}

const request = async (v, { days = 30, who = v.customer, ...body } = {}) =>
  v.agent
    .post('/api/quotations')
    .set(...auth(who))
    .send({
      slotId: await slotIn(v.venueId, days),
      eventType: 'walima',
      guestCount: 200,
      menuPackageId: v.menuId,
      message: 'We need a stage and separate seating.',
      ...body,
    })
const act = (v, id, action, who, body = {}) =>
  v.agent
    .post(`/api/quotations/${id}/${action}`)
    .set(...auth(who))
    .send(body)
const offer = (v, id, who, body) => act(v, id, 'offer', who, body)
const quote = (v, id, amount = '500000', validUntil = inDays(10)) =>
  offer(v, id, v.owner, { amount, terms: 'Includes stage decor and parking. Tax extra.', validUntil })
const thread = (v, id, who) => v.agent.get(`/api/quotations/${id}`).set(...auth(who))
const notices = async (userId) =>
  (
    await pool.query(`SELECT kind, title, message, link FROM notifications WHERE user_id = $1 ORDER BY sent_at`, [
      userId,
    ])
  ).rows

describe('EUC-18 main scenario', () => {
  it('request -> quote -> counter -> accept, both sides notified, then booked at the agreed price', async () => {
    const v = await liveVenue()
    // Steps 1-3
    const req = await request(v)
    expect(req.status).toBe(201)
    const q = req.body.quotation
    expect(q).toMatchObject({
      status: 'open',
      turn: 'venue_owner',
      guestCount: 200,
      eventType: 'walima',
      message: 'We need a stage and separate seating.',
      rounds: [],
      current: null,
    })
    expect(q.listPrice).toMatch(/^\d+\.\d{2}$/) // the menu price × guests, for reference
    expect(q).not.toHaveProperty('customer')
    const n1 = (await notices(v.owner.user.id)).at(-1)
    expect(n1).toMatchObject({
      kind: 'quotation.requested',
      title: 'New quotation request',
      link: `/owner/quotations/${q.id}`,
    })

    // Step 4-5: the owner quotes; the customer sees it.
    const quoted = await quote(v, q.id, '500000')
    expect(quoted.status).toBe(201)
    expect(quoted.body.quotation).toMatchObject({
      turn: 'customer',
      current: { round: 1, amount: '500000.00', proposedBy: 'venue_owner', status: 'proposed', validUntil: inDays(10) },
    })
    expect(quoted.body.quotation.customer.name).toBe(v.customer.user.name) // the owner sees who asked
    expect((await notices(v.customer.user.id)).at(-1)).toMatchObject({
      kind: 'quotation.quoted',
      title: 'Quotation received',
    })

    // Step 6-7: the customer counters; the owner's round becomes countered.
    const counter = await offer(v, q.id, v.customer, { amount: '450000', terms: 'Could you do 450k with the stage?' })
    expect(counter.status).toBe(201)
    const afterCounter = counter.body.quotation
    expect(afterCounter.turn).toBe('venue_owner')
    expect(afterCounter.rounds.map((r) => [r.round, r.status, r.proposedBy])).toEqual([
      [1, 'countered', 'venue_owner'],
      [2, 'proposed', 'customer'],
    ])
    // The customer's counter is valid for 7 days (or until the event, if sooner).
    expect(afterCounter.current.validUntil).toBe(inDays(7))
    expect((await notices(v.owner.user.id)).at(-1)).toMatchObject({
      kind: 'quotation.countered',
      title: 'Counter-offer received',
    })

    // The owner revises (round 3), the customer accepts it. Step 8: both notified.
    expect((await quote(v, q.id, '470000')).body.quotation.current.round).toBe(3)
    expect((await notices(v.customer.user.id)).at(-1).title).toBe('Quotation revised')
    const accepted = await act(v, q.id, 'accept', v.customer)
    expect(accepted.status).toBe(200)
    expect(accepted.body.quotation).toMatchObject({
      status: 'accepted',
      turn: null,
      agreedAmount: '470000.00',
      closedBy: 'customer',
    })
    expect(accepted.body.quotation.rounds.map((r) => r.status)).toEqual(['countered', 'countered', 'accepted'])
    expect((await notices(v.customer.user.id)).at(-1)).toMatchObject({ kind: 'quotation.accepted' })
    expect((await notices(v.owner.user.id)).at(-1)).toMatchObject({ kind: 'quotation.accepted' })

    // Book at the agreed price: a normal request the owner confirms; total = the agreed amount.
    const booked = await act(v, q.id, 'book', v.customer, {
      eventName: 'Ali & Sara’s Walima',
      hostName: 'Ali Khan',
      hostPhone: '0300-1234567',
    })
    expect(booked.status).toBe(201)
    expect(booked.body.booking).toMatchObject({ status: 'requested', totalAmount: '470000.00', guestCount: 200 })
    expect(booked.body.booking.advanceDue).toMatch(/^\d+\.00$/)
    expect(booked.body.booking.specialRequests).toContain('Agreed quotation: Rs. 470,000')
    expect(booked.body.quotation).toMatchObject({ status: 'booked', bookingId: booked.body.booking.bookingId })
    expect(await one(`SELECT status FROM time_slots WHERE slot_id = $1`, [q.slot.id])).toEqual({ status: 'booked' })
    expect(await one(`SELECT booking_id FROM quotations WHERE status = 'accepted'`)).toEqual({
      booking_id: booked.body.booking.bookingId,
    })
    const inbox = await v.agent.get('/api/owner/bookings').set(...auth(v.owner))
    expect(inbox.body.data.map((b) => b.bookingId)).toContain(booked.body.booking.bookingId)
    // Only once.
    expect(
      (await act(v, q.id, 'book', v.customer, { eventName: 'Again', hostName: 'Ali Khan', hostPhone: '0300-1234567' }))
        .body.error.code,
    ).toBe('QUOTATION_CLOSED')
  })

  it('the owner can accept the customer’s counter-offer', async () => {
    const v = await liveVenue()
    const { id } = (await request(v)).body.quotation
    await quote(v, id)
    await offer(v, id, v.customer, { amount: '400000' })
    const res = await act(v, id, 'accept', v.owner)
    expect(res.body.quotation).toMatchObject({ status: 'accepted', agreedAmount: '400000.00', closedBy: 'venue_owner' })
  })
})

describe('whose turn it is', () => {
  it('only the side that did not make the waiting offer may answer it', async () => {
    const v = await liveVenue()
    const { id } = (await request(v)).body.quotation
    // Nothing quoted yet: the customer can't accept, reject or counter.
    for (const [action, body] of [
      ['accept', {}],
      ['reject', {}],
      ['offer', { amount: '1000' }],
    ]) {
      const res = await act(v, id, action, v.customer, body)
      expect(res.status, action).toBe(403)
      expect(res.body.error.code).toBe('NOT_YOUR_TURN')
    }
    await quote(v, id)
    // The owner can't answer their own quotation.
    expect((await act(v, id, 'accept', v.owner)).body.error.code).toBe('NOT_YOUR_TURN')
    expect((await quote(v, id, '1')).body.error.code).toBe('NOT_YOUR_TURN')
    await offer(v, id, v.customer, { amount: '450000' })
    expect((await act(v, id, 'accept', v.customer)).body.error.code).toBe('NOT_YOUR_TURN')
    expect(await count(`SELECT count(*) FROM quotations WHERE status = 'proposed'`)).toBe(1)
  })

  it('two answers at the same moment: exactly one goes through', async () => {
    const v = await liveVenue()
    const { id } = (await request(v)).body.quotation
    await quote(v, id)
    const results = await Promise.all([
      act(v, id, 'accept', v.customer),
      act(v, id, 'reject', v.customer, { reason: 'Too much' }),
      offer(v, id, v.customer, { amount: '300000' }),
    ])
    expect(results.filter((r) => r.status < 300)).toHaveLength(1)
    expect(results.filter((r) => r.status === 409 || r.status === 403)).toHaveLength(2)
    expect(await count(`SELECT count(*) FROM quotations WHERE status = 'proposed'`)).toBeLessThanOrEqual(1)
  })

  it('stops after 10 offers', async () => {
    const v = await liveVenue()
    const { id } = (await request(v)).body.quotation
    for (let i = 0; i < 5; i++) {
      expect((await quote(v, id, String(600000 - i * 10000))).status).toBe(201)
      expect((await offer(v, id, v.customer, { amount: String(400000 + i * 10000) })).status).toBe(201)
    }
    const eleventh = await quote(v, id, '500000')
    expect(eleventh.status).toBe(409)
    expect(eleventh.body.error.code).toBe('TOO_MANY_ROUNDS')
    expect((await act(v, id, 'accept', v.owner)).status).toBe(200)
  })
})

describe('ending it: reject, decline, withdraw', () => {
  it('the customer rejects the quotation; both notified; closed for good', async () => {
    const v = await liveVenue()
    const { id } = (await request(v)).body.quotation
    await quote(v, id)
    const res = await act(v, id, 'reject', v.customer, { reason: 'Found a cheaper hall' })
    expect(res.body.quotation).toMatchObject({
      status: 'rejected',
      closedBy: 'customer',
      closeReason: 'Found a cheaper hall',
      current: null,
    })
    expect(res.body.quotation.rounds[0].status).toBe('rejected')
    expect((await notices(v.owner.user.id)).at(-1).message).toContain('Reason: Found a cheaper hall.')
    expect((await notices(v.customer.user.id)).at(-1).kind).toBe('quotation.rejected')
    expect((await quote(v, id)).body.error.code).toBe('QUOTATION_CLOSED')
    // A new request for the same slot is fine once the old one is closed.
    expect((await request(v)).status).toBe(201)
  })

  it('the owner turns a request down before quoting', async () => {
    const v = await liveVenue()
    const { id } = (await request(v)).body.quotation
    const res = await act(v, id, 'reject', v.owner, { reason: 'We are closed for renovation that week' })
    expect(res.body.quotation).toMatchObject({ status: 'rejected', closedBy: 'venue_owner', rounds: [] })
    expect((await notices(v.customer.user.id)).at(-1).message).toContain('turned down')
  })

  it('the customer withdraws an open request; only the customer may', async () => {
    const v = await liveVenue()
    const { id } = (await request(v)).body.quotation
    await quote(v, id)
    expect((await act(v, id, 'withdraw', v.owner)).status).toBe(403)
    const res = await act(v, id, 'withdraw', v.customer, { reason: 'Plans changed' })
    expect(res.body.quotation).toMatchObject({ status: 'withdrawn', closedBy: 'customer' })
    expect((await notices(v.owner.user.id)).at(-1).kind).toBe('quotation.withdrawn')
  })
})

describe('EUC-18 5.1: past the valid-until date', () => {
  it('expires, informs both parties, and can no longer be answered or booked', async () => {
    const v = await liveVenue()
    const { id } = (await request(v)).body.quotation
    await quote(v, id)
    await pool.query(`UPDATE quotations SET valid_until = current_date - 1 WHERE request_id = $1`, [id])
    const res = await thread(v, id, v.customer) // reading settles it
    expect(res.body.quotation).toMatchObject({ status: 'expired', closedBy: 'system', turn: null })
    expect(res.body.quotation.rounds[0].status).toBe('expired')
    expect((await notices(v.customer.user.id)).at(-1).kind).toBe('quotation.expired')
    expect((await notices(v.owner.user.id)).at(-1).kind).toBe('quotation.expired')
    expect((await act(v, id, 'accept', v.customer)).body.error.code).toBe('QUOTATION_CLOSED')
    expect(
      (
        await act(v, id, 'book', v.customer, {
          eventName: 'Late Walima',
          hostName: 'Ali Khan',
          hostPhone: '0300-1234567',
        })
      ).body.error.code,
    ).toBe('QUOTATION_CLOSED')
    expect(await expireQuotations()).toBe(0) // nothing twice, no second notification
    expect((await notices(v.owner.user.id)).filter((n) => n.kind === 'quotation.expired')).toHaveLength(1)
  })

  it('a request nobody finished expires once the event date has passed', async () => {
    const v = await liveVenue()
    const { id, slot } = (await request(v)).body.quotation
    await pool.query(`UPDATE time_slots SET date = current_date - 2 WHERE slot_id = $1`, [slot.id])
    expect(await expireQuotations()).toBe(1)
    expect((await thread(v, id, v.owner)).body.quotation.status).toBe('expired')
  })
})

describe('checks', () => {
  it('validates the request and the offers', async () => {
    const v = await liveVenue()
    expect((await request(v, { guestCount: 5000 })).body.error.details[0].field).toBe('guestCount')
    expect((await request(v, { guestCount: 10 })).status).toBe(400)
    expect((await request(v, { eventType: 'rave' })).status).toBe(400)
    expect((await request(v, { message: 'x'.repeat(1001) })).status).toBe(400)
    const { id, slot } = (await request(v)).body.quotation
    const dup = await request(v)
    expect(dup.status).toBe(409)
    expect(dup.body.error.code).toBe('ALREADY_REQUESTED')

    // The owner's quotation needs a valid-until date: not past, not after the event, at most 90 days.
    expect((await offer(v, id, v.owner, { amount: '500000' })).body.error.details[0].field).toBe('validUntil')
    expect((await quote(v, id, '500000', inDays(-1))).body.error.details[0].message).toMatch(/past/)
    expect((await quote(v, id, '500000', inDays(31))).body.error.details[0].message).toMatch(/after the event/)
    expect((await quote(v, id, '0')).status).toBe(400)
    expect((await quote(v, id, '-5')).status).toBe(400)
    expect((await offer(v, id, v.owner, { amount: '5', validUntil: inDays(3), terms: 'x'.repeat(2001) })).status).toBe(
      400,
    )
    expect(slot.date).toBe(inDays(30))
    await quote(v, id)
    // The customer's counter can't set its own validity.
    expect(
      (await offer(v, id, v.customer, { amount: '400000', validUntil: inDays(5) })).body.error.details[0].field,
    ).toBe('validUntil')
    expect(await count('SELECT count(*) FROM quotations')).toBe(1)
  })

  it('no quotation for a booked slot (with other free slots offered)', async () => {
    const v = await liveVenue()
    const slotId = await slotIn(v.venueId, 25)
    await pool.query(`UPDATE time_slots SET status = 'blocked' WHERE slot_id = $1`, [slotId])
    const res = await request(v, { days: 25 })
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('SLOT_UNAVAILABLE')
    expect(res.body.error.details.alternatives.dates.length).toBeGreaterThan(0)
  })

  it('booking: only once accepted, and only while the slot is still free', async () => {
    const v = await liveVenue()
    const details = { eventName: 'Ali & Sara’s Walima', hostName: 'Ali Khan', hostPhone: '0300-1234567' }
    const { id, slot } = (await request(v)).body.quotation
    await quote(v, id)
    expect((await act(v, id, 'book', v.customer, details)).body.error.code).toBe('NOT_ACCEPTED')
    await act(v, id, 'accept', v.customer)
    // Someone else books the slot meanwhile (nothing holds it during a negotiation).
    const other = await signedIn(v.agent, 'customer')
    await v.agent
      .post(`/api/slots/${slot.id}/hold`)
      .set(...auth(other))
      .send({})
    const res = await act(v, id, 'book', v.customer, details)
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('SLOT_TAKEN')
    expect((await thread(v, id, v.customer)).body.quotation).toMatchObject({
      status: 'accepted',
      slot: { free: false },
    })
    expect(await count('SELECT count(*) FROM bookings')).toBe(0)
  })
})

describe('who sees what', () => {
  it('only the customer and the venue’s owner; the owner’s inbox tabs', async () => {
    const v = await liveVenue()
    const a = (await request(v, { days: 30 })).body.quotation
    const b = (await request(v, { days: 31 })).body.quotation
    await quote(v, b.id)
    const otherCustomer = await signedIn(v.agent, 'customer')
    const otherOwner = await signedIn(v.agent, 'venue_owner')
    const decorator = await signedIn(v.agent, 'decorator')
    expect((await thread(v, a.id, otherCustomer)).status).toBe(404)
    expect((await thread(v, a.id, otherOwner)).status).toBe(404)
    expect((await thread(v, a.id, decorator)).status).toBe(403)
    expect((await v.agent.get(`/api/quotations/${a.id}`)).status).toBe(401)
    expect((await quote({ ...v, owner: otherOwner }, a.id)).status).toBe(404)
    expect((await request(v, { who: v.owner })).status).toBe(403) // owners don't request quotations

    const tab = (t) => v.agent.get(`/api/owner/quotations?tab=${t}`).set(...auth(v.owner))
    const needs = await tab('needs_reply')
    expect(needs.body.data.map((q) => q.id)).toEqual([a.id])
    expect(needs.body.counts).toMatchObject({ needs_reply: 1, waiting: 1, closed: 0, all: 2 })
    expect((await tab('waiting')).body.data.map((q) => q.id)).toEqual([b.id])
    expect((await v.agent.get('/api/owner/quotations').set(...auth(otherOwner))).body.data).toEqual([])
    const mine = await v.agent.get('/api/quotations').set(...auth(v.customer))
    expect(mine.body.data.map((q) => q.id).sort()).toEqual([a.id, b.id].sort())
    expect((await v.agent.get('/api/quotations').set(...auth(otherCustomer))).body.data).toEqual([])
  })

  it('REQ-48: the admin reviewing a dispute sees the quotation behind the booking', async () => {
    const v = await liveVenue()
    const { id } = (await request(v)).body.quotation
    await quote(v, id, '480000')
    await act(v, id, 'accept', v.customer)
    const { booking } = (
      await act(v, id, 'book', v.customer, {
        eventName: 'Ali & Sara’s Walima',
        hostName: 'Ali Khan',
        hostPhone: '0300-1234567',
      })
    ).body
    await v.agent
      .post(`/api/owner/bookings/${booking.bookingId}/confirm`)
      .set(...auth(v.owner))
      .send({})
    const d = await v.agent
      .post(`/api/bookings/${booking.bookingId}/disputes`)
      .set(...auth(v.customer))
      .send({
        category: 'service_not_as_described',
        description: 'The stage in the agreed quotation was never set up on the day.',
      })
    expect(d.status).toBe(201)
    const res = await v.agent.get(`/api/admin/disputes/${d.body.dispute.id}`).set(...auth(v.admin))
    expect(res.body.quotations).toHaveLength(1)
    expect(res.body.quotations[0]).toMatchObject({ status: 'booked', agreedAmount: '480000.00' })
  })
})
