import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bearer } from './helpers/app.js'
import { count, one, pool, resetDb } from './helpers/db.js'
import { signedIn } from './helpers/factories.js'
import { bookingFor, liveVenue } from './helpers/bookings.js'
import { useTempStorage } from './helpers/venues.js'
import { setImageDetector } from '../src/integrations/imageDetection.js'
import { setInvitationSender, testOutbox } from '../src/integrations/mailer.js'
import { settleVerifications } from '../src/modules/venues/imageVerification.js'
import { ticketFor } from '../src/modules/checkin/codes.js'

// EUC-28 Check In Guest by QR Code (REQ-40, REQ-41, SYS-03; srs-alignment #49), and copyable invite links.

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
  setInvitationSender(null)
})

const auth = (s) => ['Authorization', bearer(s.accessToken)]
const tokenOf = (link) => link.split('/i/')[1]
const codeOf = (link) => link.split('#code=')[1]

// A confirmed booking `days` from today with an invitation and three guests.
async function event({ days = 0, qr = true, v: venue = null } = {}) {
  const v = venue ?? (await liveVenue())
  const host = await signedIn(v.agent, 'customer')
  const { bookingId, slotId } = await bookingFor(v, host, { days })
  const saved = await v.agent
    .put(`/api/bookings/${bookingId}/invitation`)
    .set(...auth(host))
    .send({
      template: 'classic',
      title: 'Sara & Ali’s Walima',
      eventType: 'walima',
      hostNames: 'The Khans',
      message: '',
      rsvpBy: '',
    })
  expect(saved.status).toBe(201)
  const invitationId = saved.body.invitation.invitationId
  await v.agent
    .post(`/api/invitations/${invitationId}/guests`)
    .set(...auth(host))
    .send({
      guests: [
        { name: 'Ayesha Malik', email: 'ayesha@example.com' },
        { name: 'Bilal Raza', phone: '0321-5556667' },
        { name: 'Hina Shah', phone: '0333-1234567' },
      ],
    })
  if (qr)
    expect(
      (
        await v.agent
          .put(`/api/invitations/${invitationId}/qr`)
          .set(...auth(host))
          .send({ enabled: true })
      ).status,
    ).toBe(200)
  const guests = (await v.agent.get(`/api/invitations/${invitationId}/guests`).set(...auth(host))).body.guests
  const byName = Object.fromEntries(guests.map((g) => [g.name.split(' ')[0], g]))
  return { v, host, bookingId, slotId, invitationId, guests: byName }
}

// The guest's ticket, as their invitation page shows it.
const ticketOf = async (e, guest) => (await e.v.agent.get(`/api/i/${tokenOf(guest.link)}`)).body.ticket?.code
const addAttendant = async (e, name = 'Usman (door)') =>
  (
    await e.v.agent
      .post(`/api/invitations/${e.invitationId}/attendants`)
      .set(...auth(e.host))
      .send({ name })
  ).body.attendant
const session = (e, code) => e.v.agent.post('/api/checkin/session').send({ code })
const scan = (e, token, code) =>
  e.v.agent.post('/api/checkin/scan').set('Authorization', `Bearer ${token}`).send({ code })
const overview = (e) => e.v.agent.get(`/api/invitations/${e.invitationId}/checkin`).set(...auth(e.host))

describe('copyable invite links', () => {
  it('every guest’s link can be copied at any time; new link replaces it; revoke hides it; nothing stored in clear', async () => {
    const e = await event({ days: 20, qr: false })
    const { Ayesha, Bilal } = e.guests
    expect(Ayesha.link).toMatch(/\/i\/[A-Za-z0-9_-]{32}$/)
    expect(Bilal.link).not.toBe(Ayesha.link)
    expect((await e.v.agent.get(`/api/i/${tokenOf(Ayesha.link)}`)).body.guest.name).toBe('Ayesha Malik')
    // Only a hash and an encrypted copy are stored.
    const row = await one(`SELECT invite_token, invite_link_enc FROM guests WHERE guest_id = $1`, [Ayesha.guestId])
    expect(row.invite_token).toMatch(/^[0-9a-f]{64}$/)
    expect(row.invite_link_enc).toMatch(/^v1\./)
    expect(row.invite_link_enc).not.toContain(tokenOf(Ayesha.link))

    // "New link": the list shows the new one, the old stops working.
    const fresh = await e.v.agent
      .post(`/api/invitations/${e.invitationId}/guests/${Ayesha.guestId}/link`)
      .set(...auth(e.host))
      .send({})
    const listed = (await e.v.agent.get(`/api/invitations/${e.invitationId}/guests`).set(...auth(e.host))).body.guests
    const again = listed.find((g) => g.guestId === Ayesha.guestId)
    expect(again.link).toBe(fresh.body.results[0].link)
    expect((await e.v.agent.get(`/api/i/${tokenOf(Ayesha.link)}`)).status).toBe(404)
    await e.v.agent
      .post(`/api/invitations/${e.invitationId}/guests/${Bilal.guestId}/revoke`)
      .set(...auth(e.host))
      .send({})
    const after = (await e.v.agent.get(`/api/invitations/${e.invitationId}/guests`).set(...auth(e.host))).body.guests
    expect(after.find((g) => g.guestId === Bilal.guestId).link).toBeNull()
  })
})

