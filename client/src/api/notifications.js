import { apiFetch } from './http.js'

// In-app notifications (EUC-31, REQ-45, server/openapi.yaml "Notifications"). Own notifications only.
//   GET  /api/notifications?status=all|unread&page&pageSize -> { data, page, pageSize, total, pageCount, unreadCount }
//   GET  /api/notifications/unread-count -> { unreadCount }
//   POST /api/notifications/:id/read -> { notification, unreadCount }     POST /api/notifications/read-all

export function listNotifications({ status = 'all', page = 1, pageSize = 20 } = {}) {
  const params = new URLSearchParams({ status, page: String(page), pageSize: String(pageSize) })
  return apiFetch(`/notifications?${params}`)
}

export async function getUnreadCount() {
  return (await apiFetch('/notifications/unread-count')).unreadCount
}

export function markNotificationRead(id) {
  return apiFetch(`/notifications/${encodeURIComponent(id)}/read`, { method: 'POST', body: {} })
}

export function markAllNotificationsRead() {
  return apiFetch('/notifications/read-all', { method: 'POST', body: {} })
}
