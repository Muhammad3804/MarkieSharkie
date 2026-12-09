import { useSyncExternalStore } from 'react'

// The last Explore address (filters, sort, page, map) in this tab, so the venue page's back arrow returns to the same
// page of the same search instead of page 1. (The navbar's Explore link always opens a fresh search, page 1.) sessionStorage: per tab, gone when it closes. Storage can be blocked, so reads and writes are
// guarded and it then lasts for this page load.
const KEY = 'markiesharkie:last-explore'
const listeners = new Set()
let current = read()

function read() {
  try {
    const value = sessionStorage.getItem(KEY)
    return value?.startsWith('/explore') ? value : null
  } catch {
    return null
  }
}

// Explore calls this with its pathname + search on every change.
export function rememberExplore(href) {
  if (href === current) return
  current = href
  try {
    sessionStorage.setItem(KEY, href)
  } catch {
    // storage blocked: remembered for this page load only
  }
  for (const listener of listeners) listener()
}

function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// The remembered Explore href, or null when Explore hasn't been opened in this tab.
export function useLastExplore() {
  return useSyncExternalStore(subscribe, () => current, () => null)
}
