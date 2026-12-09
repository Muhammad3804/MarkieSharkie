import http from 'node:http'
import { env } from './config/env.js' // validates env first; exits with a clear message if something is wrong
import { createApp } from './app.js'
import { startBookingJobs } from './modules/bookings/jobs.js'
import { startVenueJobs } from './modules/venues/jobs.js'
import { startWeatherJobs } from './modules/weather/jobs.js'
import { releaseHoldsOfCustomer } from './modules/bookings/service.js'
import { attachRealtime, closeRealtime } from './realtime/index.js'
import { pool } from './db/pool.js'
import { logger } from './lib/logger.js'

const app = createApp()
const server = http.createServer(app)
// Socket.io: live availability (REQ-16, docs/architecture.md "Real-time"), same origin rule as the REST API.
attachRealtime(server, { corsOrigin: env.clientOrigins, onCustomerGone: releaseHoldsOfCustomer })

server.listen(env.port, async () => {
  logger.info({ port: env.port, nodeEnv: env.nodeEnv }, `MarkieSharkie API listening on http://localhost:${env.port}`)
  try {
    await pool.query('SELECT 1')
  } catch (err) {
    logger.warn({ err }, 'database is not reachable yet; is `docker compose up -d --wait db` running?')
  }
  startBookingJobs() // REQ-18 hold release + expiring stale requests
  startVenueJobs() // #42 retry failed AI checks and undelivered owner emails
  startWeatherJobs() // REQ-46 weather advisories for outdoor events (EUC-32)
})

let shuttingDown = false
function shutdown(signal) {
  if (shuttingDown) return
  shuttingDown = true
  logger.info({ signal }, 'shutting down')
  setTimeout(() => process.exit(1), 10_000).unref()
  // closeRealtime also closes the HTTP server (Socket.io owns it once attached).
  closeRealtime()
    .catch(() => {})
    .finally(async () => {
      await pool.end().catch(() => {})
      process.exit(0)
    })
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
