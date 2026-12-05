import { useEffect, useId, useRef, useState } from 'react'
import { METHOD, PAYMENT_METHODS, PaymentError, recordPayment } from '../../api/payments.js'
import { bookingReference } from '../../lib/booking.js'
import { formatEventDate, todayKey } from '../../lib/format.js'
import { formatAmount, formatPaisa, paisaToAmount, toPaisa } from '../../lib/money.js'

// EUC-19 steps 1-3: the venue owner records a payment the customer made to them outside the platform: amount, type
// (advance or balance), method, reference and date. Checked here for quick feedback and again by the server, which
// refuses more than the balance (3.1) with the booking row locked. onSaved({ payment, summary }) after a success.
// Records only: there is no card field and no money moves.

const AMOUNT = /^\d{1,10}(\.\d{1,2})?$/

function initialForm(b) {
  const advanceLeft = toPaisa(b.advanceDue ?? '0') - toPaisa(b.advanceAmount ?? '0')
  const balance = toPaisa(b.balanceDue ?? b.totalAmount)
  const type = advanceLeft > 0 ? 'advance' : 'balance'
  const suggested = Math.min(type === 'advance' ? advanceLeft : balance, balance)
  return {
    amount: suggested > 0 ? paisaToAmount(suggested).replace(/\.00$/, '') : '',
    type,
    method: 'jazzcash',
    reference: '',
    paidOn: todayKey(),
  }
}

function check(form, balancePaisa, today) {
  const errors = {}
  const amount = form.amount.trim().replace(/,/g, '')
  if (!AMOUNT.test(amount)) errors.amount = 'Enter the amount in rupees, like 50000.'
  else if (toPaisa(amount) <= 0) errors.amount = 'Enter an amount greater than 0.'
  else if (toPaisa(amount) > balancePaisa)
    errors.amount = `That’s more than the balance due of ${formatPaisa(balancePaisa, 'Rs.')}.`
  if (form.method !== 'cash' && !form.reference.trim()) errors.reference = 'Add the transaction ID, receipt or cheque number.'
  if (!form.paidOn) errors.paidOn = 'Enter the date it was paid.'
  else if (form.paidOn > today) errors.paidOn = 'The payment date can’t be in the future.'
  return errors
}

