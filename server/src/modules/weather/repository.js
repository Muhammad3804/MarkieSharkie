// SQL for EUC-32 weather advisories (REQ-46; srs-alignment #3, #50). Raw pg, $n params only.

const TODAY = `(now() AT TIME ZONE 'Asia/Karachi')::date`

// Outdoor or semi-outdoor: the venue's type, or the booked hall's own setting (a lawn at an otherwise indoor venue).
const OUTDOOR = `(v.venue_type IN ('outdoor', 'semi_outdoor') OR h.setting IN ('outdoor', 'semi_outdoor'))`

const BOOKING_PLACE = `
  SELECT b.booking_id, b.customer_id, b.status, b.event_name, v.owner_id, v.venue_id, v.name AS venue_name,
         v.city AS venue_city, v.venue_type, h.name AS hall_name, h.setting AS hall_setting,
         ST_Y(v.location::geometry) AS lat, ST_X(v.location::geometry) AS lng,
         to_char(s.date, 'YYYY-MM-DD') AS event_date, to_char(s.start_time, 'HH24:MI') AS start_time,
         to_char(s.end_time, 'HH24:MI') AS end_time, ${OUTDOOR} AS outdoor,
         (s.date - ${TODAY})::int AS days_until
    FROM bookings b
    JOIN time_slots s ON s.slot_id = b.slot_id
    JOIN venues v ON v.venue_id = b.venue_id
    LEFT JOIN halls h ON h.hall_id = COALESCE(b.hall_id, s.hall_id)`

// EUC-32 step 1 + preconditions: confirmed, outdoor, has a location, event from today to 5 days ahead (the free
// forecast's range), and due (never checked, or its next check time has come: 6 h after a check, sooner after a
// failure).
const DUE_SQL = `${BOOKING_PLACE}
   LEFT JOIN weather_checks w ON w.booking_id = b.booking_id
   WHERE b.status = 'confirmed' AND ${OUTDOOR} AND v.location IS NOT NULL
     AND s.date BETWEEN ${TODAY} AND ${TODAY} + $1::int
     AND (w.booking_id IS NULL OR w.next_check_at <= now())
   ORDER BY s.date, s.start_time
   LIMIT $2`

const BOOKING_SQL = `${BOOKING_PLACE} WHERE b.booking_id = $1`

// The caller locks the booking's advisories first, so it knows which are new or coming back (notify those).
const UPSERT_ADVISORY_SQL = `
  INSERT INTO weather_advisories (booking_id, forecast_date, condition, rain_probability, severity, message, details)
  VALUES ($1, $2, $3, $4, $5::severity, $6, $7)
  ON CONFLICT (booking_id, forecast_date, condition) DO UPDATE
     SET rain_probability = EXCLUDED.rain_probability, severity = EXCLUDED.severity, message = EXCLUDED.message,
         details = EXCLUDED.details, cleared_at = NULL
  RETURNING advisory_id`

const LOCK_ADVISORIES_SQL = `
  SELECT advisory_id, condition, cleared_at FROM weather_advisories WHERE booking_id = $1 FOR UPDATE`

const CLEAR_SQL = `
  UPDATE weather_advisories SET cleared_at = now()
   WHERE booking_id = $1 AND cleared_at IS NULL AND NOT (condition = ANY ($2::text[]))
  RETURNING condition`

const SAVE_CHECK_SQL = `
  INSERT INTO weather_checks (booking_id, status, checked_at, next_check_at, attempts, last_error, summary)
  VALUES ($1, $2, now(), now() + make_interval(mins => $3), $4, $5, $6)
  ON CONFLICT (booking_id) DO UPDATE
     SET status = EXCLUDED.status, checked_at = now(), next_check_at = EXCLUDED.next_check_at,
         attempts = EXCLUDED.attempts, last_error = EXCLUDED.last_error,
         summary = COALESCE(EXCLUDED.summary, weather_checks.summary)`

const CHECK_SQL = `SELECT status, checked_at, next_check_at, attempts, summary FROM weather_checks WHERE booking_id = $1`

const ADVISORIES_SQL = `
  SELECT advisory_id, to_char(forecast_date, 'YYYY-MM-DD') AS forecast_date, condition, rain_probability, severity,
         message, details, issued_at, updated_at, cleared_at
    FROM weather_advisories WHERE booking_id = $1
   ORDER BY cleared_at IS NOT NULL, CASE severity WHEN 'severe' THEN 0 WHEN 'high' THEN 1 WHEN 'moderate' THEN 2 ELSE 3 END`

export async function dueBookings(db, { days, limit }) {
  const { rows } = await db.query(DUE_SQL, [days, limit])
  return rows
}

export async function bookingPlace(db, bookingId) {
  const { rows } = await db.query(BOOKING_SQL, [bookingId])
  return rows[0] ?? null
}

export async function lockAdvisories(db, bookingId) {
  const { rows } = await db.query(LOCK_ADVISORIES_SQL, [bookingId])
  return rows
}

export async function upsertAdvisory(db, a) {
  const { rows } = await db.query(UPSERT_ADVISORY_SQL, [
    a.bookingId,
    a.forecastDate,
    a.condition,
    a.rainProbability,
    a.severity,
    a.message,
    a.details,
  ])
  return rows[0]
}

export async function clearOthers(db, { bookingId, keep }) {
  const { rows } = await db.query(CLEAR_SQL, [bookingId, keep])
  return rows.map((r) => r.condition)
}

export async function saveCheck(db, { bookingId, status, inMinutes, attempts = 0, error = null, summary = null }) {
  await db.query(SAVE_CHECK_SQL, [bookingId, status, inMinutes, attempts, error, summary])
}

export async function findCheck(db, bookingId) {
  const { rows } = await db.query(CHECK_SQL, [bookingId])
  return rows[0] ?? null
}

export async function advisories(db, bookingId) {
  const { rows } = await db.query(ADVISORIES_SQL, [bookingId])
  return rows
}
