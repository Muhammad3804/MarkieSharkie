// SQL for EUC-18 Negotiate Quotation (REQ-24). Raw pg, $n params only. A negotiation is a quotation_requests row;
// each priced offer is a quotations row (round 1, 2, ...; previous_quotation_id links them). Dates are calendar days
// in Pakistan.

const TODAY = `(now() AT TIME ZONE 'Asia/Karachi')::date`

// Whose turn it is: the side that did NOT make the round waiting for an answer; the owner while nothing is quoted yet.
const REQUEST_COLUMNS = `
  r.request_id, r.customer_id, r.venue_id, r.slot_id, r.event_type, r.guest_count, r.menu_package_id, r.message,
  r.status, r.closed_by, r.close_reason, r.booking_id, r.created_at, r.updated_at, r.closed_at,
  v.name AS venue_name, v.city AS venue_city, v.owner_id, v.advance_percent,
  h.hall_id, h.name AS hall_name, h.capacity AS hall_capacity,
  to_char(s.date, 'YYYY-MM-DD') AS event_date, to_char(s.start_time, 'HH24:MI') AS start_time,
  to_char(s.end_time, 'HH24:MI') AS end_time, s.status AS slot_status,
  (s.status = 'available' OR (s.status = 'held' AND s.held_until <= now())) AS slot_free,
  m.name AS menu_name, m.price_per_head AS menu_price_per_head, m.min_guests AS menu_min_guests,
  u.name AS customer_name, u.phone AS customer_phone, u.email AS customer_email,
  (SELECT i.image_url FROM venue_images i WHERE i.venue_id = v.venue_id AND i.is_published
    ORDER BY i.is_cover DESC, i.sort_order LIMIT 1) AS cover_url,
  live.proposed_by AS live_by,
  CASE WHEN r.status <> 'open' THEN NULL
       WHEN live.proposed_by = 'venue_owner' THEN 'customer'
       ELSE 'venue_owner' END AS turn,
  (SELECT count(*) FROM quotations q WHERE q.request_id = r.request_id)::int AS round_count`

const REQUEST_FROM = `
  FROM quotation_requests r
  JOIN venues v ON v.venue_id = r.venue_id
  JOIN time_slots s ON s.slot_id = r.slot_id
  LEFT JOIN halls h ON h.hall_id = s.hall_id
  LEFT JOIN menu_packages m ON m.menu_id = r.menu_package_id
  JOIN users u ON u.user_id = r.customer_id
  LEFT JOIN LATERAL (SELECT q.proposed_by FROM quotations q
                      WHERE q.request_id = r.request_id AND q.status = 'proposed') live ON true`

const FIND_REQUEST_SQL = `SELECT ${REQUEST_COLUMNS} ${REQUEST_FROM} WHERE r.request_id = $1`

const LIST_CUSTOMER_SQL = `SELECT ${REQUEST_COLUMNS}, count(*) OVER ()::int AS total ${REQUEST_FROM}
  WHERE r.customer_id = $1
    AND CASE $2::text WHEN 'open' THEN r.status IN ('open', 'accepted')
                      WHEN 'closed' THEN r.status NOT IN ('open', 'accepted')
                      ELSE true END
  ORDER BY (r.status IN ('open', 'accepted')) DESC, r.updated_at DESC
  LIMIT $3 OFFSET $4`

// Owner tabs: needs_reply (their turn), waiting (the customer's turn, or agreed and not booked yet), closed.
const OWNER_TAB = `CASE $3::text
    WHEN 'needs_reply' THEN r.status = 'open' AND COALESCE(live.proposed_by, 'customer') = 'customer'
    WHEN 'waiting' THEN (r.status = 'open' AND live.proposed_by = 'venue_owner') OR r.status = 'accepted'
    WHEN 'closed' THEN r.status IN ('rejected', 'expired', 'withdrawn', 'booked')
    ELSE true END`

const LIST_OWNER_SQL = `SELECT ${REQUEST_COLUMNS}, count(*) OVER ()::int AS total ${REQUEST_FROM}
  WHERE v.owner_id = $1 AND ($2::uuid IS NULL OR r.venue_id = $2) AND ${OWNER_TAB}
  ORDER BY CASE WHEN r.status = 'open' THEN s.date END ASC NULLS LAST, r.updated_at DESC
  LIMIT $4 OFFSET $5`

