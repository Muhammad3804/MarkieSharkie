import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../features/auth/authContext.js'
import { BookingError, cancelBooking, listMyBookings } from '../api/bookings.js'
import { listMyInvitationSummaries } from '../api/invitations.js'
import { openDisputesByBooking } from '../api/disputes.js'
import ReportProblemDialog from '../features/disputes/ReportProblemDialog.jsx'
import { canReportProblem } from '../features/disputes/ui.js'
import RsvpSummary from '../features/invitations/RsvpSummary.jsx'
import StatusBadge from '../features/booking/StatusBadge.jsx'
import WriteReviewDialog from '../features/reviews/WriteReviewDialog.jsx'
import PaymentsPanel from '../features/payments/PaymentsPanel.jsx'
import WeatherAdvisory from '../features/weather/WeatherAdvisory.jsx'
import { showsPayments } from '../features/payments/rules.js'
import { useNotificationState } from '../features/notifications/store.js'
import StarRow from '../components/venue/StarRow.jsx'
import { downloadIcs } from '../features/booking/ics.js'
import { policyInfo, refundFor } from '../features/booking/pricing.js'
import { bookingReference, slotPreset } from '../lib/booking.js'
import { daysBetween } from '../lib/days.js'
import { formatEventDate, todayKey } from '../lib/format.js'
import { formatAmount, formatPaisa, toPaisa } from '../lib/money.js'

// /bookings: the customer's bookings from the server (GET /api/bookings) with live status (REQ-21) and cancel with a
// reason (REQ-22). The venue owner confirms or rejects from /owner/bookings. Logged-in only (RequireAuth).
const ACTIVE = ['requested', 'held', 'confirmed']
const isUpcoming = (booking) => ACTIVE.includes(booking.status)
const canCancel = (booking, today) => isUpcoming(booking) && daysBetween(today, booking.date) > 0

// Venue owners see their venue's bookings in the owner inbox; other non-customer roles have no bookings.
export default function MyBookings() {
  const { user } = useAuth()
  if (user?.role === 'venue_owner') return <Navigate to="/owner/bookings" replace />
  if (user && user.role !== 'customer')
    return (
      <div className="page-container py-14">
        <title>My bookings · MarkieSharkie</title>
        <h1 className="font-heading text-[30px] font-bold text-ink-strong">My bookings</h1>
        <p className="mt-2 max-w-[52ch] text-[16px] text-muted-warm">Bookings are made with a customer account. Log in as a customer to book a venue.</p>
      </div>
    )
  return <CustomerBookings />
}

