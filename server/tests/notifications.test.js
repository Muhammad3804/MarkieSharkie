import http from 'node:http'
import request from 'supertest'
import { io as connect } from 'socket.io-client'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bearer, testApp } from './helpers/app.js'
import { count, one, pool, resetDb } from './helpers/db.js'
import { signedIn } from './helpers/factories.js'
import { submitListing, useTempStorage } from './helpers/venues.js'
import { setImageDetector } from '../src/integrations/imageDetection.js'
import { settleVerifications } from '../src/modules/venues/imageVerification.js'
import { runBookingJobs } from '../src/modules/bookings/service.js'
import { attachRealtime, closeRealtime } from '../src/realtime/index.js'

// EUC-31 Receive Notifications (REQ-45, UC-15/16): booking events and venue decisions create in-app notifications for
// the affected user (step 2), listed newest first (3, 4), kept for users who are offline (3.1), marked read (5).

let storage
let server
let url
const sockets = []
beforeAll(async () => {
  storage = useTempStorage()
  server = http.createServer(testApp())
  attachRealtime(server, { corsOrigin: 'http://localhost:5173' })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${server.address().port}`
})
afterAll(async () => {
  await closeRealtime()
  storage.cleanup()
})
beforeEach(async () => {
  await resetDb()
  setImageDetector(async () => ({ score: 0.05 }))
})
afterEach(async () => {
  for (const s of sockets.splice(0)) s.disconnect()
  await settleVerifications()
  setImageDetector(null)
})

const auth = (s) => ['Authorization', bearer(s.accessToken)]
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const inbox = async (agent, who, query = '') => (await agent.get(`/api/notifications${query}`).set(...auth(who))).body
const kinds = async (agent, who) => (await inbox(agent, who)).data.map((n) => n.kind)

async function liveVenue() {
  const agent = request(server)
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

async function book(v, c, days = 40) {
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
  return { slotId, bookingId: res.body.booking.bookingId }
}

const confirm = (v, id) =>
  v.agent
    .post(`/api/owner/bookings/${id}/confirm`)
    .set(...auth(v.owner))
    .send({})

function socketFor(session) {
  const socket = connect(url, { transports: ['websocket'], reconnection: false, auth: { token: session.accessToken } })
  sockets.push(socket)
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket))
    socket.once('connect_error', reject)
  })
}

describe('UC-16 booking alerts: the other side is told', () => {
  it('request -> owner; confirm -> customer; customer cancels -> owner', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const { bookingId } = await book(v, c, 45)

    const ownerInbox = await inbox(v.agent, v.owner)
    const requested = ownerInbox.data.find((n) => n.kind === 'booking.requested')
    expect(requested).toMatchObject({
      type: 'booking',
      title: 'New booking request',
      link: '/owner/bookings',
      bookingId,
      isRead: false,
      readAt: null,
      createdAt: expect.any(String),
    })
    expect(requested.message).toMatch(
      new RegExp(`^${c.body.name} wants .+ \\(Main hall\\) on \\w{3} \\d{1,2} \\w{3} \\d{4} for 150 guests\\.`),
    )
    expect(await kinds(v.agent, c)).toEqual([]) // the customer made the request: nothing for them

    await confirm(v, bookingId)
    const [confirmed] = (await inbox(v.agent, c)).data
    expect(confirmed).toMatchObject({ kind: 'booking.confirmed', title: 'Booking confirmed', link: '/bookings' })
    expect(confirmed.message).toMatch(
      /confirmed Ali & Sara’s Walima on .+\. Pay the advance of Rs\. 93,750 to the venue directly\./,
    )

    await v.agent
      .post(`/api/bookings/${bookingId}/cancel`)
      .set(...auth(c))
      .send({ reason: 'Family emergency' })
    const cancelled = (await inbox(v.agent, v.owner)).data[0]
    expect(cancelled).toMatchObject({ kind: 'booking.cancelled', link: '/owner/bookings?tab=closed' })
    expect(cancelled.message).toMatch(
      /cancelled Ali & Sara’s Walima on .+\. The slot is open again\. Refund to return: Rs\. 93,750\./,
    )
    expect(await kinds(v.agent, c)).toEqual(['booking.confirmed'])
  })

  it('decline -> customer, with the reason as the owner wrote it', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const { bookingId } = await book(v, c)
    await v.agent
      .post(`/api/owner/bookings/${bookingId}/reject`)
      .set(...auth(v.owner))
      .send({ reason: 'Hall under renovation that week' })
    const [declined] = (await inbox(v.agent, c)).data
    expect(declined).toMatchObject({ kind: 'booking.declined', title: 'Booking request declined' })
    expect(declined.message).toMatch(/declined your request for .+\. Reason: Hall under renovation that week\.$/)
  })

  it('the nightly job tells both sides about expired requests and completed events, once', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const stale = await book(v, c, 30)
    const done = await book(v, c, 31)
    await confirm(v, done.bookingId)
    await pool.query(`UPDATE time_slots SET date = current_date - 1 WHERE slot_id = $1`, [stale.slotId])
    await pool.query(`UPDATE time_slots SET date = current_date - 2 WHERE slot_id = $1`, [done.slotId])
    await runBookingJobs()
    await runBookingJobs()
    expect((await kinds(v.agent, c)).sort()).toEqual(['booking.completed', 'booking.confirmed', 'booking.expired'])
    expect(
      (await kinds(v.agent, v.owner)).filter((k) => k.startsWith('booking.') && k !== 'booking.requested').sort(),
    ).toEqual(['booking.completed', 'booking.expired'])
    const customerDone = (await inbox(v.agent, c)).data.find((n) => n.kind === 'booking.completed')
    expect(customerDone).toMatchObject({ title: 'How was your event?', link: '/bookings', bookingId: done.bookingId })
    expect(customerDone.message).toMatch(
      /^Your event at .+ on \w{3} \d{1,2} \w{3} \d{4} has taken place\. Write a review/,
    )
    const ownerExpired = (await inbox(v.agent, v.owner)).data.find((n) => n.kind === 'booking.expired')
    expect(ownerExpired.message).toContain(`The request from ${c.body.name} for `)
  })

  it('offline bookings (the owner’s own action, no customer account) and refused changes create nothing', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const slotId = await slotIn(v.venueId, 20)
    await v.agent
      .post('/api/owner/bookings/offline')
      .set(...auth(v.owner))
      .send({ slotId, clientName: 'Bilal Ahmed', clientPhone: '0321-7654321', eventType: 'barat', guestCount: 200 })
    const { bookingId } = await book(v, c, 21)
    await v.agent
      .post(`/api/bookings/${bookingId}/cancel`)
      .set(...auth(c))
      .send({ reason: 'Changed plans' })
    const before = await count(`SELECT count(*) FROM notifications`)
    expect((await confirm(v, bookingId)).status).toBe(409) // rolled back
    expect(await count(`SELECT count(*) FROM notifications`)).toBe(before)
    expect((await kinds(v.agent, v.owner)).filter((k) => k.startsWith('booking.'))).toEqual([
      'booking.cancelled',
      'booking.requested',
    ])
  })
})

describe('venue decisions: the owner is told (REQ-7, REQ-45)', () => {
  it('approve, suspend and unsuspend; reject and request changes carry the admin’s words', async () => {
    const v = await liveVenue()
    await v.agent
      .post(`/api/admin/venues/${v.venueId}/suspend`)
      .set(...auth(v.admin))
      .send({ reason: 'Fire safety certificate expired' })
    await v.agent
      .post(`/api/admin/venues/${v.venueId}/unsuspend`)
      .set(...auth(v.admin))
      .send({})
    const owned = (await inbox(v.agent, v.owner)).data
    expect(owned.map((n) => n.kind)).toEqual(['venue.unsuspended', 'venue.suspended', 'venue.approved'])
    expect(owned.every((n) => n.type === 'venue_approval' && n.link === '/owner/listings')).toBe(true)
    expect(owned[1].message).toMatch(
      /hidden from customers for now\. Reason: Fire safety certificate expired\. Confirmed bookings stay valid\./,
    )

    const owner2 = await signedIn(v.agent, 'venue_owner')
    const { id: second } = await submitListing(v.agent, owner2.accessToken)
    await settleVerifications()
    await v.agent
      .post(`/api/admin/venues/${second}/request-changes`)
      .set(...auth(v.admin))
      .send({ note: 'Please add a photo of the entrance.' })
    const [changes] = (await inbox(v.agent, owner2)).data
    expect(changes).toMatchObject({ kind: 'venue.changes_requested', title: 'Changes requested' })
    expect(changes.message).toContain('Note: Please add a photo of the entrance.')
    // Nobody else hears about another owner's venue.
    expect((await kinds(v.agent, v.owner)).filter((k) => k === 'venue.changes_requested')).toEqual([])
  })
})

describe('EUC-31 steps 4-5: the list and marking read', () => {
  it('own notifications only, newest first, unread filter and count, pages', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    for (const days of [40, 41, 42]) await book(v, c, days)
    const all = await inbox(v.agent, v.owner, '?pageSize=2')
    expect(all).toMatchObject({ page: 1, pageSize: 2, total: 4, pageCount: 2, unreadCount: 4 })
    expect(all.data.map((n) => n.kind)).toEqual(['booking.requested', 'booking.requested'])
    expect(Date.parse(all.data[0].createdAt)).toBeGreaterThanOrEqual(Date.parse(all.data[1].createdAt))
    const page2 = await inbox(v.agent, v.owner, '?pageSize=2&page=2')
    expect(page2.data.map((n) => n.kind)).toEqual(['booking.requested', 'venue.approved'])
    // The customer has none of these; the admin none at all.
    expect((await inbox(v.agent, c)).total).toBe(0)
    expect((await inbox(v.agent, v.admin)).total).toBe(0)
    expect((await v.agent.get('/api/notifications/unread-count').set(...auth(v.owner))).body).toEqual({
      unreadCount: 4,
    })
    expect((await v.agent.get('/api/notifications?status=nope').set(...auth(v.owner))).status).toBe(400)
    expect((await v.agent.get('/api/notifications')).status).toBe(401)
  })

  it('reading one marks it read (once); someone else’s is 404; read-all clears the rest', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    await book(v, c, 40)
    await book(v, c, 41)
    const [first] = (await inbox(v.agent, v.owner)).data
    const read = (who, id) =>
      v.agent
        .post(`/api/notifications/${id}/read`)
        .set(...auth(who))
        .send({})
    expect((await read(c, first.id)).status).toBe(404)
    const res = await read(v.owner, first.id)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      notification: { id: first.id, isRead: true, readAt: expect.any(String) },
      unreadCount: 2,
    })
    const again = await read(v.owner, first.id)
    expect(again.body.notification.readAt).toBe(res.body.notification.readAt)
    expect((await inbox(v.agent, v.owner, '?status=unread')).data.map((n) => n.id)).not.toContain(first.id)
    expect((await read(v.owner, 'not-a-uuid')).status).toBe(400)

    const all = await v.agent
      .post('/api/notifications/read-all')
      .set(...auth(v.owner))
      .send({})
    expect(all.body).toEqual({ updated: 2, unreadCount: 0 })
    expect((await inbox(v.agent, v.owner, '?status=unread')).total).toBe(0)
  })

  it('the database keeps links in-app and read_at in step with is_read', async () => {
    const v = await liveVenue()
    const insert = (link, isRead = false, readAt = null) =>
      pool.query(
        `INSERT INTO notifications (user_id, type, title, message, link, is_read, read_at) VALUES ($1, 'system', 'T', 'M', $2, $3, $4)`,
        [v.owner.user.id, link, isRead, readAt],
      )
    for (const bad of ['https://evil.example', '//evil.example', 'bookings', '/a b'])
      await expect(insert(bad)).rejects.toMatchObject({ code: '23514' })
    await expect(insert('/bookings', true, null)).rejects.toMatchObject({ code: '23514' })
    await insert('/bookings?tab=closed')
  })
})

describe('live: notification:new reaches only that user (step 3), the list keeps it for later (3.1)', () => {
  it('pushes to the owner’s own sockets after the commit; reads update the count in other tabs', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const ownerTab = await socketFor(v.owner)
    const otherTab = await socketFor(v.owner)
    const customerTab = await socketFor(c)
    const got = { owner: [], other: [], customer: [], counts: [] }
    ownerTab.on('notification:new', (e) => got.owner.push(e))
    otherTab.on('notification:new', (e) => got.other.push(e))
    otherTab.on('notifications:count', (e) => got.counts.push(e))
    customerTab.on('notification:new', (e) => got.customer.push(e))

    const { bookingId } = await book(v, c, 40)
    for (let i = 0; i < 100 && got.owner.length === 0; i += 1) await wait(20)
    expect(got.owner[0]).toMatchObject({
      notification: { kind: 'booking.requested', bookingId, isRead: false },
      unreadCount: 2, // + the approval notice from earlier
    })
    expect(got.other).toHaveLength(1)
    expect(got.customer).toEqual([])

    await v.agent
      .post('/api/notifications/read-all')
      .set(...auth(v.owner))
      .send({})
    for (let i = 0; i < 100 && got.counts.length === 0; i += 1) await wait(20)
    expect(got.counts.at(-1)).toEqual({ unreadCount: 0 })
  })

  it('an offline user finds it in their list when they come back', async () => {
    const v = await liveVenue()
    const c = await signedIn(v.agent, 'customer')
    const { bookingId } = await book(v, c, 40) // the owner has no socket open
    await confirm(v, bookingId)
    expect((await inbox(v.agent, c)).data[0]).toMatchObject({ kind: 'booking.confirmed', isRead: false })
  })
})
