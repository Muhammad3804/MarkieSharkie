import { useId, useState } from 'react'
import { Link } from 'react-router-dom'
import DatePicker from '../../components/ui/DatePicker.jsx'
import {
  QUOTATION_STATUS,
  ROUND_STATUS,
  QuotationError,
  acceptQuotation,
  bookQuotation,
  makeOffer,
  rejectQuotation,
  withdrawQuotation,
} from '../../api/quotations.js'
import { useAuth } from '../auth/authContext.js'
import { EVENT_TYPES } from '../host/options.js'
import { formatEventDate, todayKey } from '../../lib/format.js'
import { formatAmount, toPaisa } from '../../lib/money.js'
import { formatPkMobile } from '../../lib/phone.js'
import { addDays } from '../../lib/days.js'

// EUC-18 for both sides: the request, every round (oldest first) and what this user can do now.
//   owner, nothing quoted yet    -> send a quotation (amount, terms, valid until) or turn the request down
//   the other side's offer waits -> accept, counter (a new amount) or reject
//   my offer waits               -> wait (the customer can withdraw)
//   accepted                     -> the customer books at the agreed price; the owner waits for that
// The server checks all of it again (whose turn, expiry, the slot still free). onChange(quotation) after a change;
// onBooked(booking) after booking.

const EVENT_LABEL = Object.fromEntries(EVENT_TYPES.map((e) => [e.value, e.label]))
const TONES = { info: 'bg-info-bg text-info', success: 'bg-success-bg text-success', muted: 'bg-surface text-ink' }
const AMOUNT = /^\d{1,10}(\.\d{1,2})?$/
const time12 = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
const input =
  'h-11 w-full rounded-xl border border-outline-strong bg-white px-3 text-[16px] text-ink-strong placeholder:text-placeholder focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-primary/30 aria-invalid:border-danger'
const primary =
  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl bg-primary px-5 text-[15px] font-semibold text-white hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary aria-disabled:opacity-60'
const secondary =
  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-outline-strong px-4 text-[15px] font-semibold text-ink-strong hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
const quiet =
  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl px-3 text-[15px] font-medium text-muted-warm underline-offset-4 hover:text-danger hover:underline focus-visible:outline-2 focus-visible:outline-primary'