const OWNER_COUNTS_SQL = `
  SELECT count(*) FILTER (WHERE r.status = 'open' AND COALESCE(live.proposed_by, 'customer') = 'customer')::int
           AS needs_reply,
         count(*) FILTER (WHERE (r.status = 'open' AND live.proposed_by = 'venue_owner') OR r.status = 'accepted')::int
           AS waiting,
         count(*) FILTER (WHERE r.status IN ('rejected', 'expired', 'withdrawn', 'booked'))::int AS closed,
         count(*)::int AS "all"
    FROM quotation_requests r JOIN venues v ON v.venue_id = r.venue_id
    LEFT JOIN LATERAL (SELECT q.proposed_by FROM quotations q
                        WHERE q.request_id = r.request_id AND q.status = 'proposed') live ON true
   WHERE v.owner_id = $1`

const ROUNDS_SQL = `
  SELECT quotation_id, request_id, round, amount, terms, to_char(valid_until, 'YYYY-MM-DD') AS valid_until, status,
         proposed_by, created_at, booking_id, previous_quotation_id
    FROM quotations WHERE request_id = ANY ($1::uuid[])
   ORDER BY request_id, round`

const INSERT_REQUEST_SQL = `
  INSERT INTO quotation_requests (customer_id, venue_id, slot_id, event_type, guest_count, menu_package_id, message)
  VALUES ($1, $2, $3, $4, $5, $6, $7)
  RETURNING request_id`

const LOCK_REQUEST_SQL = `
  SELECT r.*, v.owner_id, to_char(s.date, 'YYYY-MM-DD') AS event_date,
         (s.date < ${TODAY}) AS is_past
    FROM quotation_requests r JOIN venues v ON v.venue_id = r.venue_id JOIN time_slots s ON s.slot_id = r.slot_id
   WHERE r.request_id = $1
   FOR UPDATE OF r`

const LIVE_ROUND_SQL = `
  SELECT quotation_id, round, amount, terms, to_char(valid_until, 'YYYY-MM-DD') AS valid_until, proposed_by,
         (valid_until < ${TODAY}) AS is_expired
    FROM quotations WHERE request_id = $1 AND status = 'proposed'`

const LAST_ROUND_SQL = `
  SELECT quotation_id, round, amount, status FROM quotations WHERE request_id = $1 ORDER BY round DESC LIMIT 1`

const INSERT_ROUND_SQL = `
  INSERT INTO quotations (request_id, customer_id, venue_id, slot_id, event_type, guest_count, amount, terms,
                          valid_until, round, proposed_by, previous_quotation_id)
  SELECT r.request_id, r.customer_id, r.venue_id, r.slot_id, r.event_type, r.guest_count, $2, $3, $4, $5, $6, $7
    FROM quotation_requests r WHERE r.request_id = $1
  RETURNING quotation_id`

const SET_ROUND_STATUS_SQL = `UPDATE quotations SET status = $2 WHERE quotation_id = $1`

const CLOSE_REQUEST_SQL = `
  UPDATE quotation_requests SET status = $2, closed_by = $3, close_reason = $4, closed_at = COALESCE(closed_at, now())
   WHERE request_id = $1`

const MARK_BOOKED_SQL = `
  WITH r AS (UPDATE quotation_requests SET status = 'booked', booking_id = $2 WHERE request_id = $1 RETURNING request_id)
  UPDATE quotations q SET booking_id = $2 FROM r WHERE q.request_id = r.request_id AND q.status = 'accepted'`

const TOUCH_REQUEST_SQL = `UPDATE quotation_requests SET updated_at = now() WHERE request_id = $1`

