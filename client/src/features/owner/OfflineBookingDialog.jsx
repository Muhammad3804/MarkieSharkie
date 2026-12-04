import { useEffect, useId, useRef, useState } from 'react'
import { BookingError, logOfflineBooking } from '../../api/bookings.js'
import { EVENT_TYPES } from '../host/options.js'
import { formatEventDate } from '../../lib/format.js'
import { normalizePkMobile } from '../../lib/phone.js'

// EUC-17 Log Offline Booking (REQ-23): a booking the owner took by phone or in person. The slot comes from the
// calendar; the owner enters the client's name, phone, event type and guest count (plus optional event name, agreed
// amount and notes). The server checks the slot is still free (step 6); if it was taken meanwhile (6.1) the dialog
// says so and lists other free slots to pick instead. onSaved(booking) after a success; onPickSlot(slotId) switches.
const EMPTY = { clientName: '', clientPhone: '', eventType: '', guestCount: '', eventName: '', totalAmount: '', notes: '' }
const time12 = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

function check(form, hall) {
  const errors = {}
  if (form.clientName.trim().length < 2) errors.clientName = 'Enter the client’s name.'
  if (!normalizePkMobile(form.clientPhone)) errors.clientPhone = 'Enter a Pakistani mobile number, like 0321-7654321.'
  if (!form.eventType) errors.eventType = 'Pick the type of event.'
  const guests = Number(form.guestCount)
  if (!Number.isInteger(guests) || guests < 1) errors.guestCount = 'Enter the number of guests.'
  else if (hall && guests > hall.capacity) errors.guestCount = `${hall.name} holds up to ${hall.capacity.toLocaleString('en-US')} guests.`
  if (form.eventName.trim() && form.eventName.trim().length < 3) errors.eventName = 'Use at least 3 characters, or leave it empty.'
  if (form.totalAmount.trim() && !/^\d{1,10}(\.\d{1,2})?$/.test(form.totalAmount.trim().replace(/,/g, ''))) errors.totalAmount = 'Enter the amount in rupees, like 250000.'
  return errors
}