export function QuotationStatusBadge({ status }) {
  const s = QUOTATION_STATUS[status] ?? { label: status, tone: 'muted' }
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold ${TONES[s.tone]}`}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {s.label}
    </span>
  )
}

export default function QuotationThread({ quotation: q, onChange, onBooked }) {
  const owner = q.view === 'venue_owner'
  const myTurn = q.status === 'open' && q.turn === q.view
  const sideName = (by) => (by === 'venue_owner' ? (owner ? 'You' : q.venue.name) : owner ? q.customer?.name || 'The customer' : 'You')

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
      <div className="flex min-w-0 flex-col gap-4">
        <section aria-label="Request" className="rounded-3xl border border-line bg-white p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="break-words font-heading text-[20px] font-semibold text-ink-strong">
                {owner ? (
                  q.venue.name
                ) : (
                  <Link to={`/venues/${q.venue.id}`} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-primary">
                    {q.venue.name}
                  </Link>
                )}
              </h2>
              <p className="text-[14px] text-ink">
                {q.hall?.name ?? 'Whole venue'} · {q.venue.city}
              </p>
            </div>
            <QuotationStatusBadge status={q.status} />
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-[14px] sm:grid-cols-4">
            <div>
              <dt className="text-muted-warm">Date</dt>
              <dd className="font-medium text-ink-strong">{formatEventDate(q.slot.date)}</dd>
            </div>
            <div>
              <dt className="text-muted-warm">Time</dt>
              <dd className="font-medium text-ink-strong">
                {time12(q.slot.startTime)} – {time12(q.slot.endTime)}
              </dd>
            </div>
            <div>
              <dt className="text-muted-warm">Event</dt>
              <dd className="font-medium text-ink-strong">{EVENT_LABEL[q.eventType] ?? q.eventType}</dd>
            </div>
            <div>
              <dt className="text-muted-warm">Guests</dt>
              <dd className="font-medium text-ink-strong">{q.guestCount.toLocaleString('en-US')}</dd>
            </div>
          </dl>
          <div className="mt-4 grid gap-2 rounded-2xl bg-surface px-4 py-3 text-[14px]">
            {q.menu && (
              <p className="break-words">
                <span className="text-muted-warm">Menu: </span>
                {q.menu.name} ({formatAmount(q.menu.pricePerHead, 'Rs.')} per guest)
                {q.listPrice && (
                  <>
                    {' '}
                    · <span className="text-muted-warm">listed price </span>
                    <span className="font-medium tabular-nums text-ink-strong">{formatAmount(q.listPrice, 'Rs.')}</span>
                  </>
                )}
              </p>
            )}
            {owner && q.customer && (
              <p className="break-words">
                <span className="text-muted-warm">Customer: </span>
                <span className="font-medium text-ink-strong">{q.customer.name}</span>{' '}
                {q.customer.phone && (
                  <a href={`tel:${q.customer.phone}`} className="text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-primary">
                    {formatPkMobile(q.customer.phone)}
                  </a>
                )}
              </p>
            )}
            {q.message && (
              <p className="whitespace-pre-line break-words">
                <span className="text-muted-warm">{owner ? 'Their message: ' : 'Your message: '}</span>“{q.message}”
              </p>
            )}
          </div>
          {!q.slot.free && ['open', 'accepted'].includes(q.status) && (
            <p role="note" className="mt-3 rounded-2xl bg-danger-bg px-4 py-3 text-[14px] text-danger">
              This slot is no longer free: someone else booked or is booking it. {owner ? '' : 'You can request a quotation for another date.'}
            </p>
          )}
        </section>

        <section aria-labelledby="rounds-title" className="rounded-3xl border border-line bg-white p-5 sm:p-6">
          <h2 id="rounds-title" className="font-heading text-[18px] font-semibold text-ink-strong">
            Offers
          </h2>
          {q.rounds.length === 0 ? (
            <p className="mt-2 text-[15px] text-muted-warm">{owner ? 'No quotation sent yet.' : `Waiting for ${q.venue.name} to send a quotation.`}</p>
          ) : (
            <ol className="mt-3 flex flex-col gap-3">
              {q.rounds.map((r) => (
                <li key={r.id} className={`rounded-2xl border px-4 py-3 ${r.status === 'proposed' ? 'border-primary/40 bg-primary/5' : r.status === 'accepted' ? 'border-success/40 bg-success-bg' : 'border-line'}`}>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <p className="text-[14px] text-muted-warm">
                      <span className="font-semibold text-ink-strong">{sideName(r.proposedBy)}</span>
                      {r.round === 1 && r.proposedBy === 'venue_owner' ? ' quoted' : ' offered'} · {ROUND_STATUS[r.status] ?? r.status}
                    </p>
                    <p className="font-heading text-[20px] font-semibold tabular-nums text-ink-strong">{formatAmount(r.amount, 'Rs.')}</p>
                  </div>
                  {r.terms && <p className="mt-1 whitespace-pre-line break-words text-[14px] text-ink">{r.terms}</p>}
                  <p className="mt-1 text-[13px] text-muted-warm">
                    {r.status === 'proposed' ? 'Valid until' : 'Was valid until'} {formatEventDate(r.validUntil)}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <aside aria-label="What you can do" className="rounded-3xl border border-line bg-white p-5 sm:p-6 lg:sticky lg:top-24">
        <Actions q={q} owner={owner} myTurn={myTurn} onChange={onChange} onBooked={onBooked} />
      </aside>
    </div>
  )
}

function Actions({ q, owner, myTurn, onChange, onBooked }) {
  const [mode, setMode] = useState(null) // 'offer' | 'accept' | 'reject' | 'withdraw' | null
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (fn) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await fn()
      setMode(null)
      if (result?.quotation) onChange(result.quotation)
      return result
    } catch (err) {
      setError(err instanceof QuotationError ? err.message : 'Something went wrong. Check your connection and try again.')
      return null
    } finally {
      setBusy(false)
    }
  }
  const current = q.current
  const errorBox = error && (
    <p role="alert" className="rounded-2xl bg-danger-bg px-4 py-3 text-[14px] text-danger">
      {error}
    </p>
  )

  if (q.status === 'booked')
    return (
      <div className="flex flex-col gap-3">
        <h2 className="font-heading text-[18px] font-semibold text-ink-strong">Booked at {formatAmount(q.agreedAmount, 'Rs.')}</h2>
        <p className="text-[15px] text-ink">{owner ? 'The customer booked at the agreed price. Confirm the booking from your inbox.' : 'Your booking request went to the venue at the agreed price. They confirm it from their inbox.'}</p>
        <Link to={owner ? '/owner/bookings' : '/bookings'} className={primary}>
          {owner ? 'Open booking requests' : 'Go to My bookings'}
        </Link>
      </div>
    )
  if (q.status === 'accepted')
    return owner ? (
      <div className="flex flex-col gap-2">
        <h2 className="font-heading text-[18px] font-semibold text-ink-strong">Price agreed: {formatAmount(q.agreedAmount, 'Rs.')}</h2>
        <p className="text-[15px] text-ink">Waiting for the customer to book at this price. The slot isn’t held until they do.</p>
      </div>
    ) : (
      <BookForm q={q} onBooked={onBooked} />
    )
  if (q.status !== 'open')
    return (
      <div className="flex flex-col gap-2">
        <h2 className="font-heading text-[18px] font-semibold text-ink-strong">{QUOTATION_STATUS[q.status]?.label ?? 'Closed'}</h2>
        <p className="text-[15px] text-ink">
          {q.status === 'expired' ? (q.closeReason ?? 'The quotation expired before it was agreed.') : q.status === 'withdrawn' ? `${owner ? 'The customer' : 'You'} withdrew this request.` : `${q.closedBy === q.view ? 'You' : q.closedBy === 'venue_owner' ? q.venue.name : 'The customer'} rejected it.`}
          {q.closeReason && q.status !== 'expired' ? ` Reason: ${q.closeReason}` : ''}
        </p>
        {!owner && (
          <Link to={`/venues/${q.venue.id}`} className={`${secondary} mt-2`}>
            Request a new quotation
          </Link>
        )}
      </div>
    )

  // Open, the other side's turn.
  if (!myTurn)
    return (
      <div className="flex flex-col gap-3">
        <h2 className="font-heading text-[18px] font-semibold text-ink-strong">Waiting for a reply</h2>
        <p className="text-[15px] text-ink">
          {current ? `Your offer of ${formatAmount(current.amount, 'Rs.')} is with ${owner ? 'the customer' : q.venue.name}. It’s valid until ${formatEventDate(current.validUntil)}.` : `${q.venue.name} hasn’t sent a quotation yet. You’ll get a notification when they do.`}
        </p>
        {!owner &&
          (mode === 'withdraw' ? (
            <ReasonForm label="Why are you withdrawing? (optional)" confirm="Withdraw request" busy={busy} onCancel={() => setMode(null)} onSubmit={(reason) => run(() => withdrawQuotation(q.id, reason))} />
          ) : (
            <button type="button" onClick={() => setMode('withdraw')} className={quiet}>
              Withdraw request
            </button>
          ))}
        {errorBox}
      </div>
    )

  // Open, my turn.
  const otherOffer = current ? formatAmount(current.amount, 'Rs.') : null
  return (
    <div className="flex flex-col gap-3">
      <h2 className="font-heading text-[18px] font-semibold text-ink-strong">
        {!current ? 'Send a quotation' : owner ? 'The customer made a counter-offer' : `${q.venue.name} quoted ${otherOffer}`}
      </h2>
      {current && <p className="text-[15px] text-ink">Accept {otherOffer}, offer a different amount, or reject it. Valid until {formatEventDate(current.validUntil)}.</p>}
      {!current && <p className="text-[15px] text-ink">Give your price for this event, what it includes, and how long it’s valid.</p>}

      {mode === 'accept' ? (
        <div className="flex flex-col gap-2 rounded-2xl bg-surface p-4">
          <p className="text-[15px] font-medium text-ink-strong">Accept {otherOffer}?</p>
          <p className="text-[13px] text-muted-warm">{owner ? 'The customer can then book at this price.' : 'Then book it at this price. The slot isn’t held until you do.'}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" aria-disabled={busy || undefined} onClick={() => run(() => acceptQuotation(q.id))} className={primary}>
              {busy ? 'Accepting…' : 'Yes, accept'}
            </button>
            <button type="button" onClick={() => setMode(null)} className={secondary}>
              Cancel
            </button>
          </div>
        </div>
      ) : mode === 'reject' ? (
        <ReasonForm label={current ? 'Why are you rejecting it? (optional)' : 'Why can’t you take it? (optional, the customer sees this)'} confirm={current ? 'Reject' : 'Turn down request'} busy={busy} onCancel={() => setMode(null)} onSubmit={(reason) => run(() => rejectQuotation(q.id, reason))} />
      ) : mode === 'offer' || !current ? (
        <OfferForm q={q} owner={owner} busy={busy} first={!current} onCancel={current ? () => setMode(null) : null} onSubmit={(form) => run(() => makeOffer(q.id, form))} />
      ) : null}

      {mode === null && current && (
        <div className="flex flex-col gap-2">
          <button type="button" onClick={() => setMode('accept')} className={primary}>
            Accept {otherOffer}
          </button>
          <button type="button" onClick={() => setMode('offer')} className={secondary}>
            Make a counter-offer
          </button>
          <button type="button" onClick={() => setMode('reject')} className={quiet}>
            Reject
          </button>
        </div>
      )}
      {mode === null && !current && (
        <button type="button" onClick={() => setMode('reject')} className={quiet}>
          Turn down this request
        </button>
      )}
      {errorBox}
    </div>
  )
}

function OfferForm({ q, owner, busy, first, onCancel, onSubmit }) {
  const id = useId()
  const today = todayKey()
  const defaultUntil = [addDays(today, 7), q.slot.date].sort()[0]
  const [form, setForm] = useState({ amount: '', terms: '', validUntil: defaultUntil })
  const [errors, setErrors] = useState({})
  const set = (patch) => {
    setForm((f) => ({ ...f, ...patch }))
    setErrors({})
  }
  function submit(event) {
    event.preventDefault()
    const amount = form.amount.trim().replace(/,/g, '')
    const found = {}
    if (!AMOUNT.test(amount) || toPaisa(amount) <= 0) found.amount = 'Enter the amount in rupees, like 450000.'
    if (owner && !form.validUntil) found.validUntil = 'Say how long this price is valid.'
    else if (owner && form.validUntil < today) found.validUntil = 'The date can’t be in the past.'
    else if (owner && form.validUntil > q.slot.date) found.validUntil = 'It can’t stay valid after the event date.'
    setErrors(found)
    if (Object.keys(found).length) return
    onSubmit({ amount, terms: form.terms, validUntil: owner ? form.validUntil : undefined })
  }
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-amount`} className="text-[14px] font-semibold text-ink-strong">
          {first ? 'Your price (Rs.)' : 'Your offer (Rs.)'}
        </label>
        <input id={`${id}-amount`} inputMode="decimal" autoComplete="off" value={form.amount} onChange={(e) => set({ amount: e.target.value })} placeholder="450000" aria-invalid={Boolean(errors.amount) || undefined} aria-describedby={`${id}-amount-note`} className={`${input} tabular-nums`} />
        <p id={`${id}-amount-note`} role={errors.amount ? 'alert' : undefined} className={`text-[13px] ${errors.amount ? 'text-danger' : 'text-muted-warm'}`}>
          {errors.amount || (q.listPrice ? `Listed price for this menu and guest count: ${formatAmount(q.listPrice, 'Rs.')}` : 'The total for the event.')}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-terms`} className="text-[14px] font-semibold text-ink-strong">
          {owner ? 'What it includes, terms' : 'Note'} <span className="font-normal text-muted-warm">(optional)</span>
        </label>
        <textarea id={`${id}-terms`} rows={3} maxLength={2000} value={form.terms} onChange={(e) => set({ terms: e.target.value })} placeholder={owner ? 'Menu, stage decor, parking, generator backup. Tax extra.' : 'Could you include the stage decor at this price?'} className="w-full rounded-xl border border-outline-strong px-3 py-2.5 text-[16px] text-ink-strong placeholder:text-placeholder focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-primary/30" />
      </div>
      {owner ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-until`} className="text-[14px] font-semibold text-ink-strong">
            Valid until
          </label>
          <DatePicker id={`${id}-until`} min={today} max={q.slot.date} value={form.validUntil} onChange={(e) => set({ validUntil: e.target.value })} aria-invalid={Boolean(errors.validUntil) || undefined} aria-describedby={`${id}-until-note`} className={input} />
          <p id={`${id}-until-note`} role={errors.validUntil ? 'alert' : undefined} className={`text-[13px] ${errors.validUntil ? 'text-danger' : 'text-muted-warm'}`}>
            {errors.validUntil || 'After this date the quotation expires if the customer hasn’t replied.'}
          </p>
        </div>
      ) : (
        <p className="text-[13px] text-muted-warm">Your offer stays open for 7 days (or until the event, if sooner).</p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" aria-disabled={busy || undefined} className={primary}>
          {busy ? 'Sending…' : first ? 'Send quotation' : 'Send offer'}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className={secondary}>
            Cancel
          </button>
        )}
      </div>
    </form>
  )
}