function CustomerBookings() {
  const [state, setState] = useState({ status: 'loading', bookings: [], invites: {}, problems: {} })
  const [reporting, setReporting] = useState(null)
  const [reviewing, setReviewing] = useState(null) // EUC-29
  const [version, setVersion] = useState(0)
  const [cancelling, setCancelling] = useState(null)
  const location = useLocation()
  const [notice, setNotice] = useState(location.state?.notice ?? '') // e.g. booked from an agreed quotation (EUC-18)
  const noticeRef = useRef(null)
  const reload = useCallback(() => setVersion((v) => v + 1), [])
  const [today] = useState(todayKey)

  // A booking or payment notification while the page is open (the venue confirmed, recorded a payment...): read
  // again so the card shows it without a reload (EUC-19 step 5, EUC-31).
  const { version: noticeVersion, latest } = useNotificationState()
  const [seenNotice, setSeenNotice] = useState(noticeVersion)
  if (noticeVersion !== seenNotice) {
    setSeenNotice(noticeVersion)
    if (latest && ['payment', 'booking', 'weather'].includes(latest.type)) setVersion((v) => v + 1)
  }

  // The venue may confirm or reject meanwhile: read again when the tab comes back into view.
  useEffect(() => {
    const onVisible = () => document.visibilityState === 'visible' && reload()
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [reload])
  useEffect(() => {
    let cancelled = false
    Promise.all([listMyBookings(), listMyInvitationSummaries(), openDisputesByBooking().catch(() => ({}))])
      .then(([bookings, invites, problems]) => !cancelled && setState({ status: 'ready', bookings, invites, problems }))
      .catch((error) => {
        console.error('[bookings] list failed', error)
        if (!cancelled) setState((current) => (current.status === 'ready' ? current : { status: 'error', bookings: [], invites: {}, problems: {} }))
      })
    return () => {
      cancelled = true
    }
  }, [version])

  const upcoming = state.bookings.filter(isUpcoming).sort((a, b) => a.date.localeCompare(b.date))
  const past = state.bookings.filter((b) => !isUpcoming(b))

  return (
    <div className="page-container py-10 sm:py-14">
      <div className="mx-auto max-w-[1040px]">
      <title>My bookings · MarkieSharkie</title>
      <h1 className="font-heading text-[30px] font-bold text-ink-strong sm:text-[36px]">My bookings</h1>
      <p className="mt-2 text-[16px] text-muted-warm">Requests, confirmed events and their status. Payments are made to the venue directly.</p>
      <p ref={noticeRef} tabIndex={-1} role="status" className="mt-4 text-[15px] font-medium text-success outline-none empty:hidden">
        {notice}
      </p>

      {state.status === 'loading' && (
        <div className="mt-8 grid gap-4" aria-busy="true" aria-label="Loading your bookings">
          {[0, 1].map((i) => (
            <div key={i} className="h-44 animate-pulse rounded-3xl bg-surface motion-reduce:animate-none" />
          ))}
        </div>
      )}
      {state.status === 'error' && (
        <div role="alert" className="mt-8 flex flex-col items-start gap-3 rounded-3xl border border-line p-6">
          <p className="text-[16px] font-semibold text-ink-strong">Couldn’t load your bookings.</p>
          <p className="text-[15px] text-muted-warm">Check your connection and try again.</p>
          <button type="button" onClick={reload} className="min-h-11 cursor-pointer rounded-xl bg-primary px-5 text-[15px] font-semibold text-white hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            Try again
          </button>
        </div>
      )}
      {state.status === 'ready' && state.bookings.length === 0 && (
        <div className="mt-8 flex flex-col items-start gap-3 rounded-3xl border border-dashed border-outline-strong bg-blush/40 p-8">
          <h2 className="font-heading text-[20px] font-semibold text-ink-strong">No bookings yet</h2>
          <p className="max-w-[52ch] text-[15px] text-muted-warm">Find a venue, pick a date and press Check availability. Your requests show up here with their status.</p>
          <Link to="/explore" className="inline-flex min-h-12 items-center rounded-xl bg-primary px-6 text-[15px] font-semibold text-white hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            Explore venues
          </Link>
        </div>
      )}
      {state.status === 'ready' && state.bookings.length > 0 && (
        <>
          <BookingList title="Upcoming" bookings={upcoming} invites={state.invites} problems={state.problems} today={today} onCancel={setCancelling} onReport={setReporting} onReview={setReviewing} empty="No upcoming bookings." />
          <BookingList title="Past and cancelled" bookings={past} invites={state.invites} problems={state.problems} today={today} onCancel={setCancelling} onReport={setReporting} onReview={setReviewing} empty="Nothing here yet." />
        </>
      )}

      <ReportProblemDialog booking={reporting} otherSide="The venue" onClose={() => setReporting(null)} />
      <WriteReviewDialog
        booking={reviewing}
        onClose={() => setReviewing(null)}
        onSaved={({ review, venue }) => {
          const bookingId = reviewing.bookingId
          setReviewing(null)
          // Show it on the card straight away; the next read confirms it.
          setState((current) => ({ ...current, bookings: current.bookings.map((b) => (b.bookingId === bookingId ? { ...b, review } : b)) }))
          setNotice(`Thanks! Your review is on ${venue.name}’s page. Its rating is now ${venue.rating.toFixed(1)} from ${venue.reviewCount} ${venue.reviewCount === 1 ? 'review' : 'reviews'}.`)
          reload()
          requestAnimationFrame(() => noticeRef.current?.focus())
        }}
      />
      <CancelDialog
        booking={cancelling}
        today={today}
        onClose={() => setCancelling(null)}
        onCancelled={(booking) => {
          setCancelling(null)
          const refund = Number(booking.refundAmount) > 0 ? ` Refund recorded: ${formatAmount(booking.refundAmount, 'Rs.')} (${booking.refundPercent}%), paid back by the venue.` : ''
          setNotice(`${bookingReference(booking.bookingId)} cancelled. The venue sees it in their bookings.${refund}`)
          reload()
          // The Cancel button that opened the dialog is gone (the booking moved lists), so focus the notice.
          requestAnimationFrame(() => noticeRef.current?.focus())
        }}
      />
      </div>
    </div>
  )
}

function BookingList({ title, bookings, invites, problems, today, onCancel, onReport, onReview, empty }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="mt-10">
      <h2 id={id} className="font-heading text-[20px] font-semibold text-ink-strong">
        {title} <span className="text-muted-warm">({bookings.length})</span>
      </h2>
      {bookings.length === 0 ? (
        <p className="mt-3 text-[15px] text-muted-warm">{empty}</p>
      ) : (
        <ul className="mt-4 grid gap-4">
          {bookings.map((booking) => (
            <BookingCard key={booking.bookingId} booking={booking} invite={invites[booking.bookingId]} problem={problems[booking.bookingId]} today={today} onCancel={onCancel} onReport={onReport} onReview={onReview} />
          ))}
        </ul>
      )}
    </section>
  )
}

