import { useEffect, useRef, useState } from 'react'
import { useNotificationState } from '../notifications/store.js'
import { useWishlistIds } from '../wishlist/wishlist.js'
import { Link } from 'react-router-dom'

const initials = (name) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join('')

const itemClass =
  'flex min-h-11 w-full cursor-pointer items-center rounded-xl px-3 text-left text-[15px] font-medium text-ink-strong hover:bg-surface focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary'

// Header avatar with a small disclosure menu (button + links, Tab order, Esc / outside click closes).
export default function UserMenu({ user, onLogout }) {
  const [open, setOpen] = useState(false)
  // EUC-31: below 400 px the header has no room for the bell, so the avatar carries an unread dot and the menu a
  // Notifications item (the bell stays mounted, hidden, and keeps the count live).
  const { unreadCount } = useNotificationState()
  const notices = user.role !== 'admin'
  const savedCount = useWishlistIds().length
  const root = useRef(null)
  const button = useRef(null)

  useEffect(() => {
    if (!open) return
    const onPointer = (event) => !root.current?.contains(event.target) && setOpen(false)
    const onKey = (event) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    // Tabbing past the last item closes the menu.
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

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        id="account-button"
        type="button"
        aria-label={`Account menu for ${user.name}${notices && unreadCount ? `, ${unreadCount} unread notifications` : ''}`}
        aria-expanded={open}
        aria-controls="user-menu"
        onClick={() => setOpen((value) => !value)}
        className={`relative grid size-11 shrink-0 cursor-pointer place-items-center rounded-full bg-primary text-[15px] font-semibold text-white ring-2 transition-[background-color,box-shadow] duration-150 hover:bg-primary/90 hover:shadow-chip focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${open ? 'shadow-chip ring-rose' : 'ring-white'}`}
      >
        <span aria-hidden="true">{initials(user.name)}</span>
        {notices && unreadCount > 0 && <span aria-hidden="true" className="absolute right-0 top-0 size-3.5 rounded-full bg-gold ring-2 ring-white min-[400px]:hidden" />}
      </button>
      {open && (
        <div id="user-menu" className="absolute right-0 top-[calc(100%+12px)] z-30 w-64 rounded-2xl border border-line bg-white p-2 shadow-modal motion-safe:animate-[toast-in_160ms_ease-out]">
          <div className="px-3 pb-2 pt-1.5">
            <p className="truncate text-[15px] font-semibold text-ink-strong">{user.name}</p>
            <p className="truncate text-[13px] text-muted-warm">{user.email}</p>
          </div>
          <div className="my-1 border-t border-line" />
          {notices && (
            <Link to="/notifications" onClick={() => setOpen(false)} className={`${itemClass} justify-between`}>
              Notifications
              {unreadCount > 0 && <span className="rounded-full bg-primary px-2 text-[12px] font-semibold tabular-nums text-white">{unreadCount > 99 ? '99+' : unreadCount}</span>}
            </Link>
          )}
          {notices && (
            <Link to="/saved" onClick={() => setOpen(false)} className={`${itemClass} justify-between`}>
              Saved venues
              {savedCount > 0 && <span className="rounded-full bg-surface px-2 text-[12px] font-semibold tabular-nums text-ink-strong">{savedCount}</span>}
            </Link>
          )}
          {user.role === 'admin' && (
            <Link to="/admin" onClick={() => setOpen(false)} className={itemClass}>
              Admin dashboard
            </Link>
          )}
          {user.role === 'venue_owner' && (
            <>
              <Link to="/owner/bookings" onClick={() => setOpen(false)} className={itemClass}>
                Booking requests
              </Link>
              <Link to="/owner/quotations" onClick={() => setOpen(false)} className={itemClass}>
                Quotations
              </Link>
              <Link to="/owner/calendar" onClick={() => setOpen(false)} className={itemClass}>
                Calendar
              </Link>
              <Link to="/owner/listings" onClick={() => setOpen(false)} className={itemClass}>
                My listings
              </Link>
            </>
          )}
          <Link to="/me" onClick={() => setOpen(false)} className={itemClass}>
            Profile
          </Link>
          {user.role === 'customer' && (
            <Link to="/bookings" onClick={() => setOpen(false)} className={itemClass}>
              My bookings
            </Link>
          )}
          {user.role === 'customer' && (
            <Link to="/quotations" onClick={() => setOpen(false)} className={itemClass}>
              Quotations
            </Link>
          )}
          {(user.role === 'customer' || user.role === 'venue_owner') && (
            <Link to="/disputes" onClick={() => setOpen(false)} className={itemClass}>
              Reported problems
            </Link>
          )}
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              onLogout()
            }}
            className={itemClass}
          >
            Log out
          </button>
        </div>
      )}
    </div>
  )
}
