import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { api, bearer } from './helpers/app.js'
import { count, one, pool, resetDb } from './helpers/db.js'
import { signedIn } from './helpers/factories.js'
import { submitListing, useTempStorage } from './helpers/venues.js'
import { setImageDetector } from '../src/integrations/imageDetection.js'
import { settleVerifications } from '../src/modules/venues/imageVerification.js'
import { runBookingJobs } from '../src/modules/bookings/service.js'

// EUC-19 Track Payments (REQ-25, REQ-26): the venue owner records advance / balance payments made outside the
// platform; never more than the balance (3.1); both sides see the history and balance; the customer is notified.
// Nothing is processed: there is no gateway and no money moves.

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

async function slotIn(venueId, days) {
  const row = await one(
    `SELECT t.slot_id FROM time_slots t JOIN halls h ON h.hall_id = t.hall_id
      WHERE t.venue_id = $1 AND h.name = 'Main hall' AND t.start_time = '19:00'
        AND t.date = (now() AT TIME ZONE 'Asia/Karachi')::date + $2::int`,
    [venueId, days],
  )
  return row.slot_id
}

// A booking by `c`, confirmed by the owner unless status = 'requested'.
async function bookingFor(v, c, { days = 20, status = 'confirmed' } = {}) {
  const slotId = await slotIn(v.venueId, days)
  await v.agent
    .post(`/api/slots/${slotId}/hold`)
    .set(...auth(c))
    .send({})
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
  const { bookingId, totalAmount, advanceDue } = res.body.booking
  if (status !== 'requested')
    await v.agent
      .post(`/api/owner/bookings/${bookingId}/confirm`)
      .set(...auth(v.owner))
      .send({})
  return { bookingId, slotId, totalAmount, advanceDue }
}

const pay = (v, bookingId, body, who = v.owner) =>
  v.agent
    .post(`/api/owner/bookings/${bookingId}/payments`)
    .set(...auth(who))
    .send({ type: 'advance', method: 'jazzcash', reference: 'TXN-881234', paidOn: karachiToday(), ...body })
const history = (v, bookingId, who) => v.agent.get(`/api/bookings/${bookingId}/payments`).set(...auth(who))
const voidIt = (v, bookingId, paymentId, reason = 'Entered the wrong amount', who = v.owner) =>
  v.agent
    .post(`/api/owner/bookings/${bookingId}/payments/${paymentId}/void`)
    .set(...auth(who))
    .send({ reason })
// Rupee amounts in the tests are whole numbers; this keeps the test free of float maths too.
const rupees = (n) => `${n}.00`
const whole = (amount) => Number(amount.split('.')[0])

