// SQL for EUC-28 QR check-in (REQ-40, REQ-41, SYS-03; srs-alignment #49). Raw pg, $n params only.

// The event an attendant works at: booking, invitation, venue, and the check-in window in Pakistan time (from the
// start of the event day until 06:00 the next morning, for evening events that run late).
const EVENT_COLUMNS = `
  b.booking_id, b.customer_id, b.status, i.invitation_id, i.title, i.qr_enabled,
  v.name AS venue_name, h.name AS hall_name,
  to_char(s.date, 'YYYY-MM-DD') AS event_date, to_char(s.start_time, 'HH24:MI') AS start_time,
  to_char(s.end_time, 'HH24:MI') AS end_time,
  (s.date::timestamp AT TIME ZONE 'Asia/Karachi') AS opens_at,
  ((s.date + 1)::timestamp + interval '6 hours') AT TIME ZONE 'Asia/Karachi' AS closes_at,
  CASE WHEN now() < (s.date::timestamp AT TIME ZONE 'Asia/Karachi') THEN 'not_open'
       WHEN now() >= ((s.date + 1)::timestamp + interval '6 hours') AT TIME ZONE 'Asia/Karachi' THEN 'closed'
       ELSE 'open' END AS window_state`

const EVENT_FROM = `
  FROM bookings b
  JOIN invitations i ON i.booking_id = b.booking_id
  JOIN time_slots s ON s.slot_id = b.slot_id
  JOIN venues v ON v.venue_id = b.venue_id
  LEFT JOIN halls h ON h.hall_id = COALESCE(b.hall_id, s.hall_id)`

const EVENT_BY_BOOKING_SQL = `SELECT ${EVENT_COLUMNS} ${EVENT_FROM} WHERE b.booking_id = $1`

// Arrivals against the guest list. People: a checked-in guest counts their RSVP party size (1 if they didn't reply).
const ATTENDANCE_SQL = `
  SELECT count(g.guest_id)::int AS invited,
         count(q.qr_id) FILTER (WHERE q.is_used)::int AS checked_in,
         coalesce(sum(CASE WHEN q.is_used THEN greatest(coalesce(r.party_size, 1), 1) END), 0)::int AS people_in,
         coalesce(sum(r.party_size) FILTER (WHERE r.response = 'yes'), 0)::int AS people_expected,
         count(r.rsvp_id) FILTER (WHERE r.response = 'yes')::int AS attending
    FROM guests g
    LEFT JOIN qr_codes q ON q.guest_id = g.guest_id
    LEFT JOIN rsvps r ON r.guest_id = g.guest_id
   WHERE g.invitation_id = $1 AND g.revoked_at IS NULL`

const ATTENDANTS_SQL = `
  SELECT a.attendant_id, a.name, a.is_active, a.created_at, a.access_code_enc,
         count(c.check_in_id)::int AS scans, max(c.scanned_at) AS last_scan_at
    FROM attendants a LEFT JOIN check_ins c ON c.attendant_id = a.attendant_id
   WHERE a.booking_id = $1 AND a.is_active
   GROUP BY a.attendant_id
   ORDER BY a.created_at`

const RECENT_SCANS_SQL = `
  SELECT c.check_in_id, c.result, c.scanned_at, g.name AS guest_name, a.name AS attendant_name
    FROM check_ins c
    JOIN attendants a ON a.attendant_id = c.attendant_id
    LEFT JOIN qr_codes q ON q.qr_id = c.qr_id
    LEFT JOIN guests g ON g.guest_id = q.guest_id
   WHERE c.booking_id = $1 AND ($2::uuid IS NULL OR c.attendant_id = $2)
   ORDER BY c.scanned_at DESC, c.check_in_id
   LIMIT $3`

const INSERT_ATTENDANT_SQL = `
  INSERT INTO attendants (booking_id, name, access_code_hash, access_code_enc) VALUES ($1, $2, $3, $4)
  RETURNING attendant_id, name, is_active, created_at, access_code_enc`

const RESET_ATTENDANT_SQL = `
  UPDATE attendants SET access_code_hash = $3, access_code_enc = $4
   WHERE attendant_id = $1 AND booking_id = $2 AND is_active
  RETURNING attendant_id, name, is_active, created_at, access_code_enc`

