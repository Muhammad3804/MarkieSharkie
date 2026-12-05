import { useEffect, useSyncExternalStore } from 'react'
import { getUnreadCount } from '../../api/notifications.js'
import { subscribeConnection, subscribeUserEvents } from '../../lib/socket.js'

// One shared view of my notifications for the header bell and the /notifications page (EUC-31): the unread count
// and a "version" that bumps when something new arrives, so open lists read again. Fed by the server
// (GET unread-count on sign-in, focus and reconnect) and by Socket.io pushes (notification:new, notifications:count).

let state = { unreadCount: 0, version: 0, latest: null }
const listeners = new Set()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function setUnreadCount(unreadCount) {
  if (state.unreadCount === unreadCount) return
  state = { ...state, unreadCount }
  emit()
}

export function refreshUnreadCount() {
  return getUnreadCount()
    .then(setUnreadCount)
    .catch(() => {})
}

// Mount once per signed-in header: keeps the count fresh and listens for pushes.
export function useNotificationFeed(enabled) {
  useEffect(() => {
    if (!enabled) {
      setUnreadCount(0)
      return undefined
    }
    refreshUnreadCount()
    const offUser = subscribeUserEvents((name, event) => {
      if (name === 'notification:new') {
        state = { unreadCount: event.unreadCount, version: state.version + 1, latest: event.notification }
        emit()
      } else if (name === 'notifications:count') setUnreadCount(event.unreadCount)
    })
    // Missed pushes while disconnected (EUC-31 3.1): re-read when the connection or the tab comes back.
    let wasDown = false
    const offConn = subscribeConnection((up) => {
      if (up && wasDown) refreshUnreadCount()
      wasDown = !up
    })
    const onVisible = () => document.visibilityState === 'visible' && refreshUnreadCount()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      offUser()
      offConn()
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [enabled])
}

export function useNotificationState() {
  return useSyncExternalStore(subscribe, () => state)
}
