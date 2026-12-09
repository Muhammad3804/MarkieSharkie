import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { getAuthSnapshot, subscribeAuth } from '../../api/auth.js'
import { listSavedVenues, mergeSavedVenues, SAVED_VENUE_ROLES, saveVenue, unsaveVenue } from '../../api/savedVenues.js'

// Saved venues: the hearts on venue cards, the venue page's Save button and the /saved page all read this store.
//
// Signed in (customer, venue owner, decorator): the list lives on the account (api/savedVenues.js, srs-alignment #51),
// so it follows the person to every device. On login, whatever was saved in this browser while signed out is merged
// into the account and then cleared here. A heart click updates the screen at once and the server right after; if
// the server refuses, the list is re-read from the server. Other tabs hear of changes over a BroadcastChannel.
//
// Signed out (and admins, who don't save): localStorage, per browser, synced across tabs through the `storage` event.
// If the account can't be reached at login (offline, or an older API without the route), the browser list is kept
// and used until the next login. Storage can be blocked (private mode), so every read and write is guarded.

const STORAGE_KEY = 'markiesharkie:wishlist'
const listeners = new Set()

// mode: 'local' (browser list) | 'syncing' (logging in, merge in flight; shows the browser list) | 'account'
let state = { mode: 'local', ids: readLocal(), userId: null }
let generation = 0 // bumped on every login / logout, so a late answer for an earlier session is ignored
let queue = Promise.resolve() // server writes go one at a time, in click order

function readLocal() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    return new Set(Array.isArray(value) ? value.filter((id) => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}

function writeLocal(ids) {
  try {
    if (ids.size) localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids]))
    else localStorage.removeItem(STORAGE_KEY)
  } catch (error) {
    console.warn('[wishlist] could not save to localStorage', error)
  }
}

function setState(next) {
  state = { ...state, ...next }
  for (const listener of listeners) listener()
}

// Oldest first, like the browser list, so the hooks below can show newest first by reversing.
const idsOfCards = (cards) => new Set([...cards].reverse().map((card) => card.id))

// --- Session changes ----------------------------------------------------------------------------------------------

const eligible = (user) => Boolean(user && SAVED_VENUE_ROLES.includes(user.role))

async function startAccount(userId) {
  const mine = ++generation
  setState({ mode: 'syncing', userId, ids: readLocal() })
  try {
    const local = [...readLocal()]
    let cards = local.length ? await mergeSavedVenues(local) : await listSavedVenues()
    if (mine !== generation) return
    // Hearts clicked while the merge was in flight went to the browser list: send those too.
    const late = [...readLocal()].filter((id) => !local.includes(id))
    if (late.length) cards = await mergeSavedVenues(late)
    if (mine !== generation) return
    writeLocal(new Set()) // now on the account
    setState({ mode: 'account', ids: idsOfCards(cards) })
  } catch (error) {
    if (mine !== generation) return
    console.warn('[wishlist] saved venues not synced to the account; using this browser’s list', error)
    setState({ mode: 'local', userId: null, ids: readLocal() })
  }
}

function startLocal() {
  generation++
  setState({ mode: 'local', userId: null, ids: readLocal() })
}

let watchedUserId = null
function onAuth() {
  const { ready, user } = getAuthSnapshot()
  if (!ready && !user) return // the page-load session restore hasn't finished: keep showing the browser list
  const userId = eligible(user) ? user.id : null
  if (userId === watchedUserId) return
  watchedUserId = userId
  if (userId) startAccount(userId)
  else startLocal()
}
subscribeAuth(onAuth)
onAuth()

// Re-reads the account list (another tab changed it, or a write failed).
async function refreshAccount() {
  if (state.mode !== 'account') return
  const mine = generation
  try {
    const cards = await listSavedVenues()
    if (mine === generation) setState({ ids: idsOfCards(cards) })
  } catch (error) {
    console.warn('[wishlist] could not re-read saved venues', error)
  }
}

// --- Other tabs ---------------------------------------------------------------------------------------------------

const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('markiesharkie:wishlist')
channel?.addEventListener('message', ({ data }) => {
  if (data?.type === 'changed' && data.userId === state.userId) refreshAccount()
})

function onStorage(event) {
  if (state.mode === 'account') return
  if (event.key === STORAGE_KEY || event.key === null) setState({ ids: readLocal() })
}

function subscribe(listener) {
  // First subscriber: re-read, since another tab may have changed the browser list while nothing was listening.
  if (listeners.size === 0) {
    if (state.mode === 'local') state = { ...state, ids: readLocal() }
    window.addEventListener('storage', onStorage)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) window.removeEventListener('storage', onStorage)
  }
}

// --- Changes ------------------------------------------------------------------------------------------------------

function sendToAccount(write) {
  const mine = generation
  const { userId } = state
  queue = queue
    .then(write)
    .then(() => channel?.postMessage({ type: 'changed', userId }))
    .catch((error) => {
      console.warn('[wishlist] could not update saved venues on the account', error)
      if (mine === generation) refreshAccount()
    })
}

export function toggleWishlist(venueId) {
  const ids = new Set(state.ids)
  const saving = !ids.has(venueId)
  if (saving) ids.add(venueId)
  else ids.delete(venueId)
  setState({ ids })
  if (state.mode === 'account') sendToAccount(() => (saving ? saveVenue(venueId) : unsaveVenue(venueId)))
  else writeLocal(ids)
}

export function removeFromWishlist(venueIds) {
  const ids = new Set(state.ids)
  for (const id of venueIds) ids.delete(id)
  setState({ ids })
  if (state.mode === 'account') sendToAccount(() => Promise.all(venueIds.map((id) => unsaveVenue(id))))
  else writeLocal(ids)
}

// --- Hooks --------------------------------------------------------------------------------------------------------

// true when the venue is saved. Returns a boolean so only that card re-renders on a change.
export function useIsWishlisted(venueId) {
  const getSnapshot = useCallback(() => state.ids.has(venueId), [venueId])
  return useSyncExternalStore(subscribe, getSnapshot, () => false)
}

// Every saved venue id, most recently saved first. The snapshot is the Set itself (replaced on every change), so
// components re-render only when the list changes.
const getIds = () => state.ids
const EMPTY = new Set()
export function useWishlistIds() {
  const ids = useSyncExternalStore(subscribe, getIds, () => EMPTY)
  return useMemo(() => [...ids].reverse(), [ids])
}

// 'local' | 'syncing' | 'account', for the /saved page's wording and data source.
const getMode = () => state.mode
export function useWishlistMode() {
  return useSyncExternalStore(subscribe, getMode, () => 'local')
}
