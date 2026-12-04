import http from 'node:http'
import { io as connect } from 'socket.io-client'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bearer, testApp } from './helpers/app.js'
import { one, pool, resetDb } from './helpers/db.js'
import { signedIn } from './helpers/factories.js'
import { submitListing, useTempStorage } from './helpers/venues.js'
import request from 'supertest'
import { setImageDetector } from '../src/integrations/imageDetection.js'
import { settleVerifications } from '../src/modules/venues/imageVerification.js'
import { releaseHoldsOfCustomer, runBookingJobs } from '../src/modules/bookings/service.js'
import { attachRealtime, closeRealtime } from '../src/realtime/index.js'

// REQ-16 "update the calendar for all connected users in real time" (EUC-13 step 5, EUC-17 step 8, REQ-19), and
// REQ-18 "customer leaves without confirming". A real HTTP server with Socket.io, real socket.io-client connections.

const GRACE_MS = 150
let storage
let server
let url
const sockets = []

beforeAll(async () => {
  storage = useTempStorage()
  server = http.createServer(testApp())
  attachRealtime(server, {
    corsOrigin: 'http://localhost:5173',
    onCustomerGone: releaseHoldsOfCustomer,
    holdGraceMs: GRACE_MS,
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${server.address().port}`
})
afterAll(async () => {
  await closeRealtime() // closes the HTTP server too
  storage.cleanup()
})
beforeEach(async () => {
  await resetDb()
  setImageDetector(async () => ({ score: 0.05 }))
})
afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.disconnect()
  await settleVerifications()
  setImageDetector(null)
})

const auth = (s) => ['Authorization', bearer(s.accessToken)]
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function socketFor(session = null) {
  const socket = connect(url, {
    transports: ['websocket'],
    reconnection: false,
    auth: session ? { token: session.accessToken } : {},
  })
  sockets.push(socket)
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket))
    socket.once('connect_error', reject)
  })
}

const watch = (socket, venueId) => socket.timeout(2000).emitWithAck('venue:watch', venueId)

// Collects slot:updated / calendar:changed events.
function recorder(socket) {
  const events = []
  socket.on('slot:updated', (e) => events.push({ type: 'slot', ...e }))
  socket.on('calendar:changed', (e) => events.push({ type: 'calendar', ...e }))
  return {
    events,
    async next(predicate = () => true, timeoutMs = 2000) {
      const started = Date.now()
      while (Date.now() - started < timeoutMs) {
        const found = events.find(predicate)
        if (found) return found
        await wait(10)
      }
      throw new Error(`no matching event within ${timeoutMs} ms; got ${JSON.stringify(events)}`)
    },
  }
}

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
  return { agent, owner, admin, venueId: id }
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

describe('venue:watch', () => {
  it('anyone may watch a public venue; bad ids, unknown and non-public venues are refused', async () => {
    const v = await liveVenue()
    const visitor = await socketFor()
    expect(await watch(visitor, v.venueId)).toEqual({ ok: true })
    expect(await watch(visitor, 'not-a-uuid')).toEqual({ ok: false, reason: 'BAD_VENUE' })
    expect(await watch(visitor, '00000000-0000-4000-8000-000000000000')).toEqual({ ok: false, reason: 'NOT_FOUND' })

    // A pending venue: only its owner may watch it.
    const owner2 = await signedIn(v.agent, 'venue_owner')
    const { id: pendingId } = await submitListing(v.agent, owner2.accessToken)
    expect(await watch(visitor, pendingId)).toEqual({ ok: false, reason: 'NOT_FOUND' })
    expect(await watch(await socketFor(v.owner), pendingId)).toEqual({ ok: false, reason: 'NOT_FOUND' })
    expect(await watch(await socketFor(owner2), pendingId)).toEqual({ ok: true })
  })

  it('a bad or expired token connects as a visitor (public calendars still work)', async () => {
    const v = await liveVenue()
    const socket = await socketFor({ accessToken: 'eyJhbGciOiJIUzI1NiJ9.e30.bad' })
    expect(await watch(socket, v.venueId)).toEqual({ ok: true })
  })
})

describe('slot:updated (REQ-16)', () => {
  it('a hold, a booking, a cancellation, a block and an offline booking reach every watcher, without who', async () => {
    const v = await liveVenue()
    const customer = await signedIn(v.agent, 'customer')
    const watcher = await socketFor()
    await watch(watcher, v.venueId)
    const rec = recorder(watcher)

    // Hold (REQ-18) -> held, with its end time but never the customer.
    const slotId = await slotIn(v.venueId, 9)
    const started = Date.now()
    await v.agent
      .post(`/api/slots/${slotId}/hold`)
      .set(...auth(customer))
      .send({})
    const held = await rec.next((e) => e.slotId === slotId && e.status === 'held')
    expect(Date.now() - started).toBeLessThan(2000) // NFR-1
    expect(Object.keys(held).sort()).toEqual(
      ['type', 'venueId', 'slotId', 'hallId', 'date', 'startTime', 'endTime', 'status', 'heldUntil'].sort(),
    )
    expect(held).toMatchObject({ venueId: v.venueId, startTime: '19:00', heldUntil: expect.any(String) })
    expect(JSON.stringify(rec.events)).not.toContain(customer.user.id)

    // Book (REQ-19) -> booked.
    const booked = await v.agent
      .post('/api/bookings')
      .set(...auth(customer))
      .send({
        slotId,
        eventType: 'walima',
        guestCount: 150,
        menuPackageId: (
          await one(`SELECT menu_id FROM menu_packages WHERE venue_id = $1 AND name = 'Silver'`, [v.venueId])
        ).menu_id,
        addOns: [],
        eventName: 'Ali & Sara’s Walima',
        hostName: 'Ali Khan',
        hostPhone: '0300-1234567',
      })
    expect(booked.status).toBe(201)
    await rec.next((e) => e.slotId === slotId && e.status === 'booked')

    // Cancel (REQ-22) -> available.
    await v.agent
      .post(`/api/bookings/${booked.body.booking.bookingId}/cancel`)
      .set(...auth(customer))
      .send({ reason: 'Plans changed' })
    await rec.next((e) => e.slotId === slotId && e.status === 'available')

    // Block / unblock (EUC-13 step 5).
    const other = await slotIn(v.venueId, 10)
    await v.agent
      .post(`/api/owner/slots/${other}/block`)
      .set(...auth(v.owner))
      .send({})
    await rec.next((e) => e.slotId === other && e.status === 'blocked')
    await v.agent
      .post(`/api/owner/slots/${other}/unblock`)
      .set(...auth(v.owner))
      .send({})
    await rec.next((e) => e.slotId === other && e.status === 'available')

    // Offline booking (EUC-17 step 8) -> booked; the client's details never travel.
    await v.agent
      .post('/api/owner/bookings/offline')
      .set(...auth(v.owner))
      .send({
        slotId: other,
        clientName: 'Bilal Ahmed',
        clientPhone: '0321-7654321',
        eventType: 'barat',
        guestCount: 200,
      })
    await rec.next((e) => e.slotId === other && e.status === 'booked')
    expect(JSON.stringify(rec.events)).not.toMatch(/Bilal|7654321/)
  })

  it('a refused change sends nothing (events only after the COMMIT)', async () => {
    const v = await liveVenue()
    const customer = await signedIn(v.agent, 'customer')
    const slotId = await slotIn(v.venueId, 11)
    await v.agent
      .post(`/api/slots/${slotId}/hold`)
      .set(...auth(customer))
      .send({})
    const watcher = await socketFor()
    await watch(watcher, v.venueId)
    const rec = recorder(watcher)
    const res = await v.agent
      .post(`/api/owner/slots/${slotId}/block`)
      .set(...auth(v.owner))
      .send({})
    expect(res.status).toBe(409)
    await wait(200)
    expect(rec.events).toEqual([])
  })

  it('only watchers of that venue hear about it; unwatch stops the events', async () => {
    const v = await liveVenue()
    const elsewhere = await socketFor()
    const watcher = await socketFor()
    await watch(watcher, v.venueId)
    const restOfWorld = recorder(elsewhere)
    const rec = recorder(watcher)
    const slotId = await slotIn(v.venueId, 12)
    await v.agent
      .post(`/api/owner/slots/${slotId}/block`)
      .set(...auth(v.owner))
      .send({})
    await rec.next((e) => e.slotId === slotId)
    watcher.emit('venue:unwatch', v.venueId)
    await wait(50)
    await v.agent
      .post(`/api/owner/slots/${slotId}/unblock`)
      .set(...auth(v.owner))
      .send({})
    await wait(200)
    expect(rec.events).toHaveLength(1)
    expect(restOfWorld.events).toEqual([])
  })

  it('the release job’s expired holds reach watchers as available', async () => {
    const v = await liveVenue()
    const customer = await signedIn(v.agent, 'customer')
    const slotId = await slotIn(v.venueId, 13)
    await v.agent
      .post(`/api/slots/${slotId}/hold`)
      .set(...auth(customer))
      .send({})
    const watcher = await socketFor()
    await watch(watcher, v.venueId)
    const rec = recorder(watcher)
    await pool.query(`UPDATE time_slots SET held_until = now() - interval '1 second' WHERE slot_id = $1`, [slotId])
    await runBookingJobs()
    expect(await rec.next((e) => e.slotId === slotId)).toMatchObject({ status: 'available', heldUntil: null })
  })
})

describe('REQ-18: a customer who leaves gives their holds back', () => {
  it('released once their last connection has been gone for the grace period, not before', async () => {
    const v = await liveVenue()
    const customer = await signedIn(v.agent, 'customer')
    const slotId = await slotIn(v.venueId, 14)
    const tab1 = await socketFor(customer)
    const tab2 = await socketFor(customer)
    await v.agent
      .post(`/api/slots/${slotId}/hold`)
      .set(...auth(customer))
      .send({})
    const watcher = await socketFor()
    await watch(watcher, v.venueId)
    const rec = recorder(watcher)

    // One tab closes: the other still counts, the hold stays.
    tab1.disconnect()
    await wait(GRACE_MS * 3)
    expect((await one('SELECT status FROM time_slots WHERE slot_id = $1', [slotId])).status).toBe('held')

    // The last tab closes: released after the grace period, and watchers are told.
    tab2.disconnect()
    expect(await rec.next((e) => e.slotId === slotId && e.status === 'available', GRACE_MS * 10)).toBeTruthy()
    expect(await one('SELECT status, held_by FROM time_slots WHERE slot_id = $1', [slotId])).toEqual({
      status: 'available',
      held_by: null,
    })
  })

  it('a reload within the grace period keeps the hold', async () => {
    const v = await liveVenue()
    const customer = await signedIn(v.agent, 'customer')
    const slotId = await slotIn(v.venueId, 15)
    const first = await socketFor(customer)
    await v.agent
      .post(`/api/slots/${slotId}/hold`)
      .set(...auth(customer))
      .send({})
    first.disconnect()
    await socketFor(customer) // the page came back
    await wait(GRACE_MS * 3)
    expect((await one('SELECT status FROM time_slots WHERE slot_id = $1', [slotId])).status).toBe('held')
  })
})