export default function RecordPaymentDialog({ booking, onClose, onSaved }) {
  const ref = useRef(null)
  const id = useId()
  const [form, setForm] = useState(null)
  const [errors, setErrors] = useState({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [shownFor, setShownFor] = useState(null)
  const open = Boolean(booking)
  if (booking && shownFor !== booking.bookingId) {
    setShownFor(booking.bookingId)
    setForm(initialForm(booking))
    setErrors({})
    setError('')
    setBusy(false)
  }
  if (!booking && shownFor) setShownFor(null)

  useEffect(() => {
    const dialog = ref.current
    if (open && !dialog.open) {
      dialog.showModal()
      dialog.querySelector('input[name=amount]')?.focus()
    } else if (!open && dialog.open) dialog.close()
  }, [open])

  const today = todayKey()
  const balance = booking ? toPaisa(booking.balanceDue ?? booking.totalAmount) : 0
  const advanceLeft = booking ? toPaisa(booking.advanceDue ?? '0') - toPaisa(booking.advanceAmount ?? '0') : 0
  const set = (patch) => {
    setForm((f) => ({ ...f, ...patch }))
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !(k in patch))))
  }

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    const found = check(form, balance, today)
    setErrors(found)
    const first = Object.keys(found)[0]
    if (first) {
      ref.current.querySelector(`[name=${first}]`)?.focus()
      return
    }
    setBusy(true)
    setError('')
    try {
      onSaved(await recordPayment(booking.bookingId, form))
    } catch (err) {
      setBusy(false)
      if (err instanceof PaymentError && err.field) setErrors({ [err.field]: err.message })
      else setError(err instanceof PaymentError ? err.message : 'We couldn’t save the payment. Check your connection and try again.')
    }
  }

  const field = (name) => ({
    name,
    id: `${id}-${name}`,
    'aria-invalid': Boolean(errors[name]) || undefined,
    'aria-describedby': `${id}-${name}-note`,
  })
  const note = (name, hint = '') => (
    <p id={`${id}-${name}-note`} role={errors[name] ? 'alert' : undefined} className={`text-[13px] ${errors[name] ? 'text-danger' : 'text-muted-warm'} empty:hidden`}>
      {errors[name] || hint}
    </p>
  )
  const input =
    'h-11 w-full rounded-xl border border-outline-strong bg-white px-3 text-[16px] text-ink-strong placeholder:text-placeholder focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-primary/30 aria-invalid:border-danger'
  const method = form ? METHOD[form.method] : null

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
      {booking && form && (
        <form onSubmit={submit} noValidate className="flex flex-col gap-4 p-6">
          <div>
            <h2 id={`${id}-title`} className="font-heading text-[20px] font-semibold text-ink-strong">
              Record a payment
            </h2>
            <p className="mt-1 text-[14px] text-muted-warm">
              {booking.eventName || 'Booking'} · {formatEventDate(booking.date)} · Ref {bookingReference(booking.bookingId)}
            </p>
          </div>

          <dl className="grid grid-cols-3 gap-2 rounded-2xl bg-surface px-4 py-3 text-[13px]">
            <div>
              <dt className="text-muted-warm">Total</dt>
              <dd className="font-semibold tabular-nums text-ink-strong">{formatAmount(booking.totalAmount, 'Rs.')}</dd>
            </div>
            <div>
              <dt className="text-muted-warm">Paid</dt>
              <dd className="font-semibold tabular-nums text-ink-strong">{formatAmount(booking.amountPaid ?? '0', 'Rs.')}</dd>
            </div>
            <div>
              <dt className="text-muted-warm">Balance</dt>
              <dd className="font-semibold tabular-nums text-ink-strong">{formatPaisa(balance, 'Rs.')}</dd>
            </div>
          </dl>

          <fieldset>
            <legend className="mb-1.5 text-[14px] font-semibold text-ink-strong">Payment type</legend>
            <div className="grid grid-cols-2 gap-2">
              {[
                ['advance', 'Advance', advanceLeft > 0 ? `${formatPaisa(advanceLeft, 'Rs.')} still due` : 'Advance received'],
                ['balance', 'Balance', 'The rest of the total'],
              ].map(([value, label, hint]) => (
                <label key={value} className="flex min-h-11 cursor-pointer flex-col rounded-xl border border-outline-strong px-3 py-2 has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary">
                  <span className="flex items-center gap-2 text-[15px] font-medium text-ink-strong">
                    <input type="radio" name="type" value={value} checked={form.type === value} onChange={() => set({ type: value })} className="accent-primary" />
                    {label}
                  </span>
                  <span className="pl-6 text-[12px] text-muted-warm">{hint}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-amount`} className="text-[14px] font-semibold text-ink-strong">
              Amount (Rs.)
            </label>
            <input {...field('amount')} type="text" inputMode="decimal" autoComplete="off" value={form.amount} onChange={(e) => set({ amount: e.target.value })} placeholder="50000" className={`${input} tabular-nums`} />
            {note('amount', `At most ${formatPaisa(balance, 'Rs.')}, the balance due.`)}
            <div className="flex flex-wrap gap-2">
              {advanceLeft > 0 && advanceLeft < balance && (
                <button type="button" onClick={() => set({ amount: paisaToAmount(advanceLeft).replace(/\.00$/, ''), type: 'advance' })} className="min-h-9 cursor-pointer rounded-full border border-line px-3 text-[13px] font-medium text-ink-strong hover:border-ink-strong focus-visible:outline-2 focus-visible:outline-primary">
                  Advance due {formatPaisa(advanceLeft, 'Rs.')}
                </button>
              )}
              <button type="button" onClick={() => set({ amount: paisaToAmount(balance).replace(/\.00$/, ''), ...(advanceLeft > 0 ? {} : { type: 'balance' }) })} className="min-h-9 cursor-pointer rounded-full border border-line px-3 text-[13px] font-medium text-ink-strong hover:border-ink-strong focus-visible:outline-2 focus-visible:outline-primary">
                Full balance {formatPaisa(balance, 'Rs.')}
              </button>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-method`} className="text-[14px] font-semibold text-ink-strong">
                Paid by
              </label>
              <select {...field('method')} value={form.method} onChange={(e) => set({ method: e.target.value, reference: form.reference })} className={`${input} cursor-pointer`}>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
              {note('method')}
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-paidOn`} className="text-[14px] font-semibold text-ink-strong">
                Date paid
              </label>
              <input {...field('paidOn')} type="date" max={today} value={form.paidOn} onChange={(e) => set({ paidOn: e.target.value })} className={input} />
              {note('paidOn')}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-reference`} className="text-[14px] font-semibold text-ink-strong">
              {method.reference} {form.method === 'cash' && <span className="font-normal text-muted-warm">(optional)</span>}
            </label>
            <input {...field('reference')} type="text" maxLength={60} autoComplete="off" value={form.reference} onChange={(e) => set({ reference: e.target.value })} placeholder={form.method === 'cash' ? 'e.g. R-1042' : form.method === 'cheque' ? 'e.g. 00451287' : 'e.g. 81234567890'} className={input} />
            {note('reference')}
          </div>

          {error && (
            <p role="alert" className="rounded-2xl bg-danger-bg px-4 py-3 text-[14px] text-danger">
              {error}
            </p>
          )}
          <p className="text-[13px] text-muted-warm">
            This only records a payment the customer already made to you. No money moves through MarkieSharkie.
            {booking.source === 'offline' ? '' : ' The customer is notified.'}
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => !busy && onClose()} aria-disabled={busy || undefined} className="h-11 rounded-[12px] border border-outline-strong px-5 text-[15px] font-medium text-ink-strong hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              Cancel
            </button>
            <button type="submit" aria-disabled={busy || undefined} className="h-11 rounded-[12px] bg-primary px-5 text-[15px] font-semibold text-white hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary aria-disabled:opacity-60">
              {busy ? 'Saving…' : 'Save payment'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  )
}
