import { pool } from '../../db/pool.js'
import { notFoundError } from '../../lib/AppError.js'
import { emitToUser } from '../../realtime/index.js'
import { toNotification } from './notify.js'
import * as repo from './repository.js'

// EUC-31 Receive Notifications (REQ-45). Step 4: the user opens their list (newest first, all or unread). Step 5:
// reading one marks it read; "mark all as read" too. Only ever the user's own rows (someone else's id is a 404).
// After a read, the user's other tabs get `notifications:count` so their bell agrees.

export async function listNotifications(user, { status, page, pageSize }) {
  const [rows, unreadCount] = [
    await repo.listNotifications(pool, user.id, {
      unreadOnly: status === 'unread',
      limit: pageSize,
      offset: (page - 1) * pageSize,
    }),
    await repo.unreadCount(pool, user.id),
  ]
  const total = rows[0]?.total ?? 0
  return {
    data: rows.map(toNotification),
    page,
    pageSize,
    total,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
    unreadCount,
  }
}

export async function getUnreadCount(user) {
  return { unreadCount: await repo.unreadCount(pool, user.id) }
}

export async function markRead(user, id) {
  const row = await repo.markRead(pool, user.id, id)
  if (!row) throw notFoundError('We couldn’t find that notification.')
  const unreadCount = await repo.unreadCount(pool, user.id)
  emitToUser(user.id, 'notifications:count', { unreadCount })
  return { notification: toNotification(row), unreadCount }
}

export async function markAllRead(user) {
  const updated = await repo.markAllRead(pool, user.id)
  emitToUser(user.id, 'notifications:count', { unreadCount: 0 })
  return { updated, unreadCount: 0 }
}
