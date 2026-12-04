import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { BookingError, blockSlot, cancelOfflineBooking, getOwnerCalendar, unblockSlot } from '../../api/bookings.js'
import { listMyListings } from '../../api/owner.js'
import Button from '../../components/ui/Button.jsx'
import ConfirmDialog from '../../features/admin/ConfirmDialog.jsx'
import { ToastProvider } from '../../features/admin/toast.jsx'
import { useToast } from '../../features/admin/toastContext.js'
import { useVenueLive } from '../../features/booking/useVenueLive.js'
import { EVENT_TYPES } from '../../features/host/options.js'
import OfflineBookingDialog from '../../features/owner/OfflineBookingDialog.jsx'
import { bookingReference, slotPreset } from '../../lib/booking.js'
import { addDays, addMonths, daysInMonth, monthOf, monthStart, weekdayOf } from '../../lib/days.js'
import { formatEventDate, todayKey } from '../../lib/format.js'

// /owner/calendar: EUC-13 Manage Availability Calendar (REQ-16, REQ-17) and the entry to EUC-17 Log Offline Booking.
// A month grid of one venue's slots (every hall, lunch and evening) with each slot's status; pick a day to block or
// unblock its slots, log a booking taken by phone, or cancel one you logged. Changes by anyone (customers holding and
// booking, the owner on another device) arrive live over Socket.io (EUC-13 step 5). Venue, month and day are in the URL.

const STATUS = {
  available: { label: 'Available', dot: 'bg-success', badge: 'bg-success-bg text-success' },
  held: { label: 'On hold', dot: 'bg-gold', badge: 'bg-pending-bg text-pending' },
  booked: { label: 'Booked', dot: 'bg-primary', badge: 'bg-rose text-primary' },
  blocked: { label: 'Blocked', dot: 'bg-muted', badge: 'bg-surface text-ink-strong' },
}
const EVENT_LABEL = Object.fromEntries(EVENT_TYPES.map((e) => [e.value, e.label]))
const WEEKDAYS = [
  ['S', 'Sunday'],
  ['M', 'Monday'],
  ['T', 'Tuesday'],
  ['W', 'Wednesday'],
  ['T', 'Thursday'],
  ['F', 'Friday'],
  ['S', 'Saturday'],
]
const monthName = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const holdEnds = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Karachi' })
const time12 = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
const isMonth = (v) => /^\d{4}-\d{2}$/.test(v ?? '')
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '')

export default function OwnerCalendar() {
  return (
    <ToastProvider>
      <CalendarPage />
    </ToastProvider>
  )
}