describe('EUC-19 steps 1-6: record a payment', () => {
  it('records an advance; balance recalculated; both sides see it; the customer is notified', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const b = await bookingFor(v, c)
    const total = whole(b.totalAmount)

    const res = await pay(v, b.bookingId, { amount: '50000', reference: '  TXN-881234 ' })
    expect(res.status).toBe(201)
    expect(res.body.payment).toMatchObject({
      bookingId: b.bookingId,
      amount: '50000.00',
      type: 'advance',
      method: 'jazzcash',
      reference: 'TXN-881234',
      paidOn: karachiToday(),
      status: 'recorded',
      void: null,
    })
    expect(res.body.summary).toMatchObject({
      totalAmount: b.totalAmount,
      paid: '50000.00',
      advancePaid: '50000.00',
      balance: rupees(total - 50000),
      paymentCount: 1,
      fullyPaid: false,
    })
    // ERD bookings.advance_amount follows the advance actually received.
    expect((await one('SELECT advance_amount FROM bookings WHERE booking_id = $1', [b.bookingId])).advance_amount).toBe(
      '50000.00',
    )

    // REQ-26: the customer and the owner both see the history and the balance.
    for (const who of [c, v.owner]) {
      const h = await history(v, b.bookingId, who)
      expect(h.status).toBe(200)
      expect(h.body.summary.balance).toBe(rupees(total - 50000))
      expect(h.body.payments).toHaveLength(1)
    }
    // Who typed it in is for the venue's side only.
    expect((await history(v, b.bookingId, c)).body.payments[0]).not.toHaveProperty('recordedBy')
    expect((await history(v, b.bookingId, v.owner)).body.payments[0].recordedBy).toBe(v.owner.user.name)

    // The booking itself carries the totals (My bookings, the owner's inbox).
    const mine = await v.agent.get(`/api/bookings/${b.bookingId}`).set(...auth(c))
    expect(mine.body.booking).toMatchObject({ amountPaid: '50000.00', balanceDue: rupees(total - 50000) })

    // Step 6 / UC-17: the customer is told; the owner (who did it) isn't.
    const n = await one(
      `SELECT user_id, type, kind, title, message, link FROM notifications WHERE booking_id = $1 AND type = 'payment'`,
      [b.bookingId],
    )
    expect(n).toMatchObject({
      user_id: c.user.id,
      kind: 'payment.recorded',
      title: 'Payment recorded',
      link: '/bookings',
    })
    expect(n.message).toContain('advance payment of Rs. 50,000 (JazzCash)')
    expect(n.message).toContain(`Balance due: Rs. ${(total - 50000).toLocaleString('en-US')}.`)
  })

  it('a balance payment that clears it: fully paid, and nothing more can be recorded', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const b = await bookingFor(v, c)
    const total = whole(b.totalAmount)
    await pay(v, b.bookingId, { amount: '40000' })
    const rest = await pay(v, b.bookingId, {
      type: 'balance',
      method: 'cash',
      reference: '',
      amount: String(total - 40000),
    })
    expect(rest.status).toBe(201)
    expect(rest.body.summary).toMatchObject({ balance: '0.00', paid: b.totalAmount, fullyPaid: true, paymentCount: 2 })
    expect(rest.body.payment.reference).toBe('') // cash needs no reference

    const more = await pay(v, b.bookingId, { amount: '1' })
    expect(more.status).toBe(422)
    expect(more.body.error).toMatchObject({
      code: 'AMOUNT_EXCEEDS_BALANCE',
      message: 'This booking is already fully paid.',
    })
    const latest = await one(
      `SELECT message FROM notifications WHERE booking_id = $1 AND type = 'payment' ORDER BY sent_at DESC LIMIT 1`,
      [b.bookingId],
    )
    expect(latest.message).toContain('Your booking is now fully paid.')
  })

  it('a completed booking (event passed) can still take its balance payment', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const b = await bookingFor(v, c)
    await pool.query(`UPDATE time_slots SET date = current_date - 3 WHERE slot_id = $1`, [b.slotId])
    await runBookingJobs()
    expect((await one('SELECT status FROM bookings WHERE booking_id = $1', [b.bookingId])).status).toBe('completed')
    expect((await pay(v, b.bookingId, { type: 'balance', amount: '1000' })).status).toBe(201)
  })
})

describe('EUC-19 step 3.1: never more than the balance', () => {
  it('refuses an amount larger than the balance and saves nothing', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const b = await bookingFor(v, c)
    const total = whole(b.totalAmount)
    const res = await pay(v, b.bookingId, { amount: String(total + 1) })
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('AMOUNT_EXCEEDS_BALANCE')
    expect(res.body.error.message).toBe(
      `That’s more than the balance due of Rs. ${total.toLocaleString('en-US')}. Enter Rs. ${total.toLocaleString('en-US')} or less.`,
    )
    expect(res.body.error.details[0].field).toBe('amount')
    expect(await count('SELECT count(*) FROM payments')).toBe(0)
    expect(await count(`SELECT count(*) FROM notifications WHERE type = 'payment'`)).toBe(0)
    // Exactly the balance is fine.
    expect((await pay(v, b.bookingId, { amount: String(total) })).status).toBe(201)
  })

  it('three payments of 60% at the same moment: exactly one is saved', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const b = await bookingFor(v, c)
    const sixty = String(Math.floor((whole(b.totalAmount) * 6) / 10))
    const results = await Promise.all([1, 2, 3].map(() => pay(v, b.bookingId, { amount: sixty })))
    expect(results.map((r) => r.status).sort()).toEqual([201, 422, 422])
    expect(await count('SELECT count(*) FROM payments WHERE booking_id = $1', [b.bookingId])).toBe(1)
  })
})