describe('REQ-40: QR check-in is the host’s choice', () => {
  it('on: each guest gets a unique ticket on their page; off: no ticket shown', async () => {
    const e = await event({ days: 20, qr: false })
    expect((await e.v.agent.get(`/api/i/${tokenOf(e.guests.Ayesha.link)}`)).body.ticket).toBeNull()
    const on = await e.v.agent
      .put(`/api/invitations/${e.invitationId}/qr`)
      .set(...auth(e.host))
      .send({ enabled: true })
    expect(on.body).toEqual({ qrEnabled: true })
    expect(await one(`SELECT qr_check_in_enabled FROM bookings WHERE booking_id = $1`, [e.bookingId])).toEqual({
      qr_check_in_enabled: true,
    })
    const tickets = await Promise.all(Object.values(e.guests).map((g) => ticketOf(e, g)))
    expect(tickets.every((t) => /^MS-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(t))).toBe(true)
    expect(new Set(tickets).size).toBe(3)
    // The ticket itself is never stored, only its hash.
    const stored = (await pool.query('SELECT code FROM qr_codes')).rows.map((r) => r.code)
    expect(stored.every((c) => /^[0-9a-f]{64}$/.test(c) && !tickets.includes(c))).toBe(true)
    // A guest added later gets one too.
    await e.v.agent
      .post(`/api/invitations/${e.invitationId}/guests`)
      .set(...auth(e.host))
      .send({ guests: [{ name: 'Zara Late', phone: '0345-1112223' }] })
    expect(await count('SELECT count(*) FROM qr_codes')).toBe(4)
    // Off: tickets kept, not shown.
    await e.v.agent
      .put(`/api/invitations/${e.invitationId}/qr`)
      .set(...auth(e.host))
      .send({ enabled: false })
    expect((await e.v.agent.get(`/api/i/${tokenOf(e.guests.Ayesha.link)}`)).body.ticket).toBeNull()
    expect(
      (await e.v.agent.get(`/api/bookings/${e.bookingId}/invitation`).set(...auth(e.host))).body.invitation.qrEnabled,
    ).toBe(false)
  })
})

