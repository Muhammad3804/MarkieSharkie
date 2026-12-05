import { logger } from '../../lib/logger.js'
import { runBookingJobs } from './service.js'
import { expireQuotations } from '../quotations/service.js'

// REQ-18 hold release + the nightly booking jobs (docs/booking-engine.md "Scheduled jobs"), every 30 s in the API
// process, plus quotation expiry (EUC-18 5.1). Correctness never depends on it: holds, stale requests and quotations
// are also checked lazily before reads and changes.
export function startBookingJobs({ intervalMs = 30_000 } = {}) {
  const tick = () =>
    Promise.all([runBookingJobs(), expireQuotations()])
      .then(([r, quotationsExpired]) => {
        if (r.released || r.expired || r.completed || r.emails || quotationsExpired)
          logger.info({ ...r, quotationsExpired }, 'booking jobs')
      })
      .catch((err) => logger.warn({ err: { message: err.message } }, 'booking jobs failed; will retry'))
  const timer = setInterval(tick, intervalMs)
  timer.unref()
  tick()
  return () => clearInterval(timer)
}
