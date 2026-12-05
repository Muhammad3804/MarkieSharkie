import { io } from 'socket.io-client'
import { API_URL, getAccessToken, onSessionChange } from '../api/http.js'

// The one live-updates connection (REQ-16, docs/architecture.md "Real-time"). Opened on first use and kept for the
// whole visit: the server gives a customer's holds back once their last connection has been gone ~45 s (REQ-18), so
// it must not drop while they move from the venue page into the booking steps.
//
//   watchVenue(venueId, { onSlot, onCalendar }) -> unwatch()   several components may watch the same venue
//   subscribeConnection(listener) -> unsubscribe               listener(connected: boolean)
//   subscribeUserEvents(listener) -> unsubscribe               listener(eventName, payload), my notifications
//
// The access token rides in the handshake (read fresh on every reconnect); signing in or out reconnects so the server
// knows who this is. Venues are watched again after any reconnect.

const SERVER_URL = API_URL.replace(/\/api$/, '')

let socket = null
const venues = new Map() // venueId -> Set<{ onSlot, onCalendar }>
const connectionListeners = new Set()

function rewatchAll() {
  for (const venueId of venues.keys()) socket.emit('venue:watch', venueId)
}

function ensureSocket() {
  if (socket) return socket
  socket = io(SERVER_URL, {
    transports: ['websocket', 'polling'],
    withCredentials: true,
    auth: (send) => send(getAccessToken() ? { token: getAccessToken() } : {}),
  })
  socket.on('connect', () => {
    rewatchAll()
    connectionListeners.forEach((listener) => listener(true))
  })
  socket.on('disconnect', () => connectionListeners.forEach((listener) => listener(false)))
  socket.on('slot:updated', (event) => venues.get(event.venueId)?.forEach((h) => h.onSlot?.(event)))
  socket.on('calendar:changed', (event) => venues.get(event.venueId)?.forEach((h) => h.onCalendar?.(event)))
  onSessionChange(() => {
    if (!socket) return
    socket.disconnect()
    socket.connect() // the handshake picks up the new token (or none)
  })
  return socket
}

export function watchVenue(venueId, handlers) {
  const s = ensureSocket()
  if (!venues.has(venueId)) {
    venues.set(venueId, new Set())
    if (s.connected) s.emit('venue:watch', venueId)
  }
  const entry = { ...handlers }
  venues.get(venueId).add(entry)
  return () => {
    const set = venues.get(venueId)
    if (!set) return
    set.delete(entry)
    if (set.size === 0) {
      venues.delete(venueId)
      if (s.connected) s.emit('venue:unwatch', venueId)
    }
  }
}

// The signed-in user's own events (REQ-45): notification:new { notification, unreadCount } and
// notifications:count { unreadCount }. The server sends them only to this user's sockets.
const userListeners = new Set()
export function subscribeUserEvents(listener) {
  const s = ensureSocket()
  if (!s.hasListeners('notification:new')) {
    s.on('notification:new', (event) => userListeners.forEach((l) => l('notification:new', event)))
    s.on('notifications:count', (event) => userListeners.forEach((l) => l('notifications:count', event)))
    s.on('checkin:updated', (event) => userListeners.forEach((l) => l('checkin:updated', event))) // EUC-28
  }
  userListeners.add(listener)
  return () => userListeners.delete(listener)
}

export function subscribeConnection(listener) {
  const s = ensureSocket()
  connectionListeners.add(listener)
  listener(s.connected)
  return () => connectionListeners.delete(listener)
}
