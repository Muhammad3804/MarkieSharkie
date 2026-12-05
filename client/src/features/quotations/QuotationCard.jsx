import { Link } from 'react-router-dom'
import { EVENT_TYPES } from '../host/options.js'
import { formatEventDate } from '../../lib/format.js'
import { formatAmount } from '../../lib/money.js'
import { QuotationStatusBadge } from './QuotationThread.jsx'

// One negotiation in a list (My quotations, the owner's quotation inbox): who, where, when, the latest amount and
// whether it's this user's turn. The whole card opens the thread.
const EVENT_LABEL = Object.fromEntries(EVENT_TYPES.map((e) => [e.value, e.label]))

export default function QuotationCard({ quotation: q, href }) {
  const owner = q.view === 'venue_owner'
  const last = q.rounds.at(-1)
  const yourTurn = q.status === 'open' && q.turn === q.view
  const bookNow = !owner && q.status === 'accepted'
  return (
    <li>
      <Link to={href} className="block rounded-3xl border border-line bg-white p-5 transition-colors hover:border-ink-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="break-words font-heading text-[18px] font-semibold text-ink-strong">{owner ? q.customer?.name : q.venue.name}</h2>
            <p className="text-[14px] text-ink">
              {owner ? `${q.venue.name} · ` : ''}
              {q.hall?.name ?? 'Whole venue'} · {formatEventDate(q.slot.date)} · {EVENT_LABEL[q.eventType] ?? q.eventType}, {q.guestCount.toLocaleString('en-US')} guests
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(yourTurn || bookNow) && <span className="rounded-full bg-primary px-2.5 py-0.5 text-[12px] font-semibold text-white">{bookNow ? 'Book now' : 'Your turn'}</span>}
            <QuotationStatusBadge status={q.status} />
          </div>
        </div>
        <p className="mt-3 text-[14px] text-muted-warm">
          {q.agreedAmount ? (
            <>
              Agreed <span className="font-semibold tabular-nums text-ink-strong">{formatAmount(q.agreedAmount, 'Rs.')}</span>
            </>
          ) : last ? (
            <>
              Latest offer <span className="font-semibold tabular-nums text-ink-strong">{formatAmount(last.amount, 'Rs.')}</span> by {last.proposedBy === q.view ? 'you' : owner ? 'the customer' : 'the venue'} · {q.rounds.length} {q.rounds.length === 1 ? 'offer' : 'offers'}
            </>
          ) : (
            'No quotation yet'
          )}
        </p>
      </Link>
    </li>
  )
}