// EUC-18 5.1: a round past its valid-until date expires, and so does a request whose event date has passed while it
// was still open (the owner never quoted, or nobody answered). One statement each; returns what expired.
const EXPIRE_ROUNDS_SQL = `
  WITH gone AS (
    UPDATE quotations SET status = 'expired'
     WHERE status = 'proposed' AND valid_until < ${TODAY}
     RETURNING request_id, quotation_id
  )
  UPDATE quotation_requests r SET status = 'expired', closed_by = 'system', closed_at = now(),
         close_reason = 'The quotation passed its valid-until date before anyone replied.'
    FROM gone WHERE r.request_id = gone.request_id AND r.status = 'open'
  RETURNING r.request_id, gone.quotation_id`

const EXPIRE_PAST_SQL = `
  WITH gone AS (
    UPDATE quotation_requests r SET status = 'expired', closed_by = 'system', closed_at = now(),
           close_reason = 'The event date passed before the negotiation finished.'
      FROM time_slots s
     WHERE s.slot_id = r.slot_id AND r.status = 'open' AND s.date < ${TODAY}
     RETURNING r.request_id
  ), rounds AS (
    UPDATE quotations q SET status = 'expired' FROM gone WHERE q.request_id = gone.request_id AND q.status = 'proposed'
  )
  SELECT request_id, NULL::uuid AS quotation_id FROM gone`

export async function findRequest(db, requestId) {
  const { rows } = await db.query(FIND_REQUEST_SQL, [requestId])
  return rows[0] ?? null
}

export async function listCustomerRequests(db, customerId, { status, limit, offset }) {
  const { rows } = await db.query(LIST_CUSTOMER_SQL, [customerId, status, limit, offset])
  return rows
}

export async function listOwnerRequests(db, ownerId, { tab, venueId, limit, offset }) {
  const { rows } = await db.query(LIST_OWNER_SQL, [ownerId, venueId ?? null, tab, limit, offset])
  return rows
}

export async function ownerCounts(db, ownerId) {
  const { rows } = await db.query(OWNER_COUNTS_SQL, [ownerId])
  return rows[0]
}

export async function roundsOf(db, requestIds) {
  if (!requestIds.length) return []
  const { rows } = await db.query(ROUNDS_SQL, [requestIds])
  return rows
}

export async function insertRequest(db, r) {
  const { rows } = await db.query(INSERT_REQUEST_SQL, [
    r.customerId,
    r.venueId,
    r.slotId,
    r.eventType,
    r.guestCount,
    r.menuPackageId ?? null,
    r.message || null,
  ])
  return rows[0].request_id
}

export async function lockRequest(db, requestId) {
  const { rows } = await db.query(LOCK_REQUEST_SQL, [requestId])
  return rows[0] ?? null
}

export async function liveRound(db, requestId) {
  const { rows } = await db.query(LIVE_ROUND_SQL, [requestId])
  return rows[0] ?? null
}

export async function lastRound(db, requestId) {
  const { rows } = await db.query(LAST_ROUND_SQL, [requestId])
  return rows[0] ?? null
}

export async function insertRound(db, { requestId, amount, terms, validUntil, round, proposedBy, previousId }) {
  const { rows } = await db.query(INSERT_ROUND_SQL, [
    requestId,
    amount,
    terms,
    validUntil,
    round,
    proposedBy,
    previousId ?? null,
  ])
  return rows[0].quotation_id
}

export async function setRoundStatus(db, quotationId, status) {
  await db.query(SET_ROUND_STATUS_SQL, [quotationId, status])
}

export async function closeRequest(db, { requestId, status, closedBy, reason = null }) {
  await db.query(CLOSE_REQUEST_SQL, [requestId, status, closedBy, reason])
}

export async function markBooked(db, { requestId, bookingId }) {
  await db.query(MARK_BOOKED_SQL, [requestId, bookingId])
}

export async function touchRequest(db, requestId) {
  await db.query(TOUCH_REQUEST_SQL, [requestId])
}

export async function expireDue(db) {
  const rounds = await db.query(EXPIRE_ROUNDS_SQL)
  const past = await db.query(EXPIRE_PAST_SQL)
  return [...rounds.rows, ...past.rows]
}

export async function requestsOfBooking(db, bookingId) {
  const { rows } = await db.query(`SELECT request_id FROM quotation_requests WHERE booking_id = $1`, [bookingId])
  return rows.map((r) => r.request_id)
}
