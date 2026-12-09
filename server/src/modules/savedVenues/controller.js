import { requestOrigin } from '../../lib/origin.js'
import * as service from './service.js'

export async function list(req, res) {
  res.set('Cache-Control', 'no-store')
  res.json(await service.list(req.user.id, { origin: requestOrigin(req) }))
}

export async function save(req, res) {
  await service.save(req.user.id, req.params.venueId)
  res.status(204).end()
}

export async function unsave(req, res) {
  await service.unsave(req.user.id, req.params.venueId)
  res.status(204).end()
}

export async function merge(req, res) {
  res.set('Cache-Control', 'no-store')
  res.json(await service.merge(req.user.id, req.body.venueIds, { origin: requestOrigin(req) }))
}
