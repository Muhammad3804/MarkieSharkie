import { Router } from 'express'
import { asyncHandler } from '../../lib/asyncHandler.js'
import { authenticate } from '../../middleware/authenticate.js'
import { createRateLimiter } from '../../middleware/rateLimit.js'
import { requireRole } from '../../middleware/requireRole.js'
import { validate } from '../../middleware/validate.js'
import * as controller from './controller.js'
import {
  bookQuotationSchema,
  createRequestSchema,
  emptyBodySchema,
  myQuotationsQuerySchema,
  offerSchema,
  ownerQuotationsQuerySchema,
  rejectSchema,
  requestParamsSchema,
  withdrawSchema,
} from './schemas.js'

// Mounted at /api. EUC-18 / REQ-24: quotation requests, offers and counter-offers between a customer and a venue.
export function quotationsRouter({ rateLimits }) {
  const router = Router()
  const writes = createRateLimiter(rateLimits.quotationWrite)
  const customer = [authenticate, requireRole('customer')]
  const parties = [authenticate, requireRole('customer', 'venue_owner')]
  const params = { params: requestParamsSchema }

  router.post(
    '/quotations',
    writes,
    ...customer,
    validate({ body: createRequestSchema }),
    asyncHandler(controller.create),
  )
  router.get(
    '/quotations',
    ...customer,
    validate({ query: myQuotationsQuerySchema }),
    asyncHandler(controller.listMine),
  )
  router.get(
    '/owner/quotations',
    authenticate,
    requireRole('venue_owner'),
    validate({ query: ownerQuotationsQuerySchema }),
    asyncHandler(controller.listOwner),
  )
  router.get('/quotations/:id', ...parties, validate(params), asyncHandler(controller.getOne))
  router.post(
    '/quotations/:id/offer',
    writes,
    ...parties,
    validate({ ...params, body: offerSchema }),
    asyncHandler(controller.offer),
  )
  router.post(
    '/quotations/:id/accept',
    writes,
    ...parties,
    validate({ ...params, body: emptyBodySchema }),
    asyncHandler(controller.accept),
  )
  router.post(
    '/quotations/:id/reject',
    writes,
    ...parties,
    validate({ ...params, body: rejectSchema }),
    asyncHandler(controller.reject),
  )
  router.post(
    '/quotations/:id/withdraw',
    writes,
    ...customer,
    validate({ ...params, body: withdrawSchema }),
    asyncHandler(controller.withdraw),
  )
  router.post(
    '/quotations/:id/book',
    writes,
    ...customer,
    validate({ ...params, body: bookQuotationSchema }),
    asyncHandler(controller.book),
  )
  return router
}
