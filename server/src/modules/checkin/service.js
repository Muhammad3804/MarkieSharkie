import jwt from 'jsonwebtoken'
import { env } from '../../config/env.js'
import { JWT_ISSUER } from '../../config/constants.js'
import { pool } from '../../db/pool.js'
import { afterCommit, withTransaction } from '../../db/withTransaction.js'
import { AppError, notFoundError } from '../../lib/AppError.js'
import { seal, unseal } from '../../lib/sealed.js'
import { emitToUser } from '../../realtime/index.js'
import * as invitationsRepo from '../invitations/repository.js'
import { accessCodeHash, newAccessCode, normalizeAccessCode, normalizeTicket, ticketHash } from './codes.js'
import * as repo from './repository.js'

// EUC-28 Check In Guest by QR Code (REQ-40, REQ-41, SYS-03; srs-alignment #9, #13, #49).
//
// The customer (host) turns QR check-in on (invitations service), adds attendants and shares each one's check-in
// link (it carries their access code; the code also works typed in). Attendants have no account (SRS Table 7): the
// code gives a short check-in session for that one event only (REQ-3). They scan guests' QR tickets:
//   3 / SYS-03   the code must be a MarkieSharkie ticket of THIS event, for a guest still invited   else INVALID
//   4            not used before (the QR row is locked; the DB allows one valid check-in per code)   else DUPLICATE
//   5-6          record the time, mark it used, VALID + the new attendance count (pushed to the host live)
// Every attempt is written to check_ins, invalid and duplicate too. Scanning works on the event day (Pakistan time)
// until 06:00 the next morning. Resetting or removing an attendant ends their session at once.

const CHECKIN_AUDIENCE = 'markiesharkie-checkin' // never accepted as a user access token (other audience)
const ACCESS_PURPOSE = 'attendant-code'
const MAX_ATTENDANTS = 10
const SESSION_HOURS = 12

const iso = (value) => (value instanceof Date ? value.toISOString() : (value ?? null))
const notFound = () => notFoundError('We couldn’t find that invitation.')
const badCode = () =>
  new AppError(
    401,
    'INVALID_ACCESS_CODE',
    'That access code isn’t valid. Check it with the host, or ask for a new link.',
  )
const sessionEnded = () =>
  new AppError(
    401,
    'SESSION_ENDED',
    'This check-in session has ended. Open your check-in link again, or ask the host for a new one.',
  )
const checkinLink = (code) => `${env.clientOrigin}/checkin#code=${code}`

function toEvent(e) {
  return {
    title: e.title,
    venueName: e.venue_name,
    hallName: e.hall_name,
    date: e.event_date,
    startTime: e.start_time,
    endTime: e.end_time,
    qrEnabled: e.qr_enabled,
    window: { state: e.window_state, opensAt: iso(e.opens_at), closesAt: iso(e.closes_at) },
  }
}

function toAttendance(a) {
  return {
    invited: a.invited,
    checkedIn: a.checked_in,
    peopleIn: a.people_in,
    attending: a.attending,
    peopleExpected: a.people_expected,
  }
}

function toScan(s) {
  return {
    id: s.check_in_id,
    result: s.result,
    at: iso(s.scanned_at),
    guestName: s.guest_name ?? null,
    attendantName: s.attendant_name,
  }
}

// An attendant as the host sees them: the link and code stay copyable (kept sealed, like guest links).
function toAttendant(a) {
  const code = unseal(ACCESS_PURPOSE, a.access_code_enc)
  return {
    id: a.attendant_id,
    name: a.name,
    code,
    link: code ? checkinLink(code) : null,
    scans: a.scans ?? 0,
    lastScanAt: iso(a.last_scan_at ?? null),
    createdAt: iso(a.created_at),
  }
}

// ---------------------------------------------------------------- host (the booking's customer)

async function ownedEvent(db, user, invitationId, { lock = false } = {}) {
  const inv = await invitationsRepo.findInvitation(db, invitationId, { lock })
  if (!inv || inv.customer_id !== user.id) throw notFound()
  const event = await repo.eventByBooking(db, inv.booking_id)
  return { inv, event }
}

function assertCanManage(event) {
  if (event.status !== 'confirmed')
    throw new AppError(409, 'NOT_CONFIRMED', 'Check-in is only for a confirmed booking.')
  if (event.window_state === 'closed') throw new AppError(409, 'CHECKIN_CLOSED', 'Check-in for this event has closed.')
}

