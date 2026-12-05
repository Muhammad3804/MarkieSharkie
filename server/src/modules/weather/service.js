import { pool } from '../../db/pool.js'
import { withTransaction } from '../../db/withTransaction.js'
import { notFoundError } from '../../lib/AppError.js'
import { logger } from '../../lib/logger.js'
import { getForecast } from '../../integrations/weather.js'
import { shortDay } from '../bookings/format.js'
import { notify } from '../notifications/notify.js'
import { assess, eventWindow } from './assess.js'
import * as repo from './repository.js'

// EUC-32 View Weather Advisory (REQ-46; srs-alignment #3, #50).
//   1    confirmed bookings at an outdoor / semi-outdoor venue or hall, event within the forecast's 5 days
//   2    one forecast per venue per run (OpenWeatherMap free plan; fake without a key)
//   2.1  the service is down -> the check is recorded as failed and retried later (30 min, doubling, up to 6 h)
//   3    heavy rain or a thunderstorm in the event's hours? (assess.js)
//   3.1  good forecast -> no advisory (an earlier one is marked cleared: "now looks better")
//   4    advisory saved (one per booking, date and condition) and the customer notified once
//   5-6  the customer reads it on the booking and asks the venue for a covered or indoor backup
// Runs every 30 minutes (jobs.js) and on demand (npm run weather:check). Each booking is checked again 6 hours after
// a good check (3 hours on the last day). Never touches the booking itself.

export const FORECAST_DAYS = 5
const iso = (value) => (value instanceof Date ? value.toISOString() : (value ?? null))
const LABEL = { thunderstorm: 'thunderstorm', heavy_rain: 'heavy rain' }

function messageFor(b, finding) {
  const d = finding.details
  const what = finding.condition === 'thunderstorm' ? 'Thunderstorms are' : 'Heavy rain is'
  const rain = d.rainMm >= 1 ? `, about ${Math.round(d.rainMm)} mm of rain` : ''
  const wind = d.windKph >= 40 ? ` and gusts up to ${d.windKph} km/h` : ''
  return `${what} forecast in ${b.venue_city} during your event on ${shortDay(b.event_date)}: ${d.rainChance}% chance${rain}${wind}. Ask ${b.venue_name} for a covered or indoor backup.`
}

const nextAfterOk = (b) => (b.days_until <= 1 ? 180 : 360)
const nextAfterFailure = (attempts) => Math.min(30 * 2 ** Math.max(0, attempts - 1), 360)

// Steps 3-4 for one booking with its forecast. One booking at a time (advisory lock), so two runs can't notify twice.
async function applyForecast(b, forecast) {
  const window = eventWindow(b.event_date, b.start_time, b.end_time)
  const { inRange, summary, found } = assess(forecast.entries, window)
  return withTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`weather:${b.booking_id}`])
    if (!inRange) {
      await repo.saveCheck(client, { bookingId: b.booking_id, status: 'out_of_range', inMinutes: 360 })
      return { outOfRange: 1 }
    }
    const before = new Map((await repo.lockAdvisories(client, b.booking_id)).map((a) => [a.condition, a]))
    let raised = 0
    for (const f of found) {
      const message = messageFor(b, f)
      await repo.upsertAdvisory(client, {
        bookingId: b.booking_id,
        forecastDate: b.event_date,
        condition: f.condition,
        rainProbability: f.rainProbability,
        severity: f.severity,
        message,
        details: { ...f.details, source: forecast.source },
      })
      const prev = before.get(f.condition)
      if (!prev || prev.cleared_at) {
        raised++
        await notify(client, {
          userId: b.customer_id,
          type: 'weather',
          kind: 'weather.advisory',
          title: `Weather advisory: ${LABEL[f.condition]} expected`,
          message,
          link: '/bookings',
          bookingId: b.booking_id,
        })
      }
    }
    const cleared = await repo.clearOthers(client, { bookingId: b.booking_id, keep: found.map((f) => f.condition) })
    if (cleared.length && !found.length)
      await notify(client, {
        userId: b.customer_id,
        type: 'weather',
        kind: 'weather.cleared',
        title: 'Weather update: the forecast looks better',
        message: `The latest forecast for ${b.event_name || 'your event'} on ${shortDay(b.event_date)} no longer shows ${cleared.map((c) => LABEL[c]).join(' or ')}. We’ll keep checking until the day.`,
        link: '/bookings',
        bookingId: b.booking_id,
      })
    await repo.saveCheck(client, {
      bookingId: b.booking_id,
      status: 'ok',
      inMinutes: nextAfterOk(b),
      summary: { ...summary, source: forecast.source },
    })
    return { checked: 1, raised, cleared: cleared.length }
  })
}

