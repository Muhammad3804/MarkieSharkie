import { pool } from '../../db/pool.js'
import { afterCommit } from '../../db/withTransaction.js'
import { emitToUser } from '../../realtime/index.js'
import * as repo from './repository.js'

// REQ-45 / EUC-31 step 2: "the system creates a notification for the affected user". Call it inside the transaction
// that makes the change (booking, venue decision, later quotation and payment), so the notification exists exactly
// when the change does. Step 3 / 3.1: the row is the list; if the user is online they also get `notification:new`
// on their socket after the COMMIT, otherwise it waits in the list until they log in.
//
// n: { userId, type (notification_type), kind ('booking.confirmed'), title, message, link ('/bookings'), bookingId? }

// Someone's own words (an admin's reason, an owner's note) as a sentence: trimmed, ending in . ! or ?
export const sentence = (text) => {
  const t = String(text ?? '').trim()
  return !t || /[.!?…]$/.test(t) ? t : `${t}.`
}

const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

export function toNotification(row) {
  return {
    id: row.notification_id,
    type: row.type,
    kind: row.kind,
    title: row.title,
    message: row.message,
    link: row.link,
    bookingId: row.booking_id,
    isRead: row.is_read,
    readAt: row.read_at instanceof Date ? row.read_at.toISOString() : null,
    createdAt: row.sent_at.toISOString(),
  }
}

export async function notify(db, n) {
  if (!n.userId) return null // e.g. the customer of an offline booking: nobody to tell
  const row = await repo.insertNotification(db, {
    ...n,
    title: clip(n.title, 120),
    message: clip(n.message.replace(/\s+/g, ' ').trim(), 500),
  })
  await afterCommit(db, async () => {
    const unreadCount = await repo.unreadCount(pool, n.userId)
    emitToUser(n.userId, 'notification:new', { notification: toNotification(row), unreadCount })
  })
  return row
}