export default function OfflineBookingDialog({ target, onClose, onSaved, onPickSlot }) {
  // target: { slot, hall } or null
  const ref = useRef(null)
  const id = useId()
  const [form, setForm] = useState(EMPTY)
  const [errors, setErrors] = useState({})
  // The server's refusal, for the slot it was about: picking another slot (6.1) hides it without clearing the form.
  const [failure, setFailure] = useState(null) // { slotId, message, alternatives }
  const [busy, setBusy] = useState(false)
  const open = Boolean(target)
  const slotId = target?.slot.slotId
  const current = failure && slotId && failure.slotId === slotId ? failure : null
  const error = current?.message ?? ''
  const alternatives = current?.alternatives ?? null

  useEffect(() => {
    const dialog = ref.current
    if (open && !dialog.open) {
      setForm(EMPTY)
      setErrors({})
      setFailure(null)
      setBusy(false)
      dialog.showModal()
      dialog.querySelector('input')?.focus()
    } else if (!open && dialog.open) dialog.close()
  }, [open])

  const change = (key) => (event) => {
    setForm((f) => ({ ...f, [key]: event.target.value }))
    if (errors[key]) setErrors((e) => ({ ...e, [key]: '' }))
  }

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    const problems = check(form, target.hall)
    setErrors(problems)
    if (Object.keys(problems).length) {
      ref.current.querySelector('[aria-invalid="true"]')?.focus()
      return
    }
    setBusy(true)
    setFailure(null)
    try {
      const booking = await logOfflineBooking({ ...form, slotId: target.slot.slotId })
      onSaved(booking)
    } catch (err) {
      setBusy(false)
      if (err instanceof BookingError && err.code === 'VALIDATION' && err.details && typeof err.details === 'object') setErrors(err.details)
      setFailure({
        slotId,
        message: err instanceof BookingError ? err.message : 'We couldn’t save it. Check your connection and try again.',
        alternatives: err instanceof BookingError && err.code === 'SLOT_TAKEN' ? (err.details ?? { dates: [], halls: [] }) : null,
      })
    }
  }

  const field = 'w-full rounded-xl border border-outline-strong bg-white px-3 py-2.5 text-[15px] text-ink-strong placeholder:text-placeholder focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-primary/30 aria-invalid:border-danger'
  const label = 'text-[14px] font-semibold text-ink-strong'
  const input = (key, text, props = {}, hint = '') => (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={`${id}-${key}`} className={label}>
        {text}
      </label>
      <input id={`${id}-${key}`} value={form[key]} onChange={change(key)} aria-invalid={Boolean(errors[key])} aria-describedby={`${id}-${key}-note`} className={field} {...props} />
      <p id={`${id}-${key}-note`} role={errors[key] ? 'alert' : undefined} className={`text-[13px] ${errors[key] ? 'text-danger' : 'text-muted-warm'}`}>
        {errors[key] || hint}
      </p>
    </div>
  )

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
      {target && (
        <form onSubmit={submit} noValidate className="flex flex-col gap-4 p-6">
          <div>
            <h2 id={`${id}-title`} className="font-heading text-[20px] font-semibold text-ink-strong">
              Log an offline booking
            </h2>
            <p className="mt-1 text-[14px] text-muted-warm">
              For a booking you took by phone or in person. It’s saved as confirmed and the slot shows as booked to customers straight away.
            </p>
          </div>
          <p className="rounded-2xl bg-surface px-4 py-3 text-[14px] text-ink-strong">
            <span className="font-semibold">{formatEventDate(target.slot.date)}</span>
            <br />
            {target.hall.name} · {time12(target.slot.startTime)} – {time12(target.slot.endTime)}
          </p>

          <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
            {input('clientName', 'Client’s name', { autoComplete: 'off', maxLength: 60 })}
            {input('clientPhone', 'Client’s mobile', { type: 'tel', inputMode: 'tel', autoComplete: 'off', placeholder: '0321-7654321' }, 'Only you can see it.')}
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={`${id}-eventType`} className={label}>
                Event type
              </label>
              <select id={`${id}-eventType`} value={form.eventType} onChange={change('eventType')} aria-invalid={Boolean(errors.eventType)} aria-describedby={`${id}-eventType-note`} className={`${field} h-[46px] cursor-pointer`}>
                <option value="">Choose…</option>
                {EVENT_TYPES.map((e) => (
                  <option key={e.value} value={e.value}>
                    {e.label}
                  </option>
                ))}
              </select>
              <p id={`${id}-eventType-note`} role={errors.eventType ? 'alert' : undefined} className="text-[13px] text-danger">
                {errors.eventType || ''}
              </p>
            </div>
            {input('guestCount', 'Guests', { type: 'number', inputMode: 'numeric', min: 1, max: target.hall.capacity }, `Up to ${target.hall.capacity.toLocaleString('en-US')} in ${target.hall.name}.`)}
            {input('eventName', 'Event name (optional)', { maxLength: 80, placeholder: 'Bilal’s Barat' })}
            {input('totalAmount', 'Agreed total in Rs. (optional)', { inputMode: 'decimal', placeholder: '450000' }, 'Recorded only; no payment is taken.')}
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-notes`} className={label}>
              Notes (optional)
            </label>
            <textarea id={`${id}-notes`} rows={3} maxLength={500} value={form.notes} onChange={change('notes')} className={field} placeholder="Advance paid in cash, stage on the left…" />
          </div>

          {error && (
            <div role="alert" className="rounded-2xl bg-danger-bg px-4 py-3 text-[14px] text-danger">
              <p>{error}</p>
              {alternatives && (alternatives.dates?.length > 0 || alternatives.halls?.length > 0) && (
                <div className="mt-2 text-ink-strong">
                  <p className="font-semibold">Free instead:</p>
                  <ul className="mt-1 flex flex-wrap gap-2">
                    {(alternatives.halls ?? []).map((h) => (
                      <li key={h.hallId}>
                        <button type="button" onClick={() => onPickSlot({ hallId: h.hallId, date: target.slot.date, startTime: target.slot.startTime })} className="min-h-11 rounded-full border border-outline-strong bg-white px-3 text-[13px] hover:bg-surface focus-visible:outline-2 focus-visible:outline-primary">
                          {h.name}, same time
                        </button>
                      </li>
                    ))}
                    {(alternatives.dates ?? []).map((day) => (
                      <li key={day}>
                        <button type="button" onClick={() => onPickSlot({ hallId: target.hall.hallId, date: day, startTime: target.slot.startTime })} className="min-h-11 rounded-full border border-outline-strong bg-white px-3 text-[13px] hover:bg-surface focus-visible:outline-2 focus-visible:outline-primary">
                          {formatEventDate(day)}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => !busy && onClose()} aria-disabled={busy || undefined} className="h-11 rounded-[12px] border border-outline-strong px-5 text-[15px] font-medium text-ink-strong hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              Cancel
            </button>
            <button type="submit" aria-disabled={busy || undefined} className="h-11 rounded-[12px] bg-primary px-5 text-[15px] font-semibold text-white hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary aria-disabled:opacity-60">
              {busy ? 'Saving…' : 'Save booking'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  )
}
