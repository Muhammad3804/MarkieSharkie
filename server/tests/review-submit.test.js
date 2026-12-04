import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { api, bearer } from './helpers/app.js'
import { count, one, pool, resetDb } from './helpers/db.js'
import { signedIn } from './helpers/factories.js'
import { submitListing, useTempStorage } from './helpers/venues.js'
import { setImageDetector } from '../src/integrations/imageDetection.js'
import { settleVerifications } from '../src/modules/venues/imageVerification.js'
import { runBookingJobs } from '../src/modules/bookings/service.js'

// EUC-29 Submit Review (REQ-42): only after a Completed booking, once per booking, 1-5 stars + optional comment, and
// the venue's average rating is recalculated.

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

async function slotIn(venueId, days, hall = 'Main hall') {
  const row = await one(
    `SELECT t.slot_id FROM time_slots t JOIN halls h ON h.hall_id = t.hall_id
      WHERE t.venue_id = $1 AND h.name = $2 AND t.start_time = '19:00'
        AND t.date = (now() AT TIME ZONE 'Asia/Karachi')::date + $3::int`,
    [venueId, hall, days],
  )
  return row.slot_id
}

// A booking by `c`, `days` from today; status 'requested' | 'confirmed' | 'completed' (the event date moved into the
// past by `pastBy` days, then the nightly job run) | 'past-confirmed' (date passed, job not run yet).
async function bookingFor(v, c, { days = 20, status = 'completed', pastBy = 2 } = {}) {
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
  const { bookingId } = res.body.booking
  if (status !== 'requested') {
    await v.agent
      .post(`/api/owner/bookings/${bookingId}/confirm`)
      .set(...auth(v.owner))
      .send({})
  }
  if (status === 'completed' || status === 'past-confirmed') {
    await pool.query(`UPDATE time_slots SET date = current_date - $2::int WHERE slot_id = $1`, [slotId, pastBy])
    if (status === 'completed') await runBookingJobs()
  }
  return bookingId
}

const review = (v, who, bookingId, body) =>
  v.agent
    .post(`/api/bookings/${bookingId}/review`)
    .set(...auth(who))
    .send(body)
const venueRating = async (venueId) =>
  Number((await one('SELECT avg_rating FROM venues WHERE venue_id = $1', [venueId])).avg_rating)

describe('EUC-29 steps 2-6', () => {
  it('saves a rating and comment for a completed booking and updates the venue’s average rating', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const bookingId = await bookingFor(v, c)
    expect(await venueRating(v.venueId)).toBe(0)

    const res = await review(v, c, bookingId, { rating: 4, comment: '  Lovely lawn, the food was great.  ' })
    expect(res.status).toBe(201)
    expect(res.body.review).toMatchObject({
      bookingId,
      venueId: v.venueId,
      rating: 4,
      comment: 'Lovely lawn, the food was great.',
      hidden: false,
      createdAt: expect.any(String),
    })
    expect(res.body.venue).toMatchObject({ venueId: v.venueId, rating: 4, reviewCount: 1 })
    expect(await venueRating(v.venueId)).toBe(4)

    // On the public venue page (REQ-43) and in My bookings.
    const pub = await v.agent.get(`/api/venues/${v.venueId}/reviews`)
    expect(pub.body).toMatchObject({ rating: 4, reviewCount: 1 })
    expect(JSON.stringify(pub.body)).toContain('Lovely lawn')
    const mine = await v.agent.get('/api/bookings').set(...auth(c))
    expect(mine.body.data.find((b) => b.bookingId === bookingId).review).toMatchObject({ rating: 4, hidden: false })
  })

  it('the average is over every visible review: 5 and 2 make 3.5', async () => {
    const v = await liveVenue()
    const a = await signedIn(v.agent, 'customer')
    const b = await signedIn(v.agent, 'customer')
    await review(v, a, await bookingFor(v, a, { days: 20, pastBy: 2 }), { rating: 5 })
    const res = await review(v, b, await bookingFor(v, b, { days: 21, pastBy: 3 }), { rating: 2, comment: '' })
    expect(res.body.venue).toMatchObject({ rating: 3.5, reviewCount: 2 })
    expect(await venueRating(v.venueId)).toBe(3.5)
    // The comment is optional: an empty one is stored as nothing.
    expect(await one('SELECT comment FROM reviews WHERE customer_id = $1', [b.user.id])).toEqual({ comment: null })
  })

  it('an event whose date passed counts as completed even before the nightly job ran', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const bookingId = await bookingFor(v, c, { status: 'past-confirmed' })
    expect((await review(v, c, bookingId, { rating: 5 })).status).toBe(201)
    expect((await one('SELECT status FROM bookings WHERE booking_id = $1', [bookingId])).status).toBe('completed')
  })
})