// One pass over the due bookings. -> { checked, raised, cleared, failed, outOfRange }
export async function runWeatherChecks({ limit = 200 } = {}) {
  const due = await repo.dueBookings(pool, { days: FORECAST_DAYS, limit })
  const totals = { checked: 0, raised: 0, cleared: 0, failed: 0, outOfRange: 0 }
  const byPlace = new Map()
  for (const b of due) {
    const key = `${b.lat},${b.lng}`
    if (!byPlace.has(key)) byPlace.set(key, [])
    byPlace.get(key).push(b)
  }
  for (const bookings of byPlace.values()) {
    const { lat, lng } = bookings[0]
    let forecast = null
    let error = null
    try {
      forecast = await getForecast({ lat: Number(lat), lng: Number(lng) })
    } catch (err) {
      error = String(err?.message ?? 'weather service unavailable').slice(0, 200)
    }
    for (const b of bookings) {
      if (!forecast) {
        const check = await repo.findCheck(pool, b.booking_id)
        const attempts = check?.status === 'failed' ? check.attempts : 0
        totals.failed++
        await repo.saveCheck(pool, {
          bookingId: b.booking_id,
          status: 'failed',
          inMinutes: nextAfterFailure(attempts + 1),
          attempts: attempts + 1,
          error,
        })
        continue
      }
      const r = await applyForecast(b, forecast)
      for (const [k, v] of Object.entries(r)) totals[k] += v
    }
    if (error) logger.warn({ err: { message: error }, venues: 1 }, 'weather forecast unavailable; will retry') // no key
  }
  return totals
}

// One booking now, whether due or not (if it qualifies: confirmed, outdoor, located). For on-demand checks and
// demos. -> the same totals as a run, or null when the booking isn't watched.
export async function checkBookingNow(bookingId) {
  const b = await repo.bookingPlace(pool, bookingId)
  if (!b || b.status !== 'confirmed' || !b.outdoor || b.lat === null) return null
  const forecast = await getForecast({ lat: Number(b.lat), lng: Number(b.lng) })
  return applyForecast(b, forecast)
}

// ---------------------------------------------------------------- reads (EUC-32 step 5)

function toAdvisory(a) {
  return {
    id: a.advisory_id,
    date: a.forecast_date,
    condition: a.condition,
    severity: a.severity,
    rainChance: a.rain_probability === null ? null : Math.round(a.rain_probability * 100),
    message: a.message,
    details: a.details ?? null,
    issuedAt: iso(a.issued_at),
    updatedAt: iso(a.updated_at),
    clearedAt: iso(a.cleared_at),
    active: !a.cleared_at,
  }
}

// The booking's customer or its venue's owner (anyone else 404): whether it's watched, the last check and its
// forecast summary, and the advisories (active first).
export async function getBookingWeather(user, bookingId) {
  const b = await repo.bookingPlace(pool, bookingId)
  if (!b || (b.customer_id !== user.id && b.owner_id !== user.id)) throw notFoundError('We couldn’t find that booking.')
  const [check, rows] = await Promise.all([repo.findCheck(pool, bookingId), repo.advisories(pool, bookingId)])
  const watched = b.outdoor && b.lat !== null
  return {
    weather: {
      watched,
      reason: !b.outdoor
        ? 'indoor'
        : b.lat === null
          ? 'no_location'
          : b.days_until > FORECAST_DAYS
            ? 'too_early'
            : b.days_until < 0
              ? 'past'
              : null,
      checksFromDays: FORECAST_DAYS,
      check: check
        ? {
            status: check.status,
            checkedAt: iso(check.checked_at),
            nextCheckAt: iso(check.next_check_at),
            summary: check.summary,
          }
        : null,
      advisories: rows.map(toAdvisory),
    },
  }
}
