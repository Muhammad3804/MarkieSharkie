import { pool } from '../../db/pool.js'
import { notFoundError } from '../../lib/AppError.js'
import { toCard } from '../venues/mappers.js'
import * as repo from './repository.js'

// [Design] saved venues per account (srs-alignment #51). The user id always comes from the verified token, so a user
// only ever reads or changes their own list.

const notPublic = () => notFoundError('This venue isn’t available. It may have been removed or not approved yet.')

export async function list(userId, { origin }) {
  const cards = await repo.listSavedCards(pool, userId)
  return { venues: cards.map((c) => ({ ...toCard(c, origin), savedAt: c.savedAt })) }
}

// Idempotent: saving a saved venue again is fine. 404 when the venue isn't public.
export async function save(userId, venueId) {
  if ((await repo.saveVenues(pool, userId, [venueId])) === 0) throw notPublic()
}

// Idempotent: removing one that isn't saved is fine.
export async function unsave(userId, venueId) {
  await repo.unsaveVenue(pool, userId, venueId)
}

// After login the client sends the venues saved in the browser while signed out. Non-public ids are skipped.
// Returns the whole list, like GET.
export async function merge(userId, venueIds, { origin }) {
  if (venueIds.length) await repo.saveVenues(pool, userId, [...new Set(venueIds)])
  return list(userId, { origin })
}
