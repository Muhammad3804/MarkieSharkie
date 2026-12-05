import { Router } from 'express'
import { asyncHandler } from '../../lib/asyncHandler.js'
import { authenticate } from '../../middleware/authenticate.js'
import { createRateLimiter } from '../../middleware/rateLimit.js'
import { requireRole } from '../../middleware/requireRole.js'
import { validate } from '../../middleware/validate.js'
import * as controller from './controller.js'
import { authenticateAttendant } from './service.js'
import {
  attendantBodySchema,
  attendantParamsSchema,
  emptyBodySchema,
  invitationParamsSchema,
  qrToggleSchema,
  scanBodySchema,
  sessionBodySchema,
} from './schemas.js'

// Mounted at /api. EUC-28 / REQ-40, REQ-41. The host (the booking's customer) manages QR check-in and attendants;
// attendants (no account) open a session with their access code and scan tickets.
export function checkinRouter({ rateLimits }) {
  const router = Router()
  const host = [authenticate, requireRole('customer')]
  const hostWrites = createRateLimiter(rateLimits.checkinHostWrite)
  const params = { params: invitationParamsSchema }

  router.put(
    '/invitations/:id/qr',
    hostWrites,
    ...host,
    validate({ ...params, body: qrToggleSchema }),
    asyncHandler(controller.toggleQr),
  )
  router.get('/invitations/:id/checkin', ...host, validate(params), asyncHandler(controller.overview))
  router.post(
    '/invitations/:id/attendants',
    hostWrites,
    ...host,
    validate({ ...params, body: attendantBodySchema }),
    asyncHandler(controller.addAttendant),
  )
  router.post(
    '/invitations/:id/attendants/:attendantId/reset',
    hostWrites,
    ...host,
    validate({ params: attendantParamsSchema, body: emptyBodySchema }),
    asyncHandler(controller.resetAttendant),
  )
  router.delete(
    '/invitations/:id/attendants/:attendantId',
    hostWrites,
    ...host,
    validate({ params: attendantParamsSchema }),
    asyncHandler(controller.removeAttendant),
  )

  // Attendants. Opening a session is limited hard per IP (access codes must not be guessable by trying).
  router.post(
    '/checkin/session',
    createRateLimiter(rateLimits.checkinSession),
    validate({ body: sessionBodySchema }),
    asyncHandler(controller.startSession),
  )
  router.get('/checkin/status', authenticateAttendant, asyncHandler(controller.status))
  router.post(
    '/checkin/scan',
    createRateLimiter(rateLimits.checkinScan),
    authenticateAttendant,
    validate({ body: scanBodySchema }),
    asyncHandler(controller.scan),
  )
  return router
}