describe('EUC-29 step 1.1: not completed, or already reviewed', () => {
  it('refuses a requested, a confirmed (future) and a cancelled booking', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const requested = await bookingFor(v, c, { days: 20, status: 'requested' })
    const confirmed = await bookingFor(v, c, { days: 21, status: 'confirmed' })
    const cancelled = await bookingFor(v, c, { days: 22, status: 'requested' })
    await v.agent
      .post(`/api/bookings/${cancelled}/cancel`)
      .set(...auth(c))
      .send({ reason: 'Plans changed' })
    for (const id of [requested, confirmed, cancelled]) {
      const res = await review(v, c, id, { rating: 5 })
      expect(res.status).toBe(409)
      expect(res.body.error.code).toBe('NOT_COMPLETED')
      expect(res.body.error.message).toMatch(/once your event has taken place/)
    }
    expect(await count('SELECT count(*) FROM reviews')).toBe(0)
  })

  it('once per booking: a second review is refused and the first stays', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const bookingId = await bookingFor(v, c)
    await review(v, c, bookingId, { rating: 5, comment: 'First' })
    const again = await review(v, c, bookingId, { rating: 1, comment: 'Changed my mind' })
    expect(again.status).toBe(409)
    expect(again.body.error.code).toBe('ALREADY_REVIEWED')
    expect(await one('SELECT rating, comment FROM reviews WHERE booking_id = $1', [bookingId])).toEqual({
      rating: 5,
      comment: 'First',
    })
    expect(await venueRating(v.venueId)).toBe(5)
  })

  it('two submissions at the same moment: exactly one is saved', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const bookingId = await bookingFor(v, c)
    const results = await Promise.all([1, 2, 3].map((n) => review(v, c, bookingId, { rating: n + 2 })))
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409])
    expect(await count('SELECT count(*) FROM reviews WHERE booking_id = $1', [bookingId])).toBe(1)
    const saved = await one('SELECT rating FROM reviews WHERE booking_id = $1', [bookingId])
    expect(await venueRating(v.venueId)).toBe(saved.rating)
  })
})

describe('who may review, and what', () => {
  it('only the booking’s own customer: others 404, an owner 403, a visitor 401', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const other = await signedIn(v.agent, 'customer')
    const bookingId = await bookingFor(v, c)
    expect((await review(v, other, bookingId, { rating: 5 })).status).toBe(404)
    expect((await review(v, v.owner, bookingId, { rating: 5 })).status).toBe(403)
    expect((await v.agent.post(`/api/bookings/${bookingId}/review`).send({ rating: 5 })).status).toBe(401)
    expect((await review(v, c, '00000000-0000-4000-8000-000000000000', { rating: 5 })).status).toBe(404)
    expect(await count('SELECT count(*) FROM reviews')).toBe(0)
  })

  it('validates the rating (whole number 1-5) and the comment length', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const bookingId = await bookingFor(v, c)
    for (const body of [{}, { rating: 0 }, { rating: 6 }, { rating: 3.5 }, { rating: '5' }, { rating: 5, extra: 1 }]) {
      const res = await review(v, c, bookingId, body)
      expect(res.status, JSON.stringify(body)).toBe(400)
    }
    const long = await review(v, c, bookingId, { rating: 5, comment: 'x'.repeat(1001) })
    expect(long.status).toBe(400)
    expect(long.body.error.details[0]).toMatchObject({ field: 'comment' })
    // Text is stored as written (the page shows it as text, never HTML).
    const html = '<b>Great</b> & <script>alert(1)</script>'
    expect((await review(v, c, bookingId, { rating: 5, comment: html })).body.review.comment).toBe(html)
  })
})

describe('moderation still applies (REQ-44)', () => {
  it('a review an admin hides leaves the average; its author sees it as hidden, the owner doesn’t see it', async () => {
    const v = await liveVenue()
    const a = await signedIn(v.agent, 'customer')
    const b = await signedIn(v.agent, 'customer')
    const keep = await bookingFor(v, a, { days: 20, pastBy: 2 })
    const hide = await bookingFor(v, b, { days: 21, pastBy: 3 })
    await review(v, a, keep, { rating: 5 })
    const { review: hidden } = (await review(v, b, hide, { rating: 1, comment: 'Spam spam spam' })).body
    expect(await venueRating(v.venueId)).toBe(3)

    const res = await v.agent
      .post(`/api/admin/reviews/${hidden.id}/hide`)
      .set(...auth(v.admin))
      .send({ reason: 'Not about the venue' })
    expect(res.status).toBe(200)
    expect(await venueRating(v.venueId)).toBe(5)

    const mine = await v.agent.get(`/api/bookings/${hide}`).set(...auth(b))
    expect(mine.body.booking.review).toMatchObject({ rating: 1, hidden: true })
    const owners = await v.agent.get(`/api/bookings/${hide}`).set(...auth(v.owner))
    expect(owners.body.booking.review).toBeNull()
    // Hidden or not, it still counts as this booking's one review.
    expect((await review(v, b, hide, { rating: 4 })).body.error.code).toBe('ALREADY_REVIEWED')
  })
})
