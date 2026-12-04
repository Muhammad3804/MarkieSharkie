import { Router } from 'express'
import { asyncHandler } from '../../lib/asyncHandler.js'
import { authenticate } from '../../middleware/authenticate.js'
import { createRateLimiter } from '../../middleware/rateLimit.js'
import { validate } from '../../middleware/validate.js'
import * as controller from './controller.js'
import { emptyBodySchema, listQuerySchema, notificationParamsSchema } from './schemas.js'

// Mounted at /api/notifications. EUC-31 / REQ-45: any signed-in user, their own notifications only.
export function notificationsRouter({ rateLimits }) {
  const router = Router()
  const writes = createRateLimiter(rateLimits.notificationWrite)
  router.use(authenticate)
  router.get('/', validate({ query: listQuerySchema }), asyncHandler(controller.list))
  router.get('/unread-count', asyncHandler(controller.count))
  router.post('/read-all', writes, validate({ body: emptyBodySchema }), asyncHandler(controller.readAll))
  router.post(
    '/:id/read',
    writes,
    validate({ params: notificationParamsSchema, body: emptyBodySchema }),
    asyncHandler(controller.read),
  )
  return router
}
