import { Router } from 'express'
import { asyncHandler } from '../../lib/asyncHandler.js'
import { authenticate } from '../../middleware/authenticate.js'
import { createRateLimiter } from '../../middleware/rateLimit.js'
import { requireRole } from '../../middleware/requireRole.js'
import { validate } from '../../middleware/validate.js'
import * as controller from './controller.js'
import { bookingParamsSchema, paymentParamsSchema, recordPaymentSchema, voidPaymentSchema } from './schemas.js'

// Mounted at /api. EUC-19 / REQ-25, REQ-26: payments made outside the platform, recorded by the venue owner.
export function paymentsRouter({ rateLimits }) {
  const router = Router()
  const writes = createRateLimiter(rateLimits.paymentWrite)
  const owner = [authenticate, requireRole('venue_owner')]

  router.get(
    '/bookings/:id/payments',
    authenticate,
    requireRole('customer', 'venue_owner'),
    validate({ params: bookingParamsSchema }),
    asyncHandler(controller.list),
  )
  router.post(
    '/owner/bookings/:id/payments',
    writes,
    ...owner,
    validate({ params: bookingParamsSchema, body: recordPaymentSchema }),
    asyncHandler(controller.record),
  )
  router.post(
    '/owner/bookings/:id/payments/:paymentId/void',
    writes,
    ...owner,
    validate({ params: paymentParamsSchema, body: voidPaymentSchema }),
    asyncHandler(controller.voidOne),
  )
  return router
}