describe('attendants: copyable check-in link, their event only (REQ-3)', () => {
  it('add -> link + code (copyable later); the code opens a session typed any way; reset and remove end it', async () => {
    const e = await event({ days: 20 })
    const a = await addAttendant(e)
    expect(a.code).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/)
    expect(a.link).toBe(`http://localhost:5173/checkin#code=${a.code}`)
    expect((await overview(e)).body.attendants[0]).toMatchObject({
      id: a.id,
      name: 'Usman (door)',
      code: a.code,
      link: a.link,
    })
    expect((await one(`SELECT access_code_hash FROM attendants`)).access_code_hash).not.toContain(a.code)

    // Typed in lower case, with a space instead of the dash: still fine.
    const s = await session(e, a.code.toLowerCase().replace('-', ' '))
    expect(s.status).toBe(201)
    expect(s.body).toMatchObject({
      attendant: { name: 'Usman (door)' },
      event: { title: 'Sara & Ali’s Walima', qrEnabled: true, window: { state: 'not_open' } },
      attendance: { invited: 3, checkedIn: 0 },
    })
    expect(s.body.token).toMatch(/^ey/)
    const status = await e.v.agent.get('/api/checkin/status').set('Authorization', `Bearer ${s.body.token}`)
    expect(status.status).toBe(200)

    // The session is not a user login, and a user token is not a session.
    expect((await e.v.agent.get('/api/me').set('Authorization', `Bearer ${s.body.token}`)).status).toBe(401)
    expect((await scan({ v: e.v }, e.host.accessToken, 'x')).status).toBe(401)

    expect((await session(e, 'ABCDE-FGHJK')).body.error.code).toBe('INVALID_ACCESS_CODE')
    expect((await session(e, 'not a code')).status).toBe(401)

    // Reset: old code and old session stop; the new link works.
    const reset = (
      await e.v.agent
        .post(`/api/invitations/${e.invitationId}/attendants/${a.id}/reset`)
        .set(...auth(e.host))
        .send({})
    ).body.attendant
    expect(reset.code).not.toBe(a.code)
    expect((await session(e, a.code)).status).toBe(401)
    expect(
      (await e.v.agent.get('/api/checkin/status').set('Authorization', `Bearer ${s.body.token}`)).body.error.code,
    ).toBe('SESSION_ENDED')
    const s2 = await session(e, codeOf(reset.link))
    expect(s2.status).toBe(201)
    // Remove: out at once, link gone from the list.
    expect(
      (await e.v.agent.delete(`/api/invitations/${e.invitationId}/attendants/${a.id}`).set(...auth(e.host))).status,
    ).toBe(204)
    expect((await e.v.agent.get('/api/checkin/status').set('Authorization', `Bearer ${s2.body.token}`)).status).toBe(
      401,
    )
    expect((await overview(e)).body.attendants).toEqual([])
  })

  it('only the booking’s customer manages them; at most 10', async () => {
    const e = await event({ days: 20 })
    const stranger = await signedIn(e.v.agent, 'customer')
    expect((await e.v.agent.get(`/api/invitations/${e.invitationId}/checkin`).set(...auth(stranger))).status).toBe(404)
    expect(
      (
        await e.v.agent
          .post(`/api/invitations/${e.invitationId}/attendants`)
          .set(...auth(e.v.owner))
          .send({ name: 'X' })
      ).status,
    ).toBe(403)
    expect(
      (
        await e.v.agent
          .put(`/api/invitations/${e.invitationId}/qr`)
          .set(...auth(stranger))
          .send({ enabled: false })
      ).status,
    ).toBe(404)
    expect(
      (
        await e.v.agent
          .post(`/api/invitations/${e.invitationId}/attendants`)
          .set(...auth(e.host))
          .send({ name: '' })
      ).status,
    ).toBe(400)
    for (let i = 0; i < 10; i++) await addAttendant(e, `Helper ${i + 1}`)
    const eleventh = await e.v.agent
      .post(`/api/invitations/${e.invitationId}/attendants`)
      .set(...auth(e.host))
      .send({ name: 'One more' })
    expect(eleventh.body.error.code).toBe('TOO_MANY_ATTENDANTS')
  })
})