// REQ-41 "give the Customer the attendance count", the attendants and their links, and the latest scans.
export async function getCheckIn(user, invitationId) {
  const { inv, event } = await ownedEvent(pool, user, invitationId)
  const [count, people, scans] = await Promise.all([
    repo.attendance(pool, inv.invitation_id),
    repo.attendants(pool, inv.booking_id),
    repo.recentScans(pool, { bookingId: inv.booking_id, limit: 20 }),
  ])
  return {
    event: toEvent(event),
    attendance: toAttendance(count),
    attendants: people.map(toAttendant),
    recent: scans.map(toScan),
  }
}

export async function addAttendant(user, invitationId, { name }) {
  return withTransaction(async (client) => {
    const { inv, event } = await ownedEvent(client, user, invitationId, { lock: true })
    assertCanManage(event)
    if ((await repo.countActiveAttendants(client, inv.booking_id)) >= MAX_ATTENDANTS)
      throw new AppError(409, 'TOO_MANY_ATTENDANTS', `An event can have up to ${MAX_ATTENDANTS} attendants.`)
    const code = newAccessCode()
    const row = await repo.insertAttendant(client, {
      bookingId: inv.booking_id,
      name,
      codeHash: accessCodeHash(code),
      sealed: seal(ACCESS_PURPOSE, code),
    })
    return { attendant: toAttendant(row) }
  })
}

// A new code and link; the old link stops working and the attendant's open session ends.
export async function resetAttendant(user, invitationId, attendantId) {
  return withTransaction(async (client) => {
    const { inv, event } = await ownedEvent(client, user, invitationId, { lock: true })
    assertCanManage(event)
    const code = newAccessCode()
    const row = await repo.resetAttendant(client, {
      attendantId,
      bookingId: inv.booking_id,
      codeHash: accessCodeHash(code),
      sealed: seal(ACCESS_PURPOSE, code),
    })
    if (!row) throw notFoundError('We couldn’t find that attendant.')
    return { attendant: toAttendant(row) }
  })
}

export async function removeAttendant(user, invitationId, attendantId) {
  await withTransaction(async (client) => {
    const { inv } = await ownedEvent(client, user, invitationId, { lock: true })
    const done = await repo.deactivateAttendant(client, { attendantId, bookingId: inv.booking_id })
    if (!done) throw notFoundError('We couldn’t find that attendant.')
  })
}

// ---------------------------------------------------------------- attendant session (REQ-3: their event only)

// The session token is tied to the code it was opened with (cv), so resetting the code ends it.
const codeVersion = (hash) => hash.slice(0, 12)

function signSession(attendant, event) {
  const closes = Math.floor(new Date(event.closes_at).getTime() / 1000)
  const exp = Math.min(closes, Math.floor(Date.now() / 1000) + SESSION_HOURS * 3600)
  const token = jwt.sign(
    { bid: attendant.booking_id, cv: codeVersion(attendant.access_code_hash) },
    env.auth.jwtSecret,
    {
      algorithm: 'HS256',
      subject: attendant.attendant_id,
      issuer: JWT_ISSUER,
      audience: CHECKIN_AUDIENCE,
      expiresIn: Math.max(60, exp - Math.floor(Date.now() / 1000)),
    },
  )
  return { token, expiresAt: new Date(Math.max(Date.now() + 60_000, exp * 1000)).toISOString() }
}

async function liveEvent(db, attendant) {
  const event = await repo.eventByBooking(db, attendant.booking_id)
  if (!event || !['confirmed', 'completed'].includes(event.status))
    throw new AppError(409, 'EVENT_CANCELLED', 'This event isn’t taking check-ins: the booking was cancelled.')
  return event
}

async function sessionView(db, attendant, event) {
  const [count, scans] = await Promise.all([
    repo.attendance(db, event.invitation_id),
    repo.recentScans(db, { bookingId: event.booking_id, attendantId: attendant.attendant_id, limit: 10 }),
  ])
  return {
    attendant: { name: attendant.name },
    event: toEvent(event),
    attendance: toAttendance(count),
    recent: scans.map(toScan),
  }
}

// EUC-28 step 1: "Attendant opens Check-In for the event" with their code (typed, or from their link).
export async function startSession({ code }) {
  const normalized = normalizeAccessCode(code)
  if (!normalized) throw badCode()
  const attendant = await repo.attendantByCode(pool, accessCodeHash(normalized))
  if (!attendant) throw badCode()
  const event = await liveEvent(pool, attendant)
  if (event.window_state === 'closed') throw new AppError(409, 'CHECKIN_CLOSED', 'Check-in for this event has closed.')
  return { ...signSession(attendant, event), ...(await sessionView(pool, attendant, event)) }
}

