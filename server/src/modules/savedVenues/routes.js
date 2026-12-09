import { Router } from 'express'
import { asyncHandler } from '../../lib/asyncHandler.js'
import { authenticate } from '../../middleware/authenticate.js'
import { requireRole } from '../../middleware/requireRole.js'
import { validate } from '../../middleware/validate.js'
import * as controller from './controller.js'
import { mergeBodySchema, SAVE_ROLES, savedVenueParamsSchema } from './schemas.js'

// Mounted at /api. [Design] saved venues per account (srs-alignment #51). Documented in server/openapi.yaml.
export function savedVenuesRouter() {
  const router = Router()
  const signedIn = [authenticate, requireRole(...SAVE_ROLES)]

  router.get('/me/saved-venues', ...signedIn, asyncHandler(controller.list))
  router.post(
    '/me/saved-venues/merge',
    ...signedIn,
    validate({ body: mergeBodySchema }),
    asyncHandler(controller.merge),
  )
  router.put(
    '/me/saved-venues/:venueId',
    ...signedIn,
    validate({ params: savedVenueParamsSchema }),
    asyncHandler(controller.save),
  )
  router.delete(
    '/me/saved-venues/:venueId',
    ...signedIn,
    validate({ params: savedVenueParamsSchema }),
    asyncHandler(controller.unsave),
  )

  return router
}
