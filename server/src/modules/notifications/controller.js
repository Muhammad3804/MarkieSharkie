import * as service from './service.js'

// Thin. req.user from authenticate; every call is scoped to it in the service.
const noStore = (res) => res.set('Cache-Control', 'no-store')

export async function list(req, res) {
  noStore(res)
  res.json(await service.listNotifications(req.user, req.query))
}
export async function count(req, res) {
  noStore(res)
  res.json(await service.getUnreadCount(req.user))
}
export async function read(req, res) {
  res.json(await service.markRead(req.user, req.params.id))
}
export async function readAll(req, res) {
  res.json(await service.markAllRead(req.user))
}
