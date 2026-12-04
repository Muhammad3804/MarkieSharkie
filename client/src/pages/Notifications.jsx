import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { listNotifications, markAllNotificationsRead, markNotificationRead } from '../api/notifications.js'
import Button from '../components/ui/Button.jsx'
import NotificationItem from '../features/notifications/NotificationItem.jsx'
import { setUnreadCount, useNotificationState } from '../features/notifications/store.js'

// /notifications: EUC-31 step 4, the full list (newest first, all or unread, 20 a page). Step 5: opening one marks it
// read and follows its link; "Mark all as read" clears the rest. New ones arrive live (the list re-reads when the
// header's feed hears of one). Signed-in users only (RequireAuth); the server only ever returns my own.
const TABS = [
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' },
]

export default function Notifications() {
  const [params, setParams] = useSearchParams()
  const status = params.get('status') === 'unread' ? 'unread' : 'all'
  const page = Math.max(1, Number(params.get('page')) || 1)
  const key = `${status}|${page}`
  const { unreadCount, version } = useNotificationState()
  const [result, setResult] = useState({ key: null, status: 'loading', data: null })
  const [attempt, setAttempt] = useState(0)
  const navigate = useNavigate()

  useEffect(() => {
    let cancelled = false
    listNotifications({ status, page })
      .then((data) => {
        if (cancelled) return
        setResult({ key, status: 'ready', data })
        setUnreadCount(data.unreadCount)
      })
      .catch(() => !cancelled && setResult((r) => (r.key === key && r.data ? r : { key, status: 'error', data: null })))
    return () => {
      cancelled = true
    }
  }, [status, page, key, version, attempt])

  const set = (patch) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (!v || (k === 'status' && v === 'all') || (k === 'page' && v === 1)) next.delete(k)
      else next.set(k, String(v))
    }
    if (!('page' in patch)) next.delete('page')
    setParams(next, { replace: true })
  }

  const data = result.key === key ? result.data : null
  const loading = result.key !== key || result.status === 'loading'

  function open(n) {
    if (!n.isRead) {
      setResult((r) => ({ ...r, data: r.data && { ...r.data, data: r.data.data.map((x) => (x.id === n.id ? { ...x, isRead: true } : x)) } }))
      markNotificationRead(n.id)
        .then((res) => setUnreadCount(res.unreadCount))
        .catch(() => {})
    }
    if (n.link) navigate(n.link)
  }

  async function readAll() {
    setResult((r) => ({ ...r, data: r.data && { ...r.data, data: r.data.data.map((x) => ({ ...x, isRead: true })) } }))
    setUnreadCount(0)
    await markAllNotificationsRead().catch(() => setAttempt((n) => n + 1))
  }

  return (
    <main id="main" className="mx-auto w-full max-w-[760px] px-4 pb-20 pt-8 sm:px-6 sm:pt-12">
      <title>Notifications | MarkieSharkie</title>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 data-page-heading tabIndex={-1} className="font-heading text-[28px] font-semibold leading-tight text-ink-strong outline-none sm:text-[34px]">
            Notifications
          </h1>
          <p className="mt-1 text-[15px] text-muted-warm">Updates on your bookings and venues. They wait here until you read them.</p>
        </div>
        {unreadCount > 0 && (
          <Button variant="outline" onClick={readAll} className="min-h-11 px-5">
            Mark all as read
          </Button>
        )}
      </div>

      <nav aria-label="Show" className="mt-6 flex gap-2">
        {TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            aria-current={t.value === status ? 'page' : undefined}
            onClick={() => set({ status: t.value })}
            className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-4 text-[14px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${t.value === status ? 'border-primary bg-primary/5 text-primary' : 'border-line text-ink-strong hover:bg-surface'}`}
          >
            {t.label}
            {t.value === 'unread' && unreadCount > 0 && <span className="rounded-full bg-primary px-2 text-[12px] tabular-nums text-white">{unreadCount}</span>}
          </button>
        ))}
      </nav>

      {result.status === 'error' && result.key === key ? (
        <div role="alert" className="mt-6 rounded-2xl border border-line bg-white p-6">
          <p className="text-[16px] font-semibold text-ink-strong">We couldn’t load your notifications.</p>
          <Button onClick={() => setAttempt((n) => n + 1)} className="mt-4 min-h-11 px-5">
            Try again
          </Button>
        </div>
      ) : loading && !data ? (
        <div aria-busy="true" aria-label="Loading notifications" className="mt-6 grid gap-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-16 animate-pulse rounded-2xl bg-surface motion-reduce:animate-none" />
          ))}
        </div>
      ) : data.data.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-outline-strong px-5 py-10 text-center">
          <p className="text-[17px] font-semibold text-ink-strong">{status === 'unread' ? 'You’re all caught up' : 'No notifications yet'}</p>
          <p className="mx-auto mt-1 max-w-[46ch] text-[14px] text-muted-warm">When a booking is requested, confirmed or cancelled, or an admin decides on your venue, it shows up here.</p>
        </div>
      ) : (
        <>
          <ul className="mt-6 grid gap-1.5 rounded-3xl border border-line bg-white p-2">
            {data.data.map((n) => (
              <li key={n.id}>
                <NotificationItem notification={n} onOpen={open} />
              </li>
            ))}
          </ul>
          {data.pageCount > 1 && (
            <nav aria-label="Pages" className="mt-6 flex items-center justify-between gap-3 text-[14px]">
              <Button variant="outline" disabled={page <= 1} onClick={() => set({ page: page - 1 })} className="min-h-11 px-4 disabled:opacity-40">
                Previous
              </Button>
              <span className="text-muted-warm">
                Page {page} of {data.pageCount}
              </span>
              <Button variant="outline" disabled={page >= data.pageCount} onClick={() => set({ page: page + 1 })} className="min-h-11 px-4 disabled:opacity-40">
                Next
              </Button>
            </nav>
          )}
        </>
      )}
    </main>
  )
}
