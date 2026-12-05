import { timeAgo } from '../../lib/format.js'

// One notification row (EUC-31 steps 4-5), shared by the bell's dropdown and the /notifications page. The whole row is
// one button: opening it marks it read and goes to its link. Unread rows are tinted and carry a dot (and say so to
// screen readers).
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
const stamp = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Karachi' })

function ago(iso, now = Date.now()) {
  const minutes = Math.round((now - Date.parse(iso)) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return relative.format(-minutes, 'minute')
  if (minutes < 24 * 60) return relative.format(-Math.round(minutes / 60), 'hour')
  return timeAgo(iso, now)
}

const ICONS = {
  booking: 'M7 3v2M17 3v2M4 8h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm4 8 2 2 4-4',
  venue_approval: 'M4 20h16M6 20V9l6-5 6 5v11M10 20v-5h4v5',
  weather: 'M7 16a4 4 0 0 1-.5-7.97A5.5 5.5 0 0 1 17 7a4.5 4.5 0 0 1 .5 9M12 13l-2 4h4l-2 4',
  payment: 'M3 7h18v12H3zM3 11h18M7 15h3',
  quotation: 'M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5',
  default: 'M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8Zm4 12a2 2 0 0 0 4 0',
}

export default function NotificationItem({ notification: n, onOpen, compact = false }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(n)}
      className={`flex w-full min-w-0 cursor-pointer items-start gap-3 rounded-xl px-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${compact ? 'py-2.5' : 'py-3.5'} ${n.isRead ? 'hover:bg-surface' : 'bg-blush hover:bg-rose/60'}`}
    >
      <span aria-hidden="true" className={`mt-0.5 grid size-9 shrink-0 place-items-center rounded-full ${n.isRead ? 'bg-surface text-muted-warm' : 'bg-primary/10 text-primary'}`}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d={ICONS[n.type] ?? ICONS.default} />
        </svg>
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className={`text-[14px] text-ink-strong ${n.isRead ? 'font-medium' : 'font-semibold'}`}>
            {!n.isRead && <span className="sr-only">Unread: </span>}
            {n.title}
          </span>
          <time dateTime={n.createdAt} title={stamp.format(new Date(n.createdAt))} className="shrink-0 text-[12px] text-muted-warm">
            {ago(n.createdAt)}
          </time>
        </span>
        <span className={`mt-0.5 block break-words text-[13px] leading-snug text-ink ${compact ? 'line-clamp-2' : ''}`}>{n.message}</span>
      </span>
      {!n.isRead && <span aria-hidden="true" className="mt-2 size-2 shrink-0 rounded-full bg-primary" />}
    </button>
  )
}
