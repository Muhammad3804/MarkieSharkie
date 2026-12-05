import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { listMyQuotations, listOwnerQuotations } from '../api/quotations.js'
import Button from '../components/ui/Button.jsx'
import QuotationCard from '../features/quotations/QuotationCard.jsx'
import { useRefreshOnNotice } from '../features/notifications/useRefreshOnNotice.js'

// /quotations (customer) and /owner/quotations (venue owner): EUC-18 negotiations, newest activity first. The tab and
// page live in the URL. Re-reads live on a quotation notification and when the tab comes back into view.
const CUSTOMER_TABS = [
  { value: 'open', label: 'In progress' },
  { value: 'closed', label: 'Closed' },
  { value: 'all', label: 'All' },
]
const OWNER_TABS = [
  { value: 'needs_reply', label: 'Needs your reply' },
  { value: 'waiting', label: 'Waiting on customer' },
  { value: 'closed', label: 'Closed' },
  { value: 'all', label: 'All' },
]
const TYPES = ['quotation']

export default function Quotations({ owner = false }) {
  const tabs = owner ? OWNER_TABS : CUSTOMER_TABS
  const [params, setParams] = useSearchParams()
  const tab = tabs.some((t) => t.value === params.get('tab')) ? params.get('tab') : tabs[0].value
  const page = Math.max(1, Number(params.get('page')) || 1)
  const key = `${owner}|${tab}|${page}`
  const [result, setResult] = useState({ key: null, status: 'loading', data: null })
  const [attempt, setAttempt] = useState(0)
  const reload = useCallback(() => setAttempt((n) => n + 1), [])
  useRefreshOnNotice(TYPES, reload)

  useEffect(() => {
    let cancelled = false
    ;(owner ? listOwnerQuotations({ tab, page }) : listMyQuotations({ status: tab, page }))
      .then((data) => !cancelled && setResult({ key, status: 'ready', data }))
      .catch(() => !cancelled && setResult({ key, status: 'error', data: null }))
    return () => {
      cancelled = true
    }
  }, [owner, tab, page, key, attempt])
  useEffect(() => {
    const onVisible = () => document.visibilityState === 'visible' && reload()
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [reload])

  const set = (patch) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (!v || (k === 'tab' && v === tabs[0].value) || (k === 'page' && v === 1)) next.delete(k)
      else next.set(k, String(v))
    }
    if (!('page' in patch)) next.delete('page')
    setParams(next, { replace: true })
  }
  const status = result.key === key ? result.status : 'loading'
  const data = result.key === key ? result.data : null
  const rows = data?.data ?? []

  return (
    <main id="main" className="mx-auto w-full max-w-[1040px] px-4 pb-20 pt-8 sm:px-6 sm:pt-12">
      <title>Quotations | MarkieSharkie</title>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 data-page-heading tabIndex={-1} className="font-heading text-[28px] font-semibold leading-tight text-ink-strong outline-none sm:text-[34px]">
            Quotations
          </h1>
          <p className="mt-1 max-w-[60ch] text-[15px] text-muted-warm">
            {owner ? 'Customers asking for your price. Quote, counter, accept or turn a request down.' : 'Prices you asked venues for. Accept, counter or reject their quotations, then book at the agreed price.'}
          </p>
        </div>
        {owner ? (
          <Button to="/owner/bookings" variant="outline" className="min-h-11 px-5">
            Bookings
          </Button>
        ) : (
          <Button to="/explore" variant="outline" className="min-h-11 px-5">
            Find a venue
          </Button>
        )}
      </div>

      <nav aria-label="Quotation status" className="-mx-1 mt-6 flex max-w-full flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.value}
            type="button"
            aria-current={t.value === tab ? 'page' : undefined}
            onClick={() => set({ tab: t.value })}
            className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-4 text-[14px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${t.value === tab ? 'border-primary bg-primary/5 text-primary' : 'border-line text-ink-strong hover:bg-surface'}`}
          >
            {t.label}
            {data?.counts && <span className="rounded-full bg-surface px-2 text-[12px] tabular-nums text-ink">{data.counts[t.value]}</span>}
          </button>
        ))}
      </nav>

      {status === 'loading' && (
        <div aria-busy="true" aria-label="Loading quotations" className="mt-6 grid gap-4">
          {[0, 1].map((i) => (
            <div key={i} className="h-32 animate-pulse rounded-3xl bg-surface motion-reduce:animate-none" />
          ))}
        </div>
      )}
      {status === 'error' && (
        <div role="alert" className="mt-6 rounded-2xl border border-line bg-white p-6">
          <p className="text-[16px] font-semibold text-ink-strong">We couldn’t load your quotations.</p>
          <Button onClick={reload} className="mt-4 min-h-11 px-5">
            Try again
          </Button>
        </div>
      )}
      {status === 'ready' && rows.length === 0 && (
        <div className="mt-6 rounded-2xl border border-dashed border-outline-strong px-5 py-10 text-center">
          <p className="text-[17px] font-semibold text-ink-strong">{owner ? 'Nothing here' : 'No quotations yet'}</p>
          <p className="mx-auto mt-1 max-w-[50ch] text-[14px] text-muted-warm">
            {owner ? 'When a customer asks for your price, the request shows up here.' : 'On a venue’s page, pick a date, hall and guests, then press Request a quotation.'}
          </p>
        </div>
      )}
      {status === 'ready' && rows.length > 0 && (
        <>
          <ul className="mt-6 grid gap-4">
            {rows.map((q) => (
              <QuotationCard key={q.id} quotation={q} href={owner ? `/owner/quotations/${q.id}` : `/quotations/${q.id}`} />
            ))}
          </ul>
          {data.pageCount > 1 && (
            <nav aria-label="Pages" className="mt-6 flex items-center justify-between gap-3 text-[14px]">
              <Button variant="outline" disabled={page <= 1} onClick={() => set({ page: page - 1 })} className="min-h-11 px-4 disabled:opacity-40">
                Previous
              </Button>
              <span className="text-muted-warm">
                Page {page} of {data.pageCount}
              </span>
              <Button variant="outline" disabled={page >= data.pageCount} onClick={() => set({ page: page + 1 })} className="min-h-11 px-4 disabled:opacity-40">
                Next
              </Button>
            </nav>
          )}
        </>
      )}
    </main>
  )
}
