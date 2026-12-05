import { Router } from 'express'
import { z } from 'zod'
import { asyncHandler } from '../../lib/asyncHandler.js'
import { authenticate } from '../../middleware/authenticate.js'
import { requireRole } from '../../middleware/requireRole.js'
import { validate } from '../../middleware/validate.js'
import { getBookingWeather } from './service.js'

const paramsSchema = z.object({ id: z.uuid({ error: 'Unknown booking.' }) }).strict()

// Mounted at /api. EUC-32 step 5: the booking's weather advisories and latest forecast (its customer or venue owner).
export function weatherRouter() {
  const router = Router()
  router.get(
    '/bookings/:id/weather',
    authenticate,
    requireRole('customer', 'venue_owner'),
    validate({ params: paramsSchema }),
    asyncHandler(async (req, res) => {
      res.set('Cache-Control', 'no-store')
      res.json(await getBookingWeather(req.user, req.params.id))
    }),
  )
  return router
}