function ReasonForm({ label, confirm, busy, onCancel, onSubmit }) {
  const id = useId()
  const [reason, setReason] = useState('')
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit(reason)
      }}
      className="flex flex-col gap-2 rounded-2xl bg-surface p-4"
    >
      <label htmlFor={id} className="text-[14px] font-semibold text-ink-strong">
        {label}
      </label>
      <textarea id={id} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className="w-full rounded-xl border border-outline-strong bg-white px-3 py-2 text-[16px] text-ink-strong focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-primary/30" />
      <div className="flex flex-wrap gap-2">
        <button type="submit" aria-disabled={busy || undefined} className={`${primary} bg-danger hover:bg-danger/90`}>
          {busy ? 'Saving…' : confirm}
        </button>
        <button type="button" onClick={onCancel} className={secondary}>
          Cancel
        </button>
      </div>
    </form>
  )
}

// After acceptance: the details a booking needs (event name, host), then one request books it at the agreed price.
function BookForm({ q, onBooked }) {
  const id = useId()
  const { user } = useAuth()
  const [form, setForm] = useState({ eventName: '', hostName: user?.name ?? '', hostPhone: user?.phone ? formatPkMobile(user.phone) : '', specialRequests: '' })
  const [errors, setErrors] = useState({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (patch) => {
    setForm((f) => ({ ...f, ...patch }))
    setErrors({})
  }
  async function submit(event) {
    event.preventDefault()
    if (busy) return
    const found = {}
    if (form.eventName.trim().length < 3) found.eventName = 'Give your event a name, like “Ali & Sara’s Walima”.'
    if (form.hostName.trim().length < 2) found.hostName = 'Enter the host’s name.'
    if (!form.hostPhone.trim()) found.hostPhone = 'Enter a Pakistani mobile number like 0300-1234567.'
    setErrors(found)
    if (Object.keys(found).length) return
    setBusy(true)
    setError('')
    try {
      const { booking } = await bookQuotation(q.id, form)
      onBooked(booking)
    } catch (err) {
      setBusy(false)
      if (err instanceof QuotationError && err.field) setErrors({ [err.field]: err.message })
      else setError(err instanceof QuotationError ? err.message : 'We couldn’t book it. Check your connection and try again.')
    }
  }
  const field = (name, label, props = {}) => (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={`${id}-${name}`} className="text-[14px] font-semibold text-ink-strong">
        {label}
      </label>
      <input id={`${id}-${name}`} value={form[name]} onChange={(e) => set({ [name]: e.target.value })} aria-invalid={Boolean(errors[name]) || undefined} aria-describedby={`${id}-${name}-note`} className={input} {...props} />
      <p id={`${id}-${name}-note`} role={errors[name] ? 'alert' : undefined} className="text-[13px] text-danger empty:hidden">
        {errors[name] || ''}
      </p>
    </div>
  )
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      <h2 className="font-heading text-[18px] font-semibold text-ink-strong">Price agreed: {formatAmount(q.agreedAmount, 'Rs.')}</h2>
      <p className="text-[15px] text-ink">Book it at this price. The venue then confirms your booking as usual.</p>
      {field('eventName', 'Event name', { maxLength: 80, placeholder: 'Ali & Sara’s Walima' })}
      {field('hostName', 'Host name', { maxLength: 60, autoComplete: 'name' })}
      {field('hostPhone', 'Host phone', { inputMode: 'tel', autoComplete: 'tel', placeholder: '0300-1234567' })}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-requests`} className="text-[14px] font-semibold text-ink-strong">
          Special requests <span className="font-normal text-muted-warm">(optional)</span>
        </label>
        <textarea id={`${id}-requests`} rows={2} maxLength={300} value={form.specialRequests} onChange={(e) => set({ specialRequests: e.target.value })} className="w-full rounded-xl border border-outline-strong px-3 py-2.5 text-[16px] text-ink-strong focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-primary/30" />
      </div>
      {error && (
        <p role="alert" className="rounded-2xl bg-danger-bg px-4 py-3 text-[14px] text-danger">
          {error}
        </p>
      )}
      <button type="submit" aria-disabled={busy || undefined} className={primary}>
        {busy ? 'Booking…' : `Book at ${formatAmount(q.agreedAmount, 'Rs.')}`}
      </button>
      <p className="text-[13px] text-muted-warm">No payment now. You pay the advance to the venue directly once they confirm.</p>
    </form>
  )
}
