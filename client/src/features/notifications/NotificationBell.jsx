import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { listNotifications, markAllNotificationsRead, markNotificationRead } from '../../api/notifications.js'
import NotificationItem from './NotificationItem.jsx'
import { setUnreadCount, useNotificationFeed, useNotificationState } from './store.js'

// The header bell (EUC-31 steps 3-5): unread badge, a dropdown with the latest notifications, "Mark all as read" and
// "See all". Live: a new notification bumps the badge and, while the dropdown is open, appears in it. Same disclosure
// behaviour as the account menu (Esc, outside click and tabbing away close it).
const LATEST = 6

export default function NotificationBell() {
  useNotificationFeed(true)
  const { unreadCount, version } = useNotificationState()
  const [open, setOpen] = useState(false)
  const [list, setList] = useState({ status: 'idle', items: [] })
  const root = useRef(null)
  const button = useRef(null)
  const navigate = useNavigate()

  useEffect(() => {
    if (!open) return undefined
    let cancelled = false
    listNotifications({ pageSize: LATEST })
      .then((res) => {
        if (cancelled) return
        setList({ status: 'ready', items: res.data })
        setUnreadCount(res.unreadCount)
      })
      .catch(() => !cancelled && setList((l) => ({ status: l.items.length ? 'ready' : 'error', items: l.items })))
    return () => {
      cancelled = true
    }
  }, [open, version])

  useEffect(() => {
    if (!open) return undefined
    const onPointer = (event) => !root.current?.contains(event.target) && setOpen(false)
    const onKey = (event) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    const onFocus = (event) => !root.current?.contains(event.target) && setOpen(false)
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    document.addEventListener('focusin', onFocus)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('focusin', onFocus)
    }
  }, [open])

  async function openOne(n) {
    setOpen(false)
    if (!n.isRead) {
      markNotificationRead(n.id)
        .then((res) => setUnreadCount(res.unreadCount))
        .catch(() => {})
    }
    if (n.link) navigate(n.link)
  }

  async function readAll() {
    setList((l) => ({ ...l, items: l.items.map((n) => ({ ...n, isRead: true })) }))
    setUnreadCount(0)
    await markAllNotificationsRead().catch(() => {})
  }

  const badge = unreadCount > 99 ? '99+' : String(unreadCount)
  return (
    <div ref={root} className="relative max-[399px]:hidden">
      <button
        ref={button}
        type="button"
        aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications'}
        aria-expanded={open}
        aria-controls="notification-panel"
        onClick={() => setOpen((v) => !v)}
        className="relative grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-ink-strong transition-colors duration-150 hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8Zm4 12a2 2 0 0 0 4 0" />
        </svg>
        {unreadCount > 0 && (
          <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-[11px] font-bold tabular-nums leading-none text-white ring-2 ring-white">
            {badge}
          </span>
        )}
      </button>
      <span role="status" className="sr-only">
        {unreadCount ? `${unreadCount} unread notifications` : ''}
      </span>

      {open && (
        <div id="notification-panel" className="fixed inset-x-3 top-[108px] z-30 flex max-h-[min(560px,calc(100dvh-120px))] flex-col rounded-2xl border border-line bg-white shadow-modal motion-safe:animate-[toast-in_160ms_ease-out] sm:absolute sm:inset-x-auto sm:right-0 sm:top-[calc(100%+12px)] sm:w-[380px]">
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
            <h2 className="text-[16px] font-semibold text-ink-strong">Notifications</h2>
            {unreadCount > 0 && (
              <button type="button" onClick={readAll} className="min-h-9 cursor-pointer rounded-lg px-2 text-[13px] font-medium text-primary hover:bg-surface focus-visible:outline-2 focus-visible:outline-primary">
                Mark all as read
              </button>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {list.status === 'error' ? (
              <p role="alert" className="px-3 py-6 text-center text-[14px] text-muted-warm">We couldn’t load your notifications. Try again in a moment.</p>
            ) : list.status !== 'ready' ? (
              <div aria-busy="true" aria-label="Loading notifications" className="grid gap-2 p-2">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-14 animate-pulse rounded-xl bg-surface motion-reduce:animate-none" />
                ))}
              </div>
            ) : list.items.length === 0 ? (
              <p className="px-3 py-8 text-center text-[14px] text-muted-warm">No notifications yet. Booking updates show up here.</p>
            ) : (
              <ul className="grid gap-1">
                {list.items.map((n) => (
                  <li key={n.id}>
                    <NotificationItem notification={n} onOpen={openOne} compact />
                  </li>
                ))}
              </ul>
            )}
          </div>
          <Link to="/notifications" onClick={() => setOpen(false)} className="block border-t border-line px-4 py-3 text-center text-[14px] font-medium text-primary hover:bg-surface focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary">
            See all notifications
          </Link>
        </div>
      )}
    </div>
  )
}