describe('EUC-28 on the event day', () => {
  it('valid, then duplicate, then invalid ones; every attempt recorded; the host sees the count', async () => {
    const e = await event({ days: 0 })
    const token = (await session(e, (await addAttendant(e)).code)).body.token
    const ayesha = await ticketOf(e, e.guests.Ayesha)

    // Steps 2-6: valid.
    const ok = await scan(e, token, ayesha)
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({
      result: 'valid',
      message: 'Welcome, Ayesha Malik.',
      guest: { name: 'Ayesha Malik' },
      attendance: { invited: 3, checkedIn: 1, peopleIn: 1 },
    })
    // Step 4.1: the same ticket again (typed without dashes, lower case) -> duplicate with the first arrival time.
    const dup = await scan(e, token, ayesha.toLowerCase().replace(/-/g, ''))
    expect(dup.body).toMatchObject({
      result: 'duplicate',
      message: 'Ayesha Malik has already checked in.',
      firstCheckedInBy: 'Usman (door)',
    })
    expect(dup.body.firstCheckedInAt).toBe(ok.body.scannedAt)
    expect(dup.body.attendance.checkedIn).toBe(1)

    // Step 3.1: invalid ones.
    expect((await scan(e, token, 'https://example.com/promo')).body).toMatchObject({
      result: 'invalid',
      reason: 'not_a_ticket',
    })
    expect((await scan(e, token, 'MS-0000-0000-0000')).body).toMatchObject({ result: 'invalid', reason: 'unknown' })
    const other = await event({ days: 1, v: e.v })
    expect((await scan(e, token, await ticketOf(other, other.guests.Bilal))).body).toMatchObject({
      result: 'invalid',
      reason: 'other_event',
    })
    const hina = await ticketOf(e, e.guests.Hina)
    await e.v.agent
      .post(`/api/invitations/${e.invitationId}/guests/${e.guests.Hina.guestId}/revoke`)
      .set(...auth(e.host))
      .send({})
    expect((await scan(e, token, hina)).body).toMatchObject({ result: 'invalid', reason: 'revoked' })

    const results = (
      await pool.query(`SELECT result FROM check_ins WHERE booking_id = $1 ORDER BY scanned_at`, [e.bookingId])
    ).rows.map((r) => r.result)
    expect(results).toEqual(['valid', 'duplicate', 'invalid', 'invalid', 'invalid', 'invalid'])

    // REQ-41: the host's count, recent scans, and the arrival time on the guest list.
    const o = (await overview(e)).body
    expect(o.attendance).toMatchObject({ invited: 2, checkedIn: 1 }) // Hina's invitation was revoked
    expect(o.recent[0]).toMatchObject({ result: 'invalid', attendantName: 'Usman (door)' })
    expect(o.attendants[0].scans).toBe(6)
    const list = (
      await e.v.agent.get(`/api/invitations/${e.invitationId}/guests?status=checked_in`).set(...auth(e.host))
    ).body
    expect(list.guests.map((g) => g.name)).toEqual(['Ayesha Malik'])
    expect(list.guests[0].checkedInAt).toBe(ok.body.scannedAt)
    expect(list.totals.checked_in).toBe(1)
    expect((await e.v.agent.get(`/api/i/${tokenOf(e.guests.Ayesha.link)}`)).body.ticket.checkedIn).toBe(true)
  })

  it('two attendants scan the same ticket at the same moment: one valid, one duplicate', async () => {
    const e = await event({ days: 0 })
    const t1 = (await session(e, (await addAttendant(e, 'Gate 1')).code)).body.token
    const t2 = (await session(e, (await addAttendant(e, 'Gate 2')).code)).body.token
    const ticket = await ticketOf(e, e.guests.Bilal)
    const both = await Promise.all([scan(e, t1, ticket), scan(e, t2, ticket)])
    expect(both.map((r) => r.body.result).sort()).toEqual(['duplicate', 'valid'])
    expect(await count(`SELECT count(*) FROM check_ins WHERE result = 'valid'`)).toBe(1)
  })

  it('a party that replied with 4 people counts as 4 people in', async () => {
    const e = await event({ days: 0 })
    await e.v.agent
      .put(`/api/i/${tokenOf(e.guests.Ayesha.link)}/rsvp`)
      .send({ response: 'yes', partySize: 4, note: '' })
    const token = (await session(e, (await addAttendant(e)).code)).body.token
    const res = await scan(e, token, await ticketOf(e, e.guests.Ayesha))
    expect(res.body.guest).toMatchObject({ reply: 'yes', partySize: 4 })
    expect(res.body.attendance).toMatchObject({ checkedIn: 1, peopleIn: 4, peopleExpected: 4 })
  })
})

describe('when check-in is refused', () => {
  it('before the event day: the session opens, scans are refused and not recorded', async () => {
    const e = await event({ days: 5 })
    const token = (await session(e, (await addAttendant(e)).code)).body.token
    const res = await scan(e, token, await ticketOf(e, e.guests.Ayesha))
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('CHECKIN_NOT_OPEN')
    expect(await count('SELECT count(*) FROM check_ins')).toBe(0)
  })

  it('after the event: no session; QR off: no scans; a cancelled booking: no scans', async () => {
    const e = await event({ days: 0 })
    const a = await addAttendant(e)
    const token = (await session(e, a.code)).body.token
    await e.v.agent
      .put(`/api/invitations/${e.invitationId}/qr`)
      .set(...auth(e.host))
      .send({ enabled: false })
    expect(
      (await scan(e, token, (await ticketOf(e, e.guests.Ayesha)) ?? ticketFor('00000000-0000-4000-8000-000000000000')))
        .body.error.code,
    ).toBe('QR_DISABLED')
    await e.v.agent
      .put(`/api/invitations/${e.invitationId}/qr`)
      .set(...auth(e.host))
      .send({ enabled: true })
    await pool.query(
      `UPDATE bookings SET status = 'cancelled', closed_as = 'cancelled', cancellation_reason = 'test' WHERE booking_id = $1`,
      [e.bookingId],
    )
    expect((await scan(e, token, 'MS-0000-0000-0000')).body.error.code).toBe('EVENT_CANCELLED')
    await pool.query(
      `UPDATE bookings SET status = 'confirmed', closed_as = NULL, cancellation_reason = NULL WHERE booking_id = $1`,
      [e.bookingId],
    )
    await pool.query(`UPDATE time_slots SET date = current_date - 2 WHERE slot_id = $1`, [e.slotId])
    const late = await session(e, a.code)
    expect(late.status).toBe(409)
    expect(late.body.error.code).toBe('CHECKIN_CLOSED')
  })
})
