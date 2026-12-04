import { Server } from 'socket.io'
import { pool } from '../db/pool.js'
import { logger } from '../lib/logger.js'
import { verifyAccessToken } from '../modules/auth/tokens.js'
import { findAuthState } from '../modules/users/repository.js'

// Live availability (REQ-16, EUC-13 step 5, EUC-17 step 8, docs/architecture.md "Real-time", NFR-1 < 2 s).
//
//   client -> server   venue:watch   (venueId, ack)  join room venue:<id>. Anyone for a public venue (approved, active,
//                                                    owner active); the owner for their own venue in any state.
//                      venue:unwatch (venueId)
//   server -> client   slot:updated     { venueId, slotId, hallId, date, startTime, endTime, status, heldUntil }
//                      calendar:changed { venueId }  slots were added or removed (owner edit, approval): re-read.
//                      notification:new { notification, unreadCount }   to user:<id> only (REQ-45)
//                      notifications:count { unreadCount }              to user:<id> after reads in another tab
//
// Events carry slot facts only: never who holds or booked a slot (NFR-8). They are emitted after the COMMIT
// (withTransaction afterCommit). Signed-in sockets also join user:<id>; when a customer's last socket has been gone
// for `holdGraceMs` their holds are released (REQ-18 "leaves without confirming"; the grace survives a page reload).
// Without attachRealtime (tests, scripts) every emit is a no-op.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_WATCHED_VENUES = 10

let io = null

const iso = (value) => (value instanceof Date ? value.toISOString() : (value ?? null))

// A time_slots row (any of the slot SELECT / RETURNING shapes in the repositories) -> the public event payload.
export function slotEvent(row) {
  return {
    venueId: row.venue_id,
    slotId: row.slot_id,
    hallId: row.hall_id,
    date: row.date,
    startTime: row.start_time,
    endTime: row.end_time,
    status: row.status,
    heldUntil: row.status === 'held' ? iso(row.held_until) : null,
  }
}

export function emitSlotChanges(rows) {
  if (!io) return
  for (const row of rows) {
    const event = slotEvent(row)
    io.to(`venue:${event.venueId}`).emit('slot:updated', event)
  }
}

// To one user's own sockets only (room user:<id>, joined with a valid token): their notifications (REQ-45).
export function emitToUser(userId, event, payload) {
  if (io) io.to(`user:${userId}`).emit(event, payload)
}

export function emitCalendarChanged(venueId) {
  if (io) io.to(`venue:${venueId}`).emit('calendar:changed', { venueId })
}

async function userFromHandshake(socket) {
  const token = socket.handshake.auth?.token
  if (typeof token !== 'string' || !token) return null
  try {
    const claims = verifyAccessToken(token)
    const user = await findAuthState(pool, claims.sub)
    if (!user || user.deletedAt || !user.isActive) return null
    return { id: user.id, role: user.role }
  } catch {
    return null // an expired or bad token connects as a visitor; public calendars still work
  }
}

async function canWatch(venueId, user) {
  const { rows } = await pool.query(
    `SELECT (v.approval_status = 'approved' AND v.is_active AND u.is_active AND u.deleted_at IS NULL) AS public,
            v.owner_id
       FROM venues v JOIN users u ON u.user_id = v.owner_id
      WHERE v.venue_id = $1`,
    [venueId],
  )
  const venue = rows[0]
  return Boolean(venue && (venue.public || (user && venue.owner_id === user.id)))
}

// onCustomerGone(customerId): releases that customer's holds (bookings service). holdGraceMs: how long a customer may
// be without any socket before that happens.
export function attachRealtime(httpServer, { corsOrigin, onCustomerGone = null, holdGraceMs = 45_000 } = {}) {
  io = new Server(httpServer, {
    cors: { origin: corsOrigin, credentials: true },
    serveClient: false,
    maxHttpBufferSize: 10_000, // clients only send venue ids
  })

  io.use(async (socket, next) => {
    socket.data.user = await userFromHandshake(socket)
    next()
  })

  io.on('connection', (socket) => {
    const user = socket.data.user
    if (user) socket.join(`user:${user.id}`)

    socket.on('venue:watch', async (venueId, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {}
      try {
        if (typeof venueId !== 'string' || !UUID.test(venueId)) return reply({ ok: false, reason: 'BAD_VENUE' })
        const watching = [...socket.rooms].filter((room) => room.startsWith('venue:'))
        if (!watching.includes(`venue:${venueId}`) && watching.length >= MAX_WATCHED_VENUES)
          return reply({ ok: false, reason: 'TOO_MANY' })
        if (!(await canWatch(venueId, user))) return reply({ ok: false, reason: 'NOT_FOUND' })
        socket.join(`venue:${venueId}`)
        reply({ ok: true })
      } catch (err) {
        logger.warn({ err: { message: err.message } }, '[realtime] venue:watch failed')
        reply({ ok: false, reason: 'ERROR' })
      }
    })

    socket.on('venue:unwatch', (venueId) => {
      if (typeof venueId === 'string' && UUID.test(venueId)) socket.leave(`venue:${venueId}`)
    })

    socket.on('disconnect', () => {
      if (user?.role !== 'customer' || !onCustomerGone) return
      setTimeout(async () => {
        try {
          if (!io) return
          const left = await io.in(`user:${user.id}`).fetchSockets()
          if (left.length === 0) await onCustomerGone(user.id)
        } catch (err) {
          logger.warn({ err: { message: err.message } }, '[realtime] releasing holds after disconnect failed')
        }
      }, holdGraceMs).unref()
    })
  })
  return io
}

export async function closeRealtime() {
  if (!io) return
  const server = io
  io = null
  await new Promise((resolve) => server.close(() => resolve()))
}
