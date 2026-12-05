// SQL for EUC-19 Track Payments (REQ-25, REQ-26). Raw pg, $n params only. Money stays a numeric string; the
// balance is always computed here, never stored (docs/database.md).

const PAYMENT_COLUMNS = `
  p.payment_id, p.booking_id, p.amount, p.type, p.method, p.status, p.reference,
  to_char(p.paid_at AT TIME ZONE 'Asia/Karachi', 'YYYY-MM-DD') AS paid_on, p.created_at,
  p.voided_at, p.void_reason, ru.name AS recorded_by_name, vu.name AS voided_by_name`

const PAYMENT_FROM = `
  FROM payments p
  LEFT JOIN users ru ON ru.user_id = p.recorded_by
  LEFT JOIN users vu ON vu.user_id = p.voided_by`

const LIST_PAYMENTS_SQL = `SELECT ${PAYMENT_COLUMNS} ${PAYMENT_FROM}
  WHERE p.booking_id = $1
  ORDER BY p.paid_at, p.created_at`

const FIND_PAYMENT_SQL = `SELECT ${PAYMENT_COLUMNS} ${PAYMENT_FROM} WHERE p.payment_id = $1`

// Total, what has been paid (void entries don't count) and the balance, in numeric (no JS float maths).
const SUMMARY_SQL = `
  SELECT b.total_amount, b.advance_due,
         COALESCE(sum(p.amount) FILTER (WHERE p.status <> 'void'), 0)::numeric(12, 2) AS paid,
         COALESCE(sum(p.amount) FILTER (WHERE p.status <> 'void' AND p.type = 'advance'), 0)::numeric(12, 2)
           AS advance_paid,
         (b.total_amount - COALESCE(sum(p.amount) FILTER (WHERE p.status <> 'void'), 0))::numeric(12, 2) AS balance,
         count(p.payment_id) FILTER (WHERE p.status <> 'void')::int AS payment_count
    FROM bookings b LEFT JOIN payments p ON p.booking_id = b.booking_id
   WHERE b.booking_id = $1
   GROUP BY b.booking_id`

// paid_on is a calendar day (REQ-25 "date"); stored as noon in Pakistan so it reads back as the same day.
const INSERT_PAYMENT_SQL = `
  INSERT INTO payments (booking_id, amount, type, method, reference, paid_at, recorded_by)
  VALUES ($1, $2, $3, $4, $5, ($6::date + time '12:00') AT TIME ZONE 'Asia/Karachi', $7)
  RETURNING payment_id`

const LOCK_PAYMENT_SQL = `
  SELECT payment_id, booking_id, amount, type, status FROM payments
   WHERE payment_id = $1 AND booking_id = $2
   FOR UPDATE`

const VOID_PAYMENT_SQL = `
  UPDATE payments SET status = 'void', voided_at = now(), voided_by = $2, void_reason = $3
   WHERE payment_id = $1`

// bookings.advance_amount (ERD) = the advance actually received so far, kept in step with the payments.
const SYNC_ADVANCE_SQL = `
  UPDATE bookings SET advance_amount = (
    SELECT COALESCE(sum(amount), 0) FROM payments WHERE booking_id = $1 AND status <> 'void' AND type = 'advance'
  ) WHERE booking_id = $1`

const BOOKING_PARTIES_SQL = `
  SELECT b.booking_id, b.customer_id, v.owner_id
    FROM bookings b JOIN venues v ON v.venue_id = b.venue_id
   WHERE b.booking_id = $1`

export async function listPayments(db, bookingId) {
  const { rows } = await db.query(LIST_PAYMENTS_SQL, [bookingId])
  return rows
}

export async function findPayment(db, paymentId) {
  const { rows } = await db.query(FIND_PAYMENT_SQL, [paymentId])
  return rows[0] ?? null
}

export async function summary(db, bookingId) {
  const { rows } = await db.query(SUMMARY_SQL, [bookingId])
  return rows[0] ?? null
}

export async function insertPayment(db, { bookingId, amount, type, method, reference, paidOn, recordedBy }) {
  const { rows } = await db.query(INSERT_PAYMENT_SQL, [
    bookingId,
    amount,
    type,
    method,
    reference || null,
    paidOn,
    recordedBy,
  ])
  return rows[0].payment_id
}

export async function lockPayment(db, { paymentId, bookingId }) {
  const { rows } = await db.query(LOCK_PAYMENT_SQL, [paymentId, bookingId])
  return rows[0] ?? null
}

export async function voidPayment(db, { paymentId, voidedBy, reason }) {
  await db.query(VOID_PAYMENT_SQL, [paymentId, voidedBy, reason])
}

export async function syncAdvanceAmount(db, bookingId) {
  await db.query(SYNC_ADVANCE_SQL, [bookingId])
}

export async function bookingParties(db, bookingId) {
  const { rows } = await db.query(BOOKING_PARTIES_SQL, [bookingId])
  return rows[0] ?? null
}
