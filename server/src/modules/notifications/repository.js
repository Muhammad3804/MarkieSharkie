// REQ-45 / EUC-31 SQL. Raw pg, $n parameters only. Every read and write is scoped to the user (NFR-8).

const COLUMNS = `notification_id, user_id, booking_id, type, kind, title, message, link, is_read, read_at, sent_at`

const INSERT_SQL = `INSERT INTO notifications (user_id, booking_id, type, kind, title, message, link)
     VALUES ($1, $2, $3::notification_type, $4, $5, $6, $7)
     RETURNING ${COLUMNS}`
const LIST_SQL = `SELECT ${COLUMNS}, count(*) OVER ()::int AS total FROM notifications
      WHERE user_id = $1 AND (NOT $2::boolean OR NOT is_read)
      ORDER BY sent_at DESC, notification_id DESC
      LIMIT $3 OFFSET $4`
const MARK_READ_SQL = `UPDATE notifications SET is_read = true, read_at = coalesce(read_at, now())
      WHERE notification_id = $1 AND user_id = $2
     RETURNING ${COLUMNS}`

export async function insertNotification(db, n) {
  const { rows } = await db.query(INSERT_SQL, [
    n.userId,
    n.bookingId ?? null,
    n.type,
    n.kind,
    n.title,
    n.message,
    n.link ?? null,
  ])
  return rows[0]
}

export async function listNotifications(db, userId, { unreadOnly, limit, offset }) {
  const { rows } = await db.query(LIST_SQL, [userId, unreadOnly, limit, offset])
  return rows
}

export async function unreadCount(db, userId) {
  const { rows } = await db.query('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND NOT is_read', [
    userId,
  ])
  return rows[0].n
}

// -> the row (already read stays read, keeping its first read_at), or null if it isn't this user's.
export async function markRead(db, userId, notificationId) {
  const { rows } = await db.query(MARK_READ_SQL, [notificationId, userId])
  return rows[0] ?? null
}

export async function markAllRead(db, userId) {
  const { rowCount } = await db.query(
    'UPDATE notifications SET is_read = true, read_at = now() WHERE user_id = $1 AND NOT is_read',
    [userId],
  )
  return rowCount
}
