import { useEffect, useId, useState } from 'react'
import { METHOD, PAYMENT_TYPE_LABEL, listPayments } from '../../api/payments.js'
import { formatEventDate } from '../../lib/format.js'
import { formatAmount, formatPaisa, toPaisa } from '../../lib/money.js'
import { canRecordPayment } from './rules.js'

// EUC-19 step 5 / REQ-26: a booking's payments on its card, for the customer (My bookings) and the venue owner
// (the booking inbox). The totals come with the booking (amountPaid, balanceDue); the history loads when opened
// and again whenever the totals change (a payment recorded or voided, also live via the customer's notification).
// The owner also gets Record payment and Void (the dialogs live on the page).

export default function PaymentsPanel({ booking: b, owner = false, onRecord, onVoid }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [history, setHistory] = useState({ key: null, status: 'idle', payments: [] })
  const key = `${b.bookingId}|${b.amountPaid}|${b.balanceDue}`

  useEffect(() => {
    if (!open) return undefined
    let cancelled = false
    listPayments(b.bookingId)
      .then(({ payments }) => !cancelled && setHistory({ key, status: 'ready', payments }))
      .catch(() => !cancelled && setHistory({ key, status: 'error', payments: [] }))
    return () => {
      cancelled = true
    }
  }, [open, key, b.bookingId])

  const total = toPaisa(b.totalAmount)
  const paid = toPaisa(b.amountPaid ?? '0')
  const balance = toPaisa(b.balanceDue ?? b.totalAmount)
  const percent = total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0
  const fullyPaid = total > 0 && balance <= 0
  const status = history.key === key ? history.status : open ? 'loading' : 'idle'
  const payments = history.key === key ? history.payments : []

  return (
    <section aria-labelledby={`${id}-title`} className="mt-3 rounded-2xl border border-line px-4 py-3 text-[14px]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h4 id={`${id}-title`} className="font-semibold text-ink-strong">
          Payments
        </h4>
        <p className="tabular-nums text-ink">
          Paid <span className="font-semibold text-ink-strong">{formatAmount(b.amountPaid ?? '0', 'Rs.')}</span> of {formatAmount(b.totalAmount, 'Rs.')}
        </p>
      </div>
      <div aria-hidden="true" className="mt-2 h-2 overflow-hidden rounded-full bg-surface">
        <div className={`h-full rounded-full ${fullyPaid ? 'bg-success' : 'bg-primary'}`} style={{ width: `${percent}%` }} />
      </div>
      <p className={`mt-2 font-medium ${fullyPaid ? 'text-success' : 'text-ink-strong'}`}>
        {fullyPaid ? 'Fully paid' : `Balance due: ${formatAmount(b.balanceDue ?? b.totalAmount, 'Rs.')}`}
        {!fullyPaid && toPaisa(b.advanceDue ?? '0') > toPaisa(b.advanceAmount ?? '0') && (
          <span className="font-normal text-muted-warm"> · advance still due {formatPaisa(toPaisa(b.advanceDue) - toPaisa(b.advanceAmount ?? '0'), 'Rs.')}</span>
        )}
      </p>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          onClick={() => setOpen((o) => !o)}
          className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl px-1 text-[14px] font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-primary"
        >
          <span aria-hidden="true" className={`inline-block transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`}>
            ›
          </span>
          {open ? 'Hide payment history' : 'Payment history'}
        </button>
        {owner && canRecordPayment(b) && (
          <button type="button" onClick={onRecord} className="ml-auto inline-flex min-h-11 cursor-pointer items-center rounded-xl border border-primary px-4 text-[14px] font-semibold text-primary hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            Record payment
          </button>
        )}
      </div>

      <div id={`${id}-list`} hidden={!open}>
        {status === 'loading' && <p className="py-2 text-muted-warm" aria-busy="true">Loading payments…</p>}
        {status === 'error' && <p role="alert" className="py-2 text-danger">We couldn’t load the payments. Close and open this again.</p>}
        {status === 'ready' && payments.length === 0 && (
          <p className="py-2 text-muted-warm">{owner ? 'No payments recorded yet. Record the advance when the customer pays you.' : 'No payments recorded yet. The venue records each payment you make to them.'}</p>
        )}
        {status === 'ready' && payments.length > 0 && (
          <ul className="mt-1 divide-y divide-line">
            {payments.map((p) => (
              <PaymentRow key={p.id} payment={p} owner={owner} onVoid={() => onVoid?.(p)} />
            ))}
          </ul>
        )}
        <p className="mt-2 text-[13px] text-muted-warm">
          {owner ? 'Record payments the customer made to you. MarkieSharkie only keeps the record; no money moves through it.' : 'Pay the venue directly. They record each payment here. MarkieSharkie never takes payments.'}
        </p>
      </div>
    </section>
  )
}

function PaymentRow({ payment: p, owner, onVoid }) {
  const voided = p.status === 'void'
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2.5">
      <div className="min-w-0">
        <p className={`font-medium ${voided ? 'text-muted-warm line-through' : 'text-ink-strong'}`}>
          {PAYMENT_TYPE_LABEL[p.type]} · {METHOD[p.method]?.label ?? p.method}
        </p>
        <p className="break-words text-[13px] text-muted-warm">
          {formatEventDate(p.paidOn)}
          {p.reference && ` · ${METHOD[p.method]?.reference ?? 'Ref'} ${p.reference}`}
          {owner && p.recordedBy && ` · recorded by ${p.recordedBy}`}
        </p>
        {voided && (
          <p className="break-words text-[13px] text-danger">
            Voided{p.void?.reason ? `: ${p.void.reason}` : ''}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2">
        <span className={`font-semibold tabular-nums ${voided ? 'text-muted-warm line-through' : 'text-ink-strong'}`}>
          {voided && <span className="sr-only">Voided, </span>}
          {formatAmount(p.amount, 'Rs.')}
        </span>
        {owner && !voided && (
          <button type="button" onClick={onVoid} className="min-h-11 cursor-pointer rounded-lg px-2 text-[13px] font-medium text-muted-warm underline-offset-4 hover:text-danger hover:underline focus-visible:outline-2 focus-visible:outline-primary">
            Void<span className="sr-only"> the {formatAmount(p.amount, 'Rs.')} payment of {formatEventDate(p.paidOn)}</span>
          </button>
        )}
      </div>
    </li>
  )
}