function BookingCard({ booking, invite, problem, today, onCancel, onReport, onReview }) {
  const slot = slotPreset(booking.slot)
  const reference = bookingReference(booking.bookingId)
  return (
    <li data-booking={booking.bookingId} className="rounded-3xl border border-line bg-white p-5 shadow-[0_1px_2px_rgba(41,28,31,0.05),0_16px_40px_-18px_rgba(41,28,31,0.18)] sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-heading text-[18px] font-semibold text-ink-strong">{booking.eventName}</h3>
          <p className="text-[15px] text-ink">
            <Link to={`/venues/${booking.venueId}`} className="font-medium underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-primary">
              {booking.venueName}
            </Link>{' '}
            · {booking.hallName}, {booking.venueCity}
          </p>
        </div>
        <StatusBadge booking={booking} />
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-[14px] sm:grid-cols-4">
        <div>
          <dt className="text-muted-warm">Date</dt>
          <dd className="font-medium text-ink-strong">{formatEventDate(booking.date)}</dd>
        </div>
        <div>
          <dt className="text-muted-warm">Time</dt>
          <dd className="font-medium text-ink-strong">
            {slot.label}, {slot.time}
          </dd>
        </div>
        <div>
          <dt className="text-muted-warm">Guests</dt>
          <dd className="font-medium text-ink-strong">{booking.guestCount.toLocaleString('en-US')}</dd>
        </div>
        <div>
          <dt className="text-muted-warm">Total</dt>
          <dd className="font-medium tabular-nums text-ink-strong">{formatAmount(booking.totalAmount, 'Rs.')}</dd>
        </div>
      </dl>
      <StatusNote booking={booking} />
      {/* EUC-32: heavy rain / thunderstorm warning for an outdoor event (only while it's coming up). */}
      {isUpcoming(booking) && <WeatherAdvisory weather={booking.weather} venueName={booking.venueName} venuePhone={booking.venuePhone} />}
      {showsPayments(booking) && <PaymentsPanel booking={booking} />}
      {booking.review && <YourReview review={booking.review} />}
      {invite && <RsvpSummary summary={invite} booking={booking} />}
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
        <span className="mr-auto text-[13px] text-muted-warm">
          Ref <span className="font-semibold tabular-nums text-ink">{reference}</span>
        </span>
        {/* REQ-36: invitations only for a Confirmed booking. */}
        {booking.status === 'confirmed' && (
          <Link to={invite ? `/bookings/${booking.bookingId}/guests` : `/bookings/${booking.bookingId}/invite`} className={invite ? secondaryButton : primaryButton}>
            {invite ? 'Guests & replies' : 'Create invitation'}
            <span className="sr-only"> for {reference}</span>
          </Link>
        )}
        {/* EUC-29: once the event has taken place, one review per booking (the server checks both again). */}
        {booking.status === 'completed' && !booking.review && (
          <button type="button" onClick={() => onReview(booking)} className={primaryButton}>
            Write a review<span className="sr-only"> of {booking.venueName}</span>
          </button>
        )}
        {isUpcoming(booking) && (
          <button type="button" onClick={() => downloadIcs(booking)} className={secondaryButton}>
            Add to calendar
          </button>
        )}
        {canCancel(booking, today) && (
          <button type="button" onClick={() => onCancel(booking)} className={`${secondaryButton} border-danger/40 text-danger hover:border-danger hover:bg-danger-bg`}>
            Cancel booking<span className="sr-only"> {reference}</span>
          </button>
        )}
        {/* REQ-48: a problem with a confirmed, past or cancelled booking. One open report per side. */}
        {problem ? (
          <Link to={`/disputes/${problem.id}`} className={secondaryButton}>
            {problem.raisedByYou ? 'View reported problem' : 'Problem reported by the venue'}
            <span className="sr-only"> for {reference}</span>
          </Link>
        ) : (
          canReportProblem(booking) && (
            <button type="button" onClick={() => onReport(booking)} className={`${secondaryButton} text-muted-warm`}>
              Report a problem<span className="sr-only"> with {reference}</span>
            </button>
          )
        )}
      </div>
    </li>
  )
}

