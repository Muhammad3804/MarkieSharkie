import { CARD_COLUMNS, toCardRow } from '../venues/repository.js'

// [Design] saved venues (srs-alignment #51). SQL only; `db` is the pool or a transaction client. A venue counts as
// public exactly as in the venues module: approved, active, and its owner neither suspended nor deleted.

const PUBLIC_VENUE = `v.approval_status = 'approved' AND v.is_active
  AND EXISTS (SELECT 1 FROM users ou WHERE ou.user_id = v.owner_id AND ou.is_active AND ou.deleted_at IS NULL)`

// The user's saved venues that are public right now, as card rows, newest saved first.
const LIST_SQL = `SELECT ${CARD_COLUMNS}, s.saved_at
  FROM saved_venues s
  JOIN venues v ON v.venue_id = s.venue_id
 WHERE s.user_id = $1 AND ${PUBLIC_VENUE}
 ORDER BY s.saved_at DESC, v.venue_id`

export async function listSavedCards(db, userId) {
  const { rows } = await db.query(LIST_SQL, [userId])
  return rows.map((row) => ({ ...toCardRow(row), savedAt: row.saved_at }))
}

// Saves the venues of `venueIds` that are public; already saved ones keep their saved_at. Returns how many of the
// ids are public (saved now or before), so the caller can tell "not public" from "already saved".
const SAVE_SQL = `WITH public_ids AS (
  SELECT v.venue_id FROM venues v WHERE v.venue_id = ANY ($2::uuid[]) AND ${PUBLIC_VENUE}
), inserted AS (
  INSERT INTO saved_venues (user_id, venue_id)
  SELECT $1, venue_id FROM public_ids
  ON CONFLICT (user_id, venue_id) DO NOTHING
)
SELECT count(*)::int AS public_count FROM public_ids`

export async function saveVenues(db, userId, venueIds) {
  const { rows } = await db.query(SAVE_SQL, [userId, venueIds])
  return rows[0].public_count
}

export async function unsaveVenue(db, userId, venueId) {
  await db.query('DELETE FROM saved_venues WHERE user_id = $1 AND venue_id = $2', [userId, venueId])
}