// Middleware: Authorization: Bearer <check-in session>. Loads the attendant on every request, so a removed or
// reset attendant is out at once. Sets req.attendant.
export async function authenticateAttendant(req, _res, next) {
  try {
    const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*)$/.exec(req.get('authorization') ?? '')
    if (!match) throw sessionEnded()
    let claims
    try {
      claims = jwt.verify(match[1], env.auth.jwtSecret, {
        algorithms: ['HS256'],
        issuer: JWT_ISSUER,
        audience: CHECKIN_AUDIENCE,
      })
    } catch {
      throw sessionEnded()
    }
    const attendant = await repo.attendantById(pool, claims.sub)
    if (!attendant || attendant.booking_id !== claims.bid || codeVersion(attendant.access_code_hash) !== claims.cv)
      throw sessionEnded()
    req.attendant = attendant
    next()
  } catch (err) {
    next(err)
  }
}

export async function sessionStatus(attendant) {
  const event = await liveEvent(pool, attendant)
  return sessionView(pool, attendant, event)
}

// ---------------------------------------------------------------- the scan (EUC-28 steps 2-6, SYS-03)

const MESSAGES = {
  not_a_ticket: 'This isn’t a MarkieSharkie ticket.',
  unknown: 'This code doesn’t match any guest. Don’t let them in on this code.',
  other_event: 'This ticket is for a different event.',
  revoked: 'The host cancelled this guest’s invitation.',
}

export async function scan(attendant, { code }) {
  const result = await withTransaction(async (client) => {
    const event = await liveEvent(client, attendant)
    if (event.window_state === 'not_open')
      throw new AppError(
        409,
        'CHECKIN_NOT_OPEN',
        `Check-in opens on the event day (${event.event_date}). Scans aren’t recorded before then.`,
      )
    if (event.window_state === 'closed')
      throw new AppError(409, 'CHECKIN_CLOSED', 'Check-in for this event has closed.')
    if (!event.qr_enabled) throw new AppError(409, 'QR_DISABLED', 'The host has turned QR check-in off for this event.')

    const record = async (verdict, qrId) =>
      repo.insertCheckIn(client, {
        bookingId: event.booking_id,
        qrId,
        attendantId: attendant.attendant_id,
        result: verdict,
      })

    const ticket = normalizeTicket(code)
    const qr = ticket ? await repo.lockQr(client, ticketHash(ticket)) : null
    // Step 3.1 / SYS-03: not ours, not this event's, or the guest no longer invited -> invalid, no entry.
    let reason = null
    if (!ticket) reason = 'not_a_ticket'
    else if (!qr) reason = 'unknown'
    else if (qr.booking_id !== event.booking_id) reason = 'other_event'
    else if (qr.revoked_at) reason = 'revoked'
    if (reason) {
      const row = await record('invalid', reason === 'revoked' ? qr.qr_id : null)
      return { event, out: { result: 'invalid', reason, message: MESSAGES[reason], scannedAt: iso(row.scanned_at) } }
    }

    const guest = {
      name: qr.guest_name,
      reply: qr.response ?? null,
      partySize: qr.response === 'yes' ? qr.party_size : null,
    }
    // Step 4.1: already used -> a duplicate warning with when (and by whom) they came in.
    if (qr.is_used) {
      const first = await repo.firstValid(client, qr.qr_id)
      const row = await record('duplicate', qr.qr_id)
      return {
        event,
        out: {
          result: 'duplicate',
          message: `${guest.name} has already checked in.`,
          guest,
          firstCheckedInAt: iso(first?.scanned_at),
          firstCheckedInBy: first?.attendant_name ?? null,
          scannedAt: iso(row.scanned_at),
        },
      }
    }
    // Steps 5-6.
    await repo.markUsed(client, qr.qr_id)
    const row = await record('valid', qr.qr_id)
    return {
      event,
      changed: true,
      out: { result: 'valid', message: `Welcome, ${guest.name}.`, guest, scannedAt: iso(row.scanned_at) },
    }
  })
  const attendance = toAttendance(await repo.attendance(pool, result.event.invitation_id))
  // The host's guests page updates live (REQ-41 attendance count for the Customer).
  if (result.changed)
    await afterCommit(pool, () =>
      emitToUser(result.event.customer_id, 'checkin:updated', {
        invitationId: result.event.invitation_id,
        attendance,
      }),
    )
  return { ...result.out, attendance }
}