function CalendarPage() {
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const [today] = useState(todayKey)
  const [venues, setVenues] = useState(null) // null = loading
  const [venuesFailed, setVenuesFailed] = useState(false)
  const venueId = params.get('venue') || venues?.[0]?.id || ''
  const month = isMonth(params.get('month')) ? params.get('month') : today.slice(0, 7)
  const selected = isDay(params.get('day')) ? params.get('day') : month === today.slice(0, 7) ? today : `${month}-01`

  const { year, month: monthIndex } = monthOf(`${month}-01`)
  const first = monthStart(year, monthIndex)
  const gridStart = addDays(first, -weekdayOf(first))
  const gridDays = Math.ceil((weekdayOf(first) + daysInMonth(year, monthIndex)) / 7) * 7
  const gridEnd = addDays(gridStart, gridDays - 1)

  const key = `${venueId}|${gridStart}`
  const [result, setResult] = useState({ key: null, status: 'loading', data: null })
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion((v) => v + 1), [])
  const [busySlot, setBusySlot] = useState(null)
  const [offline, setOffline] = useState(null) // { slot, hall }
  const [cancelling, setCancelling] = useState(null) // calendar slot with an offline booking

  useEffect(() => {
    listMyListings()
      .then((rows) => setVenues(rows.filter((v) => v.approvalStatus === 'approved' || v.approvalStatus === 'suspended')))
      .catch(() => {
        setVenues([])
        setVenuesFailed(true)
      })
  }, [])

  useEffect(() => {
    if (!venueId) return undefined
    let cancelled = false
    getOwnerCalendar(venueId, { from: gridStart, to: gridEnd })
      .then((data) => !cancelled && setResult({ key, status: 'ready', data }))
      .catch(() => !cancelled && setResult((current) => (current.key === key && current.data ? current : { key, status: 'error', data: null })))
    return () => {
      cancelled = true
    }
  }, [venueId, gridStart, gridEnd, key, version])

  // EUC-13 step 5: anyone's change to this venue's slots re-reads the calendar.
  const live = useVenueLive(venueId, reload)

  const set = (patch) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next, { replace: true })
  }

  const data = result.key === key ? result.data : null
  const status = result.key === key ? result.status : 'loading'
  const hallsById = useMemo(() => new Map((data?.halls ?? []).map((h) => [h.hallId, h])), [data])
  const byDay = useMemo(() => {
    const map = new Map()
    for (const slot of data?.slots ?? []) {
      if (!map.has(slot.date)) map.set(slot.date, [])
      map.get(slot.date).push(slot)
    }
    return map
  }, [data])

  async function changeSlot(slot, action) {
    setBusySlot(slot.slotId)
    try {
      const res = await (action === 'block' ? blockSlot(slot.slotId) : unblockSlot(slot.slotId))
      toast(action === 'block' ? (res.changed ? 'Slot blocked. Customers can’t book it now.' : 'That slot was already blocked.') : res.changed ? 'Slot open for bookings again.' : 'That slot was already open.')
    } catch (error) {
      toast(error instanceof BookingError ? error.message : 'We couldn’t change the slot. Check your connection and try again.', { tone: 'error' })
    } finally {
      setBusySlot(null)
      reload()
    }
  }

  // EUC-17 6.1: the owner picked one of the free alternatives.
  function pickAlternative({ hallId, date, startTime }) {
    const slot = (data?.slots ?? []).find((s) => s.hallId === hallId && s.date === date && s.startTime === startTime)
    if (slot) {
      setOffline({ slot, hall: hallsById.get(hallId) })
      set({ day: date })
      return
    }
    setOffline(null)
    set({ month: date.slice(0, 7), day: date })
    toast(`Pick the slot on ${formatEventDate(date)} to log the booking.`)
  }

  if (venues === null) return <Shell><div aria-busy="true" aria-label="Loading your venues" className="mt-8 h-80 animate-pulse rounded-3xl bg-surface motion-reduce:animate-none" /></Shell>
  if (venues.length === 0)
    return (
      <Shell>
        <div className="mt-8 rounded-2xl border border-dashed border-outline-strong px-5 py-10 text-center">
          <p className="text-[17px] font-semibold text-ink-strong">{venuesFailed ? 'We couldn’t load your venues.' : 'No live venues yet'}</p>
          <p className="mx-auto mt-1 max-w-[46ch] text-[14px] text-muted-warm">
            {venuesFailed ? 'Check your connection and reload the page.' : 'Once an admin approves your listing, its time slots appear here for you to manage.'}
          </p>
          <Button to="/owner/listings" variant="outline" className="mt-4 min-h-11 px-5">
            My listings
          </Button>
        </div>
      </Shell>
    )

  const daySlots = byDay.get(selected) ?? []
  return (
    <Shell live={live}>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        {venues.length > 1 ? (
          <label className="flex min-w-0 items-center gap-2 text-[14px] font-medium text-ink-strong">
            Venue
            <select value={venueId} onChange={(e) => set({ venue: e.target.value, day: '' })} className="h-11 min-w-0 max-w-[240px] cursor-pointer rounded-xl border border-outline-strong bg-white px-3 text-[14px] focus-visible:outline-2 focus-visible:outline-primary">
              {venues.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className="text-[15px] font-semibold text-ink-strong">{venues[0].name}</p>
        )}
        <ul aria-label="Legend" className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-ink">
          {Object.entries(STATUS).map(([value, s]) => (
            <li key={value} className="flex items-center gap-1.5">
              <span aria-hidden="true" className={`size-2.5 rounded-full ${s.dot}`} />
              {s.label}
            </li>
          ))}
        </ul>
      </div>
      {data && !data.venue.isActive && (
        <p className="mt-4 rounded-2xl bg-pending-bg px-4 py-3 text-[14px] text-pending">This venue is deactivated, so customers can’t book it. You can still manage its slots and log offline bookings.</p>
      )}

      <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <section aria-labelledby="month-heading" className="min-w-0 self-start rounded-3xl border border-line bg-white p-3 sm:p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <button type="button" onClick={() => set({ month: addMonths(`${month}-01`, -1).slice(0, 7), day: '' })} className="grid size-11 cursor-pointer place-items-center rounded-full border border-line text-[18px] hover:bg-surface focus-visible:outline-2 focus-visible:outline-primary" aria-label="Previous month">
              ‹
            </button>
            <div className="flex flex-col items-center">
              <h2 id="month-heading" aria-live="polite" className="font-heading text-[18px] font-semibold text-ink-strong">
                {monthName.format(new Date(`${first}T12:00:00Z`))}
              </h2>
              {month !== today.slice(0, 7) && (
                <button type="button" onClick={() => set({ month: '', day: '' })} className="min-h-8 cursor-pointer text-[13px] text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-primary">
                  Back to today
                </button>
              )}
            </div>
            <button type="button" onClick={() => set({ month: addMonths(`${month}-01`, 1).slice(0, 7), day: '' })} className="grid size-11 cursor-pointer place-items-center rounded-full border border-line text-[18px] hover:bg-surface focus-visible:outline-2 focus-visible:outline-primary" aria-label="Next month">
              ›
            </button>
          </div>

          {status === 'error' ? (
            <div role="alert" className="rounded-2xl bg-surface p-6 text-center">
              <p className="text-[15px] font-semibold text-ink-strong">We couldn’t load the calendar.</p>
              <Button onClick={reload} className="mt-3 min-h-11 px-5">
                Try again
              </Button>
            </div>
          ) : (
            <div aria-busy={status === 'loading'} className={status === 'loading' ? 'opacity-60' : ''}>
              <div aria-hidden="true" className="grid grid-cols-7 text-center text-[12px] font-medium text-muted-warm">
                {WEEKDAYS.map(([short, long]) => (
                  <span key={long} title={long} className="py-1">
                    {short}
                  </span>
                ))}
              </div>
              {Array.from({ length: gridDays / 7 }, (_, week) => (
                <div key={week} className="grid grid-cols-7 gap-1">
                  {Array.from({ length: 7 }, (_, d) => {
                    const day = addDays(gridStart, week * 7 + d)
                    return <DayCell key={day} day={day} slots={byDay.get(day) ?? []} inMonth={day.slice(0, 7) === month} isToday={day === today} isSelected={day === selected} onSelect={() => set({ day })} />
                  })}
                </div>
              ))}
            </div>
          )}
        </section>

        <section aria-labelledby="day-heading" className="min-w-0 self-start rounded-3xl border border-line bg-white p-4 sm:p-5">
          <h2 id="day-heading" tabIndex={-1} className="font-heading text-[18px] font-semibold text-ink-strong outline-none">
            {formatEventDate(selected)}
          </h2>
          {status === 'loading' && !data ? (
            <div className="mt-4 h-40 animate-pulse rounded-2xl bg-surface motion-reduce:animate-none" />
          ) : daySlots.length === 0 ? (
            <p className="mt-3 text-[14px] text-muted-warm">{selected < today ? 'No slots on this day.' : 'No slots on this day. Your venue may be closed that weekday, or the date is further ahead than the calendar opens (about 60 days).'}</p>
          ) : (
            <ul className="mt-4 grid gap-3">
              {[...hallsById.values()]
                .filter((hall) => daySlots.some((s) => s.hallId === hall.hallId))
                .map((hall) => (
                  <li key={hall.hallId} className="rounded-2xl border border-line p-3">
                    <h3 className="text-[15px] font-semibold text-ink-strong">
                      {hall.name} <span className="font-normal text-muted-warm">· up to {hall.capacity.toLocaleString('en-US')}</span>
                    </h3>
                    <ul className="mt-2 grid gap-2">
                      {daySlots
                        .filter((s) => s.hallId === hall.hallId)
                        .map((slot) => (
                          <SlotRow
                            key={slot.slotId}
                            slot={slot}
                            busy={busySlot === slot.slotId}
                            onBlock={() => changeSlot(slot, 'block')}
                            onUnblock={() => changeSlot(slot, 'unblock')}
                            onOffline={() => setOffline({ slot, hall })}
                            onCancelOffline={() => setCancelling(slot)}
                          />
                        ))}
                    </ul>
                  </li>
                ))}
            </ul>
          )}
        </section>
      </div>

      <OfflineBookingDialog
        target={offline}
        onClose={() => setOffline(null)}
        onPickSlot={pickAlternative}
        onSaved={(booking) => {
          setOffline(null)
          reload()
          toast(`${bookingReference(booking.bookingId)} saved. The slot is booked.`)
        }}
      />
      <ConfirmDialog
        open={Boolean(cancelling)}
        title={cancelling && `Cancel ${cancelling.booking.eventName || 'this offline booking'}?`}
        body={cancelling && `${cancelling.booking.partyName}’s booking on ${formatEventDate(cancelling.date)}. The slot opens up for customers again.`}
        confirmLabel="Cancel booking"
        tone="danger"
        field={{ label: 'Reason', required: true, minLength: 5, tooShort: 'Write at least 5 characters.', hint: 'Kept with the booking, e.g. “Client called to cancel.”' }}
        onClose={() => setCancelling(null)}
        onConfirm={async (reason) => {
          try {
            await cancelOfflineBooking(cancelling.booking.bookingId, reason)
          } finally {
            reload()
          }
          return `${cancelling.booking.reference} cancelled. The slot is free again.`
        }}
      />
    </Shell>
  )
}

