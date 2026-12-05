import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { getQuotation } from '../api/quotations.js'
import Button from '../components/ui/Button.jsx'
import QuotationThread from '../features/quotations/QuotationThread.jsx'
import { useRefreshOnNotice } from '../features/notifications/useRefreshOnNotice.js'

// /quotations/:id (customer) and /owner/quotations/:id (venue owner): one negotiation (EUC-18 steps 4-8). The other
// side's replies show live (the page re-reads on a quotation notification) and when the tab comes back into view.
const TYPES = ['quotation']

export default function QuotationDetail({ owner = false }) {
  const { id } = useParams()
  const navigate = useNavigate()
  const [state, setState] = useState({ id: null, status: 'loading', quotation: null })
  const [attempt, setAttempt] = useState(0)
  const reload = useCallback(() => setAttempt((n) => n + 1), [])
  useRefreshOnNotice(TYPES, reload)

  useEffect(() => {
    let cancelled = false
    getQuotation(id)
      .then(({ quotation }) => !cancelled && setState({ id, status: 'ready', quotation }))
      .catch(() => !cancelled && setState((s) => (s.id === id && s.quotation ? s : { id, status: 'error', quotation: null })))
    return () => {
      cancelled = true
    }
  }, [id, attempt])
  useEffect(() => {
    const onVisible = () => document.visibilityState === 'visible' && reload()
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [reload])

  const status = state.id === id ? state.status : 'loading'
  const q = state.id === id ? state.quotation : null
  const back = owner ? '/owner/quotations' : '/quotations'
  return (
    <main id="main" className="mx-auto w-full max-w-[1120px] px-4 pb-20 pt-8 sm:px-6 sm:pt-12">
      <title>Quotation | MarkieSharkie</title>
      <Link to={back} className="text-[14px] font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-primary">
        ← All quotations
      </Link>
      <h1 data-page-heading tabIndex={-1} className="mt-3 font-heading text-[28px] font-semibold leading-tight text-ink-strong outline-none sm:text-[34px]">
        {q ? (owner ? `Quotation for ${q.customer?.name ?? 'a customer'}` : `Quotation from ${q.venue.name}`) : 'Quotation'}
      </h1>
      {status === 'loading' && <div aria-busy="true" aria-label="Loading the quotation" className="mt-6 h-72 animate-pulse rounded-3xl bg-surface motion-reduce:animate-none" />}
      {status === 'error' && (
        <div role="alert" className="mt-6 rounded-2xl border border-line bg-white p-6">
          <p className="text-[16px] font-semibold text-ink-strong">We couldn’t load this quotation.</p>
          <p className="mt-1 text-[15px] text-muted-warm">It may not exist, or it belongs to another account.</p>
          <Button onClick={reload} className="mt-4 min-h-11 px-5">
            Try again
          </Button>
        </div>
      )}
      {status === 'ready' && q && (
        <div className="mt-6">
          <QuotationThread
            quotation={q}
            onChange={(next) => setState({ id, status: 'ready', quotation: next })}
            onBooked={() => navigate('/bookings', { state: { notice: 'Booked at the agreed price. The venue confirms it from their inbox.' } })}
          />
        </div>
      )}
    </main>
  )
}
