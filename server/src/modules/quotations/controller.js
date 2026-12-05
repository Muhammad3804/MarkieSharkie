import { requestOrigin } from '../../lib/origin.js'
import * as service from './service.js'

// Thin. Role in the routes; who may do what (own request, own venue, whose turn) in the service.
const ctx = (req) => ({ origin: requestOrigin(req) })
const noStore = (res) => res.set('Cache-Control', 'no-store')

export async function create(req, res) {
  res.status(201).json(await service.requestQuotation(req.user, req.body, ctx(req)))
}
export async function listMine(req, res) {
  noStore(res)
  res.json(await service.listMyQuotations(req.user, req.query, ctx(req)))
}
export async function listOwner(req, res) {
  noStore(res)
  res.json(await service.listOwnerQuotations(req.user, req.query, ctx(req)))
}
export async function getOne(req, res) {
  noStore(res)
  res.json(await service.getQuotation(req.user, req.params.id, ctx(req)))
}
export async function offer(req, res) {
  res.status(201).json(await service.makeOffer(req.user, req.params.id, req.body, ctx(req)))
}
export async function accept(req, res) {
  res.json(await service.acceptQuotation(req.user, req.params.id, ctx(req)))
}
export async function reject(req, res) {
  res.json(await service.rejectQuotation(req.user, req.params.id, req.body, ctx(req)))
}
export async function withdraw(req, res) {
  res.json(await service.withdrawQuotation(req.user, req.params.id, req.body, ctx(req)))
}
export async function book(req, res) {
  res.status(201).json(await service.bookQuotation(req.user, req.params.id, req.body, ctx(req)))
}