function YourReview({ review }) {
  return (
    <div className="mt-3 rounded-2xl bg-surface px-4 py-3 text-[14px]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-ink-strong">Your review</span>
        <StarRow rating={review.rating} size={14} />
      </div>
      {review.comment && <p className="mt-1 whitespace-pre-line break-words text-ink">“{review.comment}”</p>}
      {review.hidden && <p className="mt-1 text-[13px] text-muted-warm">Removed from the venue’s page by MarkieSharkie moderators.</p>}
    </div>
  )
}

function StatusNote({ booking }) {
  const text = {
    requested: 'Waiting for the venue to confirm. Your slot is reserved meanwhile.',
    held: `Accepted. Pay the advance of ${formatAmount(booking.advanceDue, 'Rs.')} to the venue to confirm.`,
    confirmed: `Confirmed by the venue. The advance is ${formatAmount(booking.advanceDue, 'Rs.')} (${booking.advancePercent}%), paid to the venue directly.`,
    completed: 'This event has taken place.',
  }[booking.status]
  if (booking.status === 'cancelled') {
    const refund = Number(booking.refundAmount) > 0 ? ` Refund recorded: ${formatAmount(booking.refundAmount, 'Rs.')} (${booking.refundPercent}%).` : ''
    const lead = { rejected: 'The venue declined this request.', expired: 'The venue didn’t answer before the event date.', cancelled: 'You cancelled this booking.' }[booking.closedAs] ?? 'Cancelled.'
    const reason = booking.closedAs === 'expired' ? '' : ` Reason: ${(booking.cancellationReason ?? '').replace(/^Rejected by the venue: /, '')}`
    return <p className="mt-3 text-[14px] text-muted-warm">{lead}{reason}{refund}</p>
  }
  return text ? <p className="mt-3 text-[14px] text-muted-warm">{text}</p> : null
}

const primaryButton =
  'inline-flex min-h-11 cursor-pointer items-center rounded-xl bg-primary px-4 text-[14px] font-semibold text-white shadow-[0_8px_20px_-10px_rgba(122,23,49,0.6)] transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

const secondaryButton =
  'inline-flex min-h-11 cursor-pointer items-center rounded-xl border border-line px-4 text-[14px] font-semibold text-ink-strong transition-colors hover:border-ink-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

