import { logger } from '../../lib/logger.js'
import { runWeatherChecks } from './service.js'

// REQ-46 / EUC-32: checks due bookings every 30 minutes in the API process (each booking itself every 6 h, or sooner
// after a failed call). The first pass runs a minute after start, so a restart loop never floods the API.
export function startWeatherJobs({ intervalMs = 30 * 60_000, firstAfterMs = 60_000 } = {}) {
  let running = false
  const tick = async () => {
    if (running) return
    running = true
    try {
      const r = await runWeatherChecks()
      if (r.checked || r.failed || r.raised || r.cleared) logger.info(r, 'weather checks')
    } catch (err) {
      logger.warn({ err: { message: err.message } }, 'weather checks failed; will retry')
    } finally {
      running = false
    }
  }
  const first = setTimeout(tick, firstAfterMs)
  const timer = setInterval(tick, intervalMs)
  first.unref()
  timer.unref()
  return () => {
    clearTimeout(first)
    clearInterval(timer)
  }
}
