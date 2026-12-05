import { useEffect, useId, useRef, useState } from 'react'
import { QuotationError, requestQuotation } from '../../api/quotations.js'
import { EVENT_TYPES } from '../host/options.js'
import { slotPreset } from '../../lib/booking.js'
import { formatEventDate } from '../../lib/format.js'

// EUC-18 steps 1-2: the customer asks the venue for a price for the date, hall, time, guests and menu picked on the
// venue page, plus the event type and a message. Step 3 (the owner is notified) happens on the server.
// request: { slotId, hall, date, slot, guests, menu } or null. onSent(quotation) after a success.

export default function RequestQuoteDialog({ venue, request, onClose, onSent }) {
  const ref = useRef(null)
  const id = useId()
  const [eventType, setEventType] = useState('')
  const [message, setMessage] = useState('')
  const [errors, setErrors] = useState({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [shownFor, setShownFor] = useState(null)
  const open = Boolean(request)
  if (request && shownFor !== request.slotId) {
    setShownFor(request.slotId)
    setEventType(venue.supportedEvents?.[0] ?? '')
    setMessage('')
    setErrors({})
    setError('')
    setBusy(false)
  }
  if (!request && shownFor) setShownFor(null)

  useEffect(() => {
    const dialog = ref.current
    if (open && !dialog.open) {
      dialog.showModal()
      dialog.querySelector('select')?.focus()
    } else if (!open && dialog.open) dialog.close()
  }, [open])

  const events = EVENT_TYPES.filter((e) => !venue.supportedEvents?.length || venue.supportedEvents.includes(e.value))

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    if (!eventType) {
      setErrors({ eventType: 'Pick the type of event.' })
      return
    }
    setBusy(true)
    setError('')
    try {
      const { quotation } = await requestQuotation({
        slotId: request.slotId,
        eventType,
        guestCount: request.guests,
        menuPackageId: request.menu?.menuId || null,
        message,
      })
      onSent(quotation)
    } catch (err) {
      setBusy(false)
      if (err instanceof QuotationError && err.field && err.field !== 'slotId') setErrors({ [err.field]: err.message })
      else setError(err instanceof QuotationError ? err.message : 'We couldn’t send your request. Check your connection and try again.')
    }
  }

  const slot = request ? slotPreset(request.slot) : null
  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onClose()
      }}
      onClick={(event) => event.target === ref.current && !busy && onClose()}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-[20px] bg-white p-0 text-ink shadow-panel backdrop:bg-ink-strong/40"
    >
      {request && (
        <form onSubmit={submit} noValidate className="flex flex-col gap-4 p-6">
          <div>
            <h2 id={`${id}-title`} className="font-heading text-[20px] font-semibold text-ink-strong">
              Request a quotation
            </h2>
            <p className="mt-1 text-[14px] text-muted-warm">Ask {venue.name} for their best price. They reply with an amount, what it includes and how long it’s valid. You can accept, reject or make a counter-offer.</p>
          </div>

          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-2xl bg-surface px-4 py-3 text-[14px]">
            <div>
              <dt className="text-[12px] text-muted-warm">Date</dt>
              <dd className="font-medium text-ink-strong">{formatEventDate(request.date)}</dd>
            </div>
            <div>
              <dt className="text-[12px] text-muted-warm">Time</dt>
              <dd className="font-medium text-ink-strong">
                {slot.label}, {slot.time}
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-muted-warm">Hall</dt>
              <dd className="font-medium text-ink-strong">{request.hall.name}</dd>
            </div>
            <div>
              <dt className="text-[12px] text-muted-warm">Guests</dt>
              <dd className="font-medium text-ink-strong">{request.guests.toLocaleString('en-US')}</dd>
            </div>
            {request.menu?.menuId && (
              <div className="col-span-2">
                <dt className="text-[12px] text-muted-warm">Menu</dt>
                <dd className="font-medium text-ink-strong">{request.menu.name}</dd>
              </div>
            )}
          </dl>
          <p className="-mt-2 text-[12px] text-muted-warm">To change these, close this and adjust them on the venue page.</p>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-event`} className="text-[14px] font-semibold text-ink-strong">
              Type of event
            </label>
            <select
              id={`${id}-event`}
              value={eventType}
              onChange={(e) => {
                setEventType(e.target.value)
                setErrors({})
              }}
              aria-invalid={Boolean(errors.eventType) || undefined}
              aria-describedby={`${id}-event-note`}
              className="h-11 cursor-pointer rounded-xl border border-outline-strong bg-white px-3 text-[16px] text-ink-strong focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-primary/30 aria-invalid:border-danger"
            >
              <option value="" disabled>
                Choose one
              </option>
              {events.map((e) => (
                <option key={e.value} value={e.value}>
                  {e.label}
                </option>
              ))}
            </select>
            <p id={`${id}-event-note`} role={errors.eventType ? 'alert' : undefined} className="text-[13px] text-danger empty:hidden">
              {errors.eventType || errors.guestCount || errors.menuPackageId || ''}
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-message`} className="text-[14px] font-semibold text-ink-strong">
              Message to the venue <span className="font-normal text-muted-warm">(optional)</span>
            </label>
            <textarea
              id={`${id}-message`}
              rows={4}
              maxLength={1000}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              aria-describedby={`${id}-message-note`}
              placeholder="Decor, stage, separate seating, your budget…"
              className="w-full rounded-xl border border-outline-strong px-3 py-2.5 text-[16px] text-ink-strong placeholder:text-placeholder focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-primary/30"
            />
            <p id={`${id}-message-note`} className="text-[13px] text-muted-warm">
              {message.trim().length}/1000
            </p>
          </div>

          {error && (
            <p role="alert" className="rounded-2xl bg-danger-bg px-4 py-3 text-[14px] text-danger">
              {error}
            </p>
          )}
          <p className="text-[13px] text-muted-warm">The slot isn’t reserved while you negotiate. Someone else can still book it.</p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => !busy && onClose()} aria-disabled={busy || undefined} className="h-11 rounded-[12px] border border-outline-strong px-5 text-[15px] font-medium text-ink-strong hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              Cancel
            </button>
            <button type="submit" aria-disabled={busy || undefined} className="h-11 rounded-[12px] bg-primary px-5 text-[15px] font-semibold text-white hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary aria-disabled:opacity-60">
              {busy ? 'Sending…' : 'Send request'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  )
}