// Cancel with a required reason (REQ-22). Shows what the venue's policy returns; the policy never blocks cancelling.
function CancelDialog({ booking, today, onClose, onCancelled }) {
  const dialog = useRef(null)
  const [reason, setReason] = useState('')
  const [state, setState] = useState({ status: 'idle', error: '' })
  const [shownFor, setShownFor] = useState(null)
  if (booking && shownFor !== booking.bookingId) {
    setShownFor(booking.bookingId)
    setReason('')
    setState({ status: 'idle', error: '' })
  }

  useEffect(() => {
    const element = dialog.current
    if (booking && !element.open) element.showModal()
    if (!booking && element.open) element.close()
  }, [booking])

  const daysBefore = booking ? daysBetween(today, booking.date) : 0
  // Same rule as the server (bookings/pricing.js): a % of the advance, only once the venue has confirmed.
  const advancePaid = booking && booking.status === 'confirmed' ? toPaisa(booking.advanceDue) : 0
  const refund = booking ? refundFor(booking.bookingTerms, advancePaid, daysBefore) : null
  const busy = state.status === 'working'

  async function confirm(event) {
    event.preventDefault()
    if (busy) return
    if (reason.trim().length < 5) {
      setState({ status: 'idle', error: 'Tell the venue why you’re cancelling (at least 5 characters).' })
      document.getElementById('cancel-reason')?.focus()
      return
    }
    setState({ status: 'working', error: '' })
    try {
      const cancelled = await cancelBooking(booking.bookingId, reason)
      onCancelled(cancelled)
    } catch (error) {
      setState({ status: 'idle', error: error instanceof BookingError ? error.message : 'We couldn’t cancel. Check your connection and try again.' })
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="cancel-title"
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onClose()
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-[500px] rounded-3xl bg-white p-0 shadow-[0_24px_64px_-16px_rgba(41,28,31,0.35)] backdrop:bg-ink-strong/45"
    >
      {booking && (
        <form onSubmit={confirm} noValidate className="flex flex-col gap-4 p-6 sm:p-7">
          <h2 id="cancel-title" className="font-heading text-[22px] font-semibold text-ink-strong">
            Cancel this booking?
          </h2>
          <p className="text-[15px] text-ink">
            {booking.eventName} at {booking.venueName}, {formatEventDate(booking.date)}. The slot is released for other customers.
          </p>
          <div className="rounded-2xl bg-blush p-4 text-[15px]">
            <p className="font-semibold text-ink-strong">{policyInfo(booking.bookingTerms).label} cancellation policy</p>
            {advancePaid === 0 ? (
              <p className="mt-1 text-ink">The venue hasn’t confirmed yet, so no advance is due and there’s nothing to refund.</p>
            ) : (
              <p className="mt-1 text-ink">
                Cancelling {daysBefore} day{daysBefore === 1 ? '' : 's'} before the event returns {refund.percent}%: <strong className="tabular-nums">{formatPaisa(refund.paisa, 'Rs.')}</strong> of your {formatPaisa(advancePaid, 'Rs.')} advance.
              </p>
            )}
            <p className="mt-1 text-[13px] text-muted-warm">The venue returns any refund to you directly. MarkieSharkie doesn’t handle payments.</p>
          </div>
          <div>
            <label htmlFor="cancel-reason" className="mb-2 block text-[15px] font-medium text-ink-strong">
              Reason for cancelling
            </label>
            <textarea
              id="cancel-reason"
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              aria-invalid={state.error ? 'true' : undefined}
              aria-describedby={state.error ? 'cancel-error' : undefined}
              className="block w-full resize-y rounded-xl border border-outline-strong px-4 py-3 text-[16px] text-ink-strong hover:border-ink focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-primary aria-[invalid=true]:border-danger"
            />
            {state.error && (
              <p id="cancel-error" role="alert" className="mt-2 text-[14px] text-danger">
                {state.error}
              </p>
            )}
          </div>
          <div className="mt-2 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <button type="button" autoFocus onClick={onClose} disabled={busy} className="min-h-12 cursor-pointer rounded-xl border border-line px-5 text-[15px] font-semibold text-ink-strong hover:border-ink-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              Keep booking
            </button>
            <button type="submit" aria-disabled={busy || undefined} className={`inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl bg-danger px-5 text-[15px] font-semibold text-white hover:bg-danger/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-danger ${busy ? 'cursor-wait opacity-80' : ''}`}>
              {busy && <span aria-hidden="true" className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none" />}
              {busy ? 'Cancelling…' : 'Cancel booking'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  )
}
