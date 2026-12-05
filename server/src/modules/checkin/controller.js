import { setQrCheckIn } from '../invitations/service.js'
import * as service from './service.js'

// Thin. Host routes: req.user is a customer (ownership in the service). Attendant routes: req.attendant.
const noStore = (res) => res.set('Cache-Control', 'no-store')

export async function toggleQr(req, res) {
  res.json(await setQrCheckIn(req.user, req.params.id, req.body))
}
export async function overview(req, res) {
  noStore(res)
  res.json(await service.getCheckIn(req.user, req.params.id))
}
export async function addAttendant(req, res) {
  noStore(res)
  res.status(201).json(await service.addAttendant(req.user, req.params.id, req.body))
}
export async function resetAttendant(req, res) {
  noStore(res)
  res.json(await service.resetAttendant(req.user, req.params.id, req.params.attendantId))
}
export async function removeAttendant(req, res) {
  await service.removeAttendant(req.user, req.params.id, req.params.attendantId)
  res.status(204).end()
}
export async function startSession(req, res) {
  noStore(res)
  res.status(201).json(await service.startSession(req.body))
}
export async function status(req, res) {
  noStore(res)
  res.json(await service.sessionStatus(req.attendant))
}
export async function scan(req, res) {
  noStore(res)
  res.json(await service.scan(req.attendant, req.body))
}