describe('which bookings take payments', () => {
  it('not a request the venue hasn’t confirmed, nor a cancelled booking', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const requested = await bookingFor(v, c, { days: 20, status: 'requested' })
    const res = await pay(v, requested.bookingId, { amount: '1000' })
    expect(res.status).toBe(409)
    expect(res.body.error).toMatchObject({
      code: 'NOT_PAYABLE',
      message: 'Confirm the booking before recording payments on it.',
    })

    const cancelled = await bookingFor(v, c, { days: 21 })
    await v.agent
      .post(`/api/bookings/${cancelled.bookingId}/cancel`)
      .set(...auth(c))
      .send({ reason: 'Plans changed' })
    const late = await pay(v, cancelled.bookingId, { amount: '1000' })
    expect(late.status).toBe(409)
    expect(late.body.error.code).toBe('NOT_PAYABLE')
    expect(await count('SELECT count(*) FROM payments')).toBe(0)
  })

  it('an offline booking: recorded against its agreed amount, no notification; without an amount, refused', async () => {
    const v = await liveVenue()
    const offline = async (days, totalAmount) =>
      (
        await v.agent
          .post('/api/owner/bookings/offline')
          .set(...auth(v.owner))
          .send({
            slotId: await slotIn(v.venueId, days),
            clientName: 'Bilal Ahmed',
            clientPhone: '0321-7654321',
            eventType: 'mehndi',
            guestCount: 200,
            ...(totalAmount ? { totalAmount } : {}),
          })
      ).body.booking.bookingId
    const priced = await offline(20, '300000')
    const res = await pay(v, priced, { amount: '100000', method: 'cash', reference: '' })
    expect(res.status).toBe(201)
    expect(res.body.summary).toMatchObject({ balance: '200000.00', fullyPaid: false })
    expect(await count(`SELECT count(*) FROM notifications WHERE type = 'payment'`)).toBe(0)

    const unpriced = await offline(21)
    const none = await pay(v, unpriced, { amount: '1000' })
    expect(none.status).toBe(409)
    expect(none.body.error.code).toBe('NO_AGREED_AMOUNT')
    expect((await history(v, unpriced, v.owner)).body.summary.fullyPaid).toBe(false)
  })
})

describe('who may record and see payments', () => {
  it('only the venue’s owner records; only the two parties see them', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const b = await bookingFor(v, c)
    const otherOwner = await signedIn(v.agent, 'venue_owner')
    const otherCustomer = await signedIn(v.agent, 'customer')
    const decorator = await signedIn(v.agent, 'decorator')

    expect((await pay(v, b.bookingId, { amount: '1000' }, otherOwner)).status).toBe(404)
    expect((await pay(v, b.bookingId, { amount: '1000' }, c)).status).toBe(403) // REQ-25: the owner records
    expect((await pay(v, b.bookingId, { amount: '1000' }, decorator)).status).toBe(403)
    expect((await v.agent.post(`/api/owner/bookings/${b.bookingId}/payments`).send({})).status).toBe(401)
    expect((await pay(v, '00000000-0000-4000-8000-000000000000', { amount: '1000' })).status).toBe(404)
    expect(await count('SELECT count(*) FROM payments')).toBe(0)

    expect((await history(v, b.bookingId, otherCustomer)).status).toBe(404)
    expect((await history(v, b.bookingId, otherOwner)).status).toBe(404)
    expect((await history(v, b.bookingId, v.admin)).status).toBe(403)
    expect((await v.agent.get(`/api/bookings/${b.bookingId}/payments`)).status).toBe(401)
  })

  it('validates amount, type, method, reference and date', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const b = await bookingFor(v, c)
    const bad = [
      { amount: '0' },
      { amount: '-500' },
      { amount: '10.505' },
      { amount: 5000 },
      { amount: '5000', type: 'deposit' },
      { amount: '5000', method: 'stripe' },
      { amount: '5000', paidOn: '2026-02-30' },
      { amount: '5000', paidOn: '20-12-2026' },
      { amount: '5000', reference: 'x'.repeat(61) },
      { amount: '5000', card: '4242424242424242' }, // no card fields, ever
    ]
    for (const body of bad) {
      const res = await pay(v, b.bookingId, body)
      expect(res.status, JSON.stringify(body)).toBe(400)
    }
    // Checked in the service: a reference unless cash, no future date, nothing older than 2 years.
    const noRef = await pay(v, b.bookingId, { amount: '5000', method: 'bank_transfer', reference: ' ' })
    expect(noRef.body.error.details).toEqual([
      { field: 'reference', message: 'Add the transaction ID, receipt or cheque number.' },
    ])
    const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)
    const future = await pay(v, b.bookingId, { amount: '5000', paidOn: tomorrow })
    expect(future.body.error.details[0]).toMatchObject({
      field: 'paidOn',
      message: 'The payment date can’t be in the future.',
    })
    expect((await pay(v, b.bookingId, { amount: '5000', paidOn: '2020-01-01' })).status).toBe(400)
    expect(await count('SELECT count(*) FROM payments')).toBe(0)
    // A past date is stored as that day in Pakistan.
    const lastWeek = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10)
    const ok = await pay(v, b.bookingId, { amount: '5000.5', paidOn: lastWeek })
    expect(ok.body.payment).toMatchObject({ amount: '5000.50', paidOn: lastWeek })
  })
})