// Removing keeps the row (their scans stay in the history) but the code and its link stop working at once.
const DEACTIVATE_ATTENDANT_SQL = `
  UPDATE attendants SET is_active = false, access_code_enc = NULL
   WHERE attendant_id = $1 AND booking_id = $2 AND is_active
  RETURNING attendant_id`

const COUNT_ACTIVE_SQL = `SELECT count(*)::int AS n FROM attendants WHERE booking_id = $1 AND is_active`

const ATTENDANT_BY_CODE_SQL = `
  SELECT attendant_id, booking_id, name, access_code_hash FROM attendants WHERE access_code_hash = $1 AND is_active`
const ATTENDANT_BY_ID_SQL = `
  SELECT attendant_id, booking_id, name, access_code_hash FROM attendants WHERE attendant_id = $1 AND is_active`

// The ticket's QR row, locked: two attendants scanning the same ticket at once get one valid, one duplicate.
const LOCK_QR_SQL = `
  SELECT q.qr_id, q.is_used, g.guest_id, g.name AS guest_name, g.revoked_at, i.booking_id,
         r.response, r.party_size
    FROM qr_codes q
    JOIN guests g ON g.guest_id = q.guest_id
    JOIN invitations i ON i.invitation_id = g.invitation_id
    LEFT JOIN rsvps r ON r.guest_id = g.guest_id
   WHERE q.code = $1
   FOR UPDATE OF q`

const FIRST_VALID_SQL = `
  SELECT c.scanned_at, a.name AS attendant_name FROM check_ins c JOIN attendants a ON a.attendant_id = c.attendant_id
   WHERE c.qr_id = $1 AND c.result = 'valid'`

const INSERT_CHECK_IN_SQL = `
  INSERT INTO check_ins (booking_id, qr_id, attendant_id, result) VALUES ($1, $2, $3, $4::scan_result)
  RETURNING check_in_id, scanned_at`

const MARK_USED_SQL = `UPDATE qr_codes SET is_used = true WHERE qr_id = $1`

export async function eventByBooking(db, bookingId) {
  const { rows } = await db.query(EVENT_BY_BOOKING_SQL, [bookingId])
  return rows[0] ?? null
}

export async function attendance(db, invitationId) {
  const { rows } = await db.query(ATTENDANCE_SQL, [invitationId])
  return rows[0]
}

export async function attendants(db, bookingId) {
  const { rows } = await db.query(ATTENDANTS_SQL, [bookingId])
  return rows
}

export async function recentScans(db, { bookingId, attendantId = null, limit = 20 }) {
  const { rows } = await db.query(RECENT_SCANS_SQL, [bookingId, attendantId, limit])
  return rows
}

export async function insertAttendant(db, { bookingId, name, codeHash, sealed }) {
  const { rows } = await db.query(INSERT_ATTENDANT_SQL, [bookingId, name, codeHash, sealed])
  return rows[0]
}

export async function resetAttendant(db, { attendantId, bookingId, codeHash, sealed }) {
  const { rows } = await db.query(RESET_ATTENDANT_SQL, [attendantId, bookingId, codeHash, sealed])
  return rows[0] ?? null
}

export async function deactivateAttendant(db, { attendantId, bookingId }) {
  const { rows } = await db.query(DEACTIVATE_ATTENDANT_SQL, [attendantId, bookingId])
  return rows.length > 0
}

export async function countActiveAttendants(db, bookingId) {
  const { rows } = await db.query(COUNT_ACTIVE_SQL, [bookingId])
  return rows[0].n
}

export async function attendantByCode(db, codeHash) {
  const { rows } = await db.query(ATTENDANT_BY_CODE_SQL, [codeHash])
  return rows[0] ?? null
}

export async function attendantById(db, attendantId) {
  const { rows } = await db.query(ATTENDANT_BY_ID_SQL, [attendantId])
  return rows[0] ?? null
}

export async function lockQr(db, codeHash) {
  const { rows } = await db.query(LOCK_QR_SQL, [codeHash])
  return rows[0] ?? null
}

export async function firstValid(db, qrId) {
  const { rows } = await db.query(FIRST_VALID_SQL, [qrId])
  return rows[0] ?? null
}

export async function insertCheckIn(db, { bookingId, qrId, attendantId, result }) {
  const { rows } = await db.query(INSERT_CHECK_IN_SQL, [bookingId, qrId, attendantId, result])
  return rows[0]
}

export async function markUsed(db, qrId) {
  await db.query(MARK_USED_SQL, [qrId])
}