function Shell({ live, children }) {
  return (
    <main id="main" className="mx-auto w-full max-w-[1120px] px-4 pb-20 pt-8 sm:px-6 sm:pt-12">
      <title>Calendar | MarkieSharkie</title>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 data-page-heading tabIndex={-1} className="font-heading text-[28px] font-semibold leading-tight text-ink-strong outline-none sm:text-[34px]">
            Calendar
          </h1>
          <p className="mt-1 max-w-[60ch] text-[15px] text-muted-warm">Block slots you can’t take and log bookings you took by phone. Customers see every change straight away.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {live !== undefined && (
            <span role="status" className={`inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium ${live ? 'bg-success-bg text-success' : 'bg-surface text-muted-warm'}`}>
              <span aria-hidden="true" className={`size-2 rounded-full ${live ? 'bg-success motion-safe:animate-pulse' : 'bg-muted'}`} />
              {live ? 'Live' : 'Reconnecting…'}
            </span>
          )}
          <Button to="/owner/bookings" variant="outline" className="min-h-11 px-5">
            Bookings
          </Button>
        </div>
      </div>
      {children}
    </main>
  )
}

function DayCell({ day, slots, inMonth, isToday, isSelected, onSelect }) {
  const counts = { available: 0, held: 0, booked: 0, blocked: 0 }
  for (const s of slots) counts[s.status] += 1
  const summary = slots.length ? Object.entries(counts).filter(([, n]) => n).map(([k, n]) => `${n} ${STATUS[k].label.toLowerCase()}`).join(', ') : 'no slots'
  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={isSelected}
        aria-label={`${formatEventDate(day)}: ${summary}`}
        aria-current={isToday ? 'date' : undefined}
        className={`flex h-14 w-full min-w-0 cursor-pointer flex-col items-center justify-between rounded-xl border px-0.5 pb-1.5 pt-1 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary sm:h-[72px] ${isSelected ? 'border-primary bg-primary/5' : 'border-transparent hover:bg-surface'} ${inMonth ? '' : 'opacity-45'}`}
      >
        <span className={`grid size-7 place-items-center rounded-full text-[13px] tabular-nums ${isToday ? 'bg-primary font-semibold text-white' : 'text-ink-strong'}`}>{Number(day.slice(8))}</span>
        <span aria-hidden="true" className="flex max-w-full flex-wrap justify-center gap-0.5">
          {slots.slice(0, 8).map((s) => (
            <span key={s.slotId} className={`h-1.5 w-1.5 rounded-full sm:w-2.5 ${STATUS[s.status].dot} ${s.isPast ? 'opacity-40' : ''}`} />
          ))}
        </span>
      </button>
    </div>
  )
}

