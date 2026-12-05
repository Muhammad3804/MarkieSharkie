import * as service from './service.js'

// Thin. Role in the routes; ownership (own booking / own venue) in the service.
export async function list(req, res) {
  res.set('Cache-Control', 'no-store')
  res.json(await service.listPayments(req.user, req.params.id))
}
export async function record(req, res) {
  res.status(201).json(await service.recordPayment(req.user, req.params.id, req.body))
}
export async function voidOne(req, res) {
  res.json(await service.voidPayment(req.user, req.params.id, req.params.paymentId, req.body))
}
