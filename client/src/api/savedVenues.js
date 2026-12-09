import { apiFetch } from './http.js'

// Saved venues on the account ([Design], srs-alignment #51; server/openapi.yaml "Profile"). Customer, venue owner and
// decorator; an admin gets 403. Only approved, active venues are listed or can be saved.
//   GET    /api/me/saved-venues            -> { venues: (VenueCard & { savedAt })[] }, newest saved first
//   PUT    /api/me/saved-venues/:venueId   -> 204 (idempotent; 404 when the venue isn't public)
//   DELETE /api/me/saved-venues/:venueId   -> 204 (idempotent)
//   POST   /api/me/saved-venues/merge      -> { venues } after adding { venueIds } (the browser's list, max 200)

export const SAVED_VENUE_ROLES = ['customer', 'venue_owner', 'decorator']
export const MERGE_MAX = 200

export async function listSavedVenues() {
  const { venues } = await apiFetch('/me/saved-venues')
  return venues
}

export function saveVenue(venueId) {
  return apiFetch(`/me/saved-venues/${encodeURIComponent(venueId)}`, { method: 'PUT' })
}

export function unsaveVenue(venueId) {
  return apiFetch(`/me/saved-venues/${encodeURIComponent(venueId)}`, { method: 'DELETE' })
}

export async function mergeSavedVenues(venueIds) {
  const { venues } = await apiFetch('/me/saved-venues/merge', { method: 'POST', body: { venueIds: venueIds.slice(0, MERGE_MAX) } })
  return venues
}