function SlotRow({ slot, busy, onBlock, onUnblock, onOffline, onCancelOffline }) {
  const s = STATUS[slot.status]
  const b = slot.booking
  const preset = slotPreset(slot.slot)
  const canCancelOffline = b?.source === 'offline' && b.status === 'confirmed' && !slot.isPast
  return (
    <li className="rounded-xl bg-surface px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[14px] text-ink-strong">
          <span className="font-semibold">{preset.label}</span> · {time12(slot.startTime)} – {time12(slot.endTime)}
        </p>
        <span className={`rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${s.badge}`}>{s.label}</span>
      </div>
      {slot.status === 'held' && slot.heldUntil && <p className="mt-1 text-[13px] text-ink">A customer is booking this slot. Their hold ends at {holdEnds.format(new Date(slot.heldUntil))}.</p>}
      {b && (
        <div className="mt-1.5 text-[13px] text-ink">
          <p className="break-words">
            <span className="font-medium text-ink-strong">{b.eventName || EVENT_LABEL[b.eventType]}</span> · {b.partyName} · {b.guestCount.toLocaleString('en-US')} guests
          </p>
          <p className="mt-0.5 text-muted-warm">
            {b.reference} · {b.source === 'offline' ? 'Offline booking' : 'Online'} · {b.status === 'requested' ? 'waiting for you' : b.status}{' '}
            <Link to={`/owner/bookings?tab=${b.status === 'requested' || b.status === 'held' ? 'requested' : b.status === 'confirmed' ? 'confirmed' : 'all'}`} className="text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-primary">
              Open in bookings
            </Link>
          </p>
        </div>
      )}
      {!slot.isPast && (slot.status === 'available' || slot.status === 'blocked' || canCancelOffline) && (
        <div className="mt-2 flex flex-wrap gap-2">
          {slot.status === 'available' && (
            <>
              <button type="button" onClick={onOffline} disabled={busy} className="min-h-11 cursor-pointer rounded-[12px] bg-primary px-4 text-[14px] font-semibold text-white hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60">
                Log offline booking
              </button>
              <button type="button" onClick={onBlock} disabled={busy} className="min-h-11 cursor-pointer rounded-[12px] border border-outline-strong bg-white px-4 text-[14px] font-medium text-ink-strong hover:bg-white/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60">
                {busy ? 'Blocking…' : 'Block'}
              </button>
            </>
          )}
          {slot.status === 'blocked' && (
            <button type="button" onClick={onUnblock} disabled={busy} className="min-h-11 cursor-pointer rounded-[12px] border border-outline-strong bg-white px-4 text-[14px] font-medium text-ink-strong hover:bg-white/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60">
              {busy ? 'Unblocking…' : 'Unblock'}
            </button>
          )}
          {canCancelOffline && (
            <button type="button" onClick={onCancelOffline} className="min-h-11 cursor-pointer rounded-[12px] border border-outline-strong bg-white px-4 text-[14px] font-medium text-danger hover:bg-danger-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              Cancel booking
            </button>
          )}
        </div>
      )}
    </li>
  )
}
