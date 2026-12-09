import { useEffect, useRef, useState } from 'react'
import { listSavedVenues } from '../api/savedVenues.js'
import { getVenueById } from '../api/venues.js'
import Button from '../components/ui/Button.jsx'
import VenueCard from '../features/venues/VenueCard.jsx'
import { removeFromWishlist, useWishlistIds, useWishlistMode } from '../features/wishlist/wishlist.js'

// /saved: every venue saved with a heart (venue cards) or the venue page's Save button, newest first.
// Signed in, the list is the account's (GET /api/me/saved-venues gives the cards in one request; srs-alignment #51).
// Signed out, it is this browser's list and each venue loads from GET /api/venues/:id, which only returns approved,
// active venues, so one taken down since shows up as "no longer listed" with a Remove button.
// Un-saving a card here (its heart) takes it off the page straight away.
export default function SavedVenues() {
  const ids = useWishlistIds()
  const mode = useWishlistMode()
  const account = mode === 'account'
  const { cards, retry } = useVenueCards(ids, account)

  const ready = ids.filter((id) => cards[id]?.status === 'ready').map((id) => cards[id].venue)
  const gone = ids.filter((id) => cards[id]?.status === 'gone')
  const failed = ids.filter((id) => cards[id]?.status === 'error')
  const loading = mode === 'syncing' ? [] : ids.filter((id) => !cards[id])

  return (
    <main id="main" className="page-container pb-20 pt-8 sm:pt-12">
      <title>Saved venues | MarkieSharkie</title>
      <h1 className="font-heading text-[28px] font-semibold leading-tight text-ink-strong sm:text-[34px]">Saved venues</h1>
      <p className="mt-1 text-[15px] text-muted-warm">
        {ids.length === 0
          ? 'Venues you save show up here.'
          : `${ids.length} saved ${ids.length === 1 ? 'venue' : 'venues'}${account ? ' on your account' : ' on this device. Log in to keep them on your account'}.`}
      </p>

      {mode === 'syncing' && (
        <div aria-busy="true" aria-label="Loading your saved venues" className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-[420px] animate-pulse rounded-[30px] bg-surface motion-reduce:animate-none" />
          ))}
        </div>
      )}

      {mode !== 'syncing' && ids.length === 0 && (
        <div className="mt-8 rounded-2xl border border-dashed border-outline-strong px-5 py-10 text-center">
          <p className="text-[16px] font-semibold text-ink-strong">No saved venues yet</p>
          <p className="mx-auto mt-1 max-w-[46ch] text-[14px] text-muted-warm">Tap the heart on a venue card, or Save on a venue page, to keep it here for later.</p>
          <Button to="/explore" className="mt-4 min-h-11 px-5">
            Explore venues
          </Button>
        </div>
      )}

      {failed.length > 0 && (
        <div role="alert" className="mt-6 flex flex-wrap items-center gap-3 rounded-xl bg-surface px-4 py-3 text-[14px] text-ink-strong">
          We couldn’t load {failed.length === 1 ? 'one of your saved venues' : `${failed.length} of your saved venues`}.
          <button type="button" onClick={retry} className="min-h-11 cursor-pointer font-semibold text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-primary">
            Try again
          </button>
        </div>
      )}

      {gone.length > 0 && (
        <div className="mt-6 flex flex-wrap items-center gap-3 rounded-xl bg-surface px-4 py-3 text-[14px] text-ink-strong">
          {gone.length === 1 ? 'One saved venue is' : `${gone.length} saved venues are`} no longer listed on MarkieSharkie.
          <button type="button" onClick={() => removeFromWishlist(gone)} className="min-h-11 cursor-pointer font-semibold text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-primary">
            Remove {gone.length === 1 ? 'it' : 'them'}
          </button>
        </div>
      )}

      {mode !== 'syncing' && (ready.length > 0 || loading.length > 0) && (
        <ul className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3" aria-busy={loading.length > 0 || undefined}>
          {ready.map((venue) => (
            <li key={venue.id} className="flex">
              <VenueCard venue={venue} fluid />
            </li>
          ))}
          {loading.map((id) => (
            <li key={id} aria-hidden="true" className="h-[420px] animate-pulse rounded-[30px] bg-surface motion-reduce:animate-none" />
          ))}
        </ul>
      )}
    </main>
  )
}

// id -> { status: 'ready', venue } | { status: 'gone' } | { status: 'error' }; no entry = still loading. Plus retry().
// Account: one GET for the whole list, again whenever an id shows up that the last answer didn't have (saved in
// another tab). Browser list: one GET /venues/:id per id, each asked for once.
function useVenueCards(ids, account) {
  const [cards, setCards] = useState({})
  const [attempt, setAttempt] = useState(0)
  const requested = useRef(new Set())
  const requestedFor = useRef(account)
  const [cardsFor, setCardsFor] = useState(account)

  // Switching between the browser list and the account (login / logout) starts over.
  if (cardsFor !== account) {
    setCardsFor(account)
    setCards({})
  }

  useEffect(() => {
    if (requestedFor.current !== account) {
      requestedFor.current = account
      requested.current = new Set()
    }
    const missing = ids.filter((id) => !requested.current.has(id))
    if (!missing.length) return
    missing.forEach((id) => requested.current.add(id))
    if (account) {
      listSavedVenues()
        .then((venues) => {
          const found = Object.fromEntries(venues.map((venue) => [venue.id, { status: 'ready', venue }]))
          venues.forEach((venue) => requested.current.add(venue.id))
          // Asked for but not on the account list: no longer public.
          setCards((m) => ({ ...m, ...Object.fromEntries(missing.map((id) => [id, found[id] ?? { status: 'gone' }])), ...found }))
        })
        .catch(() => {
          missing.forEach((id) => requested.current.delete(id))
          setCards((m) => ({ ...m, ...Object.fromEntries(missing.map((id) => [id, { status: 'error' }])) }))
        })
      return
    }
    for (const id of missing) {
      getVenueById(id)
        .then((venue) => setCards((m) => ({ ...m, [id]: venue ? { status: 'ready', venue } : { status: 'gone' } })))
        .catch(() => {
          requested.current.delete(id)
          setCards((m) => ({ ...m, [id]: { status: 'error' } }))
        })
    }
  }, [ids, account, attempt])

  const retry = () => {
    setCards((m) => Object.fromEntries(Object.entries(m).filter(([, entry]) => entry.status !== 'error')))
    setAttempt((n) => n + 1)
  }
  return { cards, retry }
}