describe('voiding a wrong entry', () => {
  it('is kept in the history, leaves the totals, and the customer is told', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const b = await bookingFor(v, c)
    const total = whole(b.totalAmount)
    const wrong = (await pay(v, b.bookingId, { amount: '70000' })).body.payment
    await pay(v, b.bookingId, { amount: '30000', type: 'balance', method: 'cash' })

    const res = await voidIt(v, b.bookingId, wrong.id, 'Typed 70,000 instead of 7,000')
    expect(res.status).toBe(200)
    expect(res.body.payment).toMatchObject({
      id: wrong.id,
      status: 'void',
      void: { reason: 'Typed 70,000 instead of 7,000' },
    })
    expect(res.body.summary).toMatchObject({ paid: '30000.00', advancePaid: '0.00', balance: rupees(total - 30000) })
    expect((await one('SELECT advance_amount FROM bookings WHERE booking_id = $1', [b.bookingId])).advance_amount).toBe(
      '0.00',
    )
    const seen = (await history(v, b.bookingId, c)).body
    expect(seen.payments.map((p) => p.status)).toEqual(['void', 'recorded'])
    expect(seen.payments[0].void).not.toHaveProperty('by')
    const n = await one(`SELECT title, message FROM notifications WHERE kind = 'payment.voided'`)
    expect(n.title).toBe('Payment entry voided')
    expect(n.message).toContain('Reason: Typed 70,000 instead of 7,000.')

    // Twice: refused. Not the owner: 404. A payment of another booking: 404.
    expect((await voidIt(v, b.bookingId, wrong.id)).body.error.code).toBe('ALREADY_VOID')
    const otherOwner = await signedIn(v.agent, 'venue_owner')
    const kept = seen.payments[1].id
    expect((await voidIt(v, b.bookingId, kept, 'Not mine to change', otherOwner)).status).toBe(404)
    expect((await voidIt(v, b.bookingId, kept, 'x')).status).toBe(400)
    const other = await bookingFor(v, c, { days: 22 })
    expect((await voidIt(v, other.bookingId, kept)).status).toBe(404)
    expect(await count(`SELECT count(*) FROM payments WHERE status = 'void'`)).toBe(1)
  })
})

describe('REQ-48: the admin reviewing a dispute sees the payments', () => {
  it('lists them with the balance', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const b = await bookingFor(v, c)
    await pay(v, b.bookingId, { amount: '25000' })
    const d = await v.agent
      .post(`/api/bookings/${b.bookingId}/disputes`)
      .set(...auth(c))
      .send({
        category: 'service_not_as_described',
        description: 'The venue asked for more money than the agreed advance at the door.',
      })
    expect(d.status).toBe(201)
    const res = await v.agent.get(`/api/admin/disputes/${d.body.dispute.id}`).set(...auth(v.admin))
    expect(res.status).toBe(200)
    expect(res.body.payments.summary.paid).toBe('25000.00')
    expect(res.body.payments.payments[0]).toMatchObject({ amount: '25000.00', recordedBy: v.owner.user.name })
  })
})
