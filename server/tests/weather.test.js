import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bearer } from './helpers/app.js'
import { count, one, pool, resetDb } from './helpers/db.js'
import { signedIn } from './helpers/factories.js'
import { bookingFor, liveVenue } from './helpers/bookings.js'
import { useTempStorage } from './helpers/venues.js'
import { setImageDetector } from '../src/integrations/imageDetection.js'
import { setWeatherForecaster } from '../src/integrations/weather.js'
import { settleVerifications } from '../src/modules/venues/imageVerification.js'
import { assess, eventWindow } from '../src/modules/weather/assess.js'
import { runWeatherChecks } from '../src/modules/weather/service.js'

// EUC-32 View Weather Advisory (REQ-46; srs-alignment #50). The forecaster is swapped in: no real API calls.

let storage
beforeAll(() => {
  storage = useTempStorage()
})
afterAll(() => storage.cleanup())
beforeEach(async () => {
  await resetDb()
  setImageDetector(async () => ({ score: 0.05 }))
})
afterEach(async () => {
  await settleVerifications()
  setImageDetector(null)
  setWeatherForecaster(null)
})

const auth = (s) => ['Authorization', bearer(s.accessToken)]
const HOUR = 3_600_000

// 40 three-hour steps from now, all alike (or shaped by `at(i, startMs)`).
function forecast(step, { at = null, length = 40 } = {}) {
  const start = Math.floor(Date.now() / (3 * HOUR)) * 3 * HOUR
  return {
    source: 'test',
    entries: Array.from({ length }, (_, i) => ({
      at: new Date(start + i * 3 * HOUR).toISOString(),
      hours: 3,
      tempC: 24,
      windKph: 15,
      rainMm: 0,
      pop: 0.05,
      weatherId: 800,
      main: 'Clear',
      description: 'clear sky',
      ...step,
      ...(at ? at(i, start + i * 3 * HOUR) : {}),
    })),
  }
}
const STORM = { weatherId: 211, main: 'Thunderstorm', description: 'thunderstorm', pop: 0.9, rainMm: 9, windKph: 45 }
const HEAVY = { weatherId: 502, main: 'Rain', description: 'heavy intensity rain', pop: 0.8, rainMm: 12 }
const CLEAR = {}

// An outdoor venue with a confirmed booking `days` ahead for a fresh customer.
async function outdoorBooking({ days = 2, venueType = 'outdoor', confirm = true, v: venue = null } = {}) {
  const v = venue ?? (await liveVenue())
  await pool.query(`UPDATE venues SET venue_type = $2::venue_type WHERE venue_id = $1`, [v.venueId, venueType])
  const customer = await signedIn(v.agent, 'customer')
  const { bookingId } = await bookingFor(v, customer, { days, confirm })
  return { v, customer, bookingId }
}
const makeDue = () => pool.query(`UPDATE weather_checks SET next_check_at = now() - interval '1 minute'`)
const notices = async (userId) =>
  (
    await pool.query(
      `SELECT kind, title, message FROM notifications WHERE user_id = $1 AND type = 'weather' ORDER BY sent_at`,
      [userId],
    )
  ).rows

describe('assess (EUC-32 step 3)', () => {
  const window = eventWindow('2027-01-09', '19:00', '23:00')
  const at = (iso, step) => ({
    at: iso,
    hours: 3,
    tempC: 15,
    windKph: 10,
    rainMm: 0,
    pop: 0.1,
    weatherId: 800,
    main: 'Clear',
    description: 'clear',
    ...step,
  })

  it('a thunderstorm during the event (or the 2 hours before) makes an advisory; before that it doesn’t count', () => {
    // 19:00 PKT = 14:00 UTC; the window starts at 12:00 UTC.
    const entries = [
      at('2027-01-09T06:00:00Z', STORM),
      at('2027-01-09T12:00:00Z', CLEAR),
      at('2027-01-09T15:00:00Z', STORM),
    ]
    const r = assess(entries, window)
    expect(r.inRange).toBe(true)
    expect(r.found).toHaveLength(1)
    expect(r.found[0]).toMatchObject({ condition: 'thunderstorm', severity: 'severe' })
    expect(r.found[0].details.hours.map((h) => h.at)).toEqual(['2027-01-09T15:00:00Z'])
    expect(r.summary).toMatchObject({ description: 'thunderstorm', rainChance: 90 })
    expect(
      assess(
        [at('2027-01-09T06:00:00Z', STORM), at('2027-01-09T12:00:00Z', CLEAR), at('2027-01-09T15:00:00Z', CLEAR)],
        window,
      ).found,
    ).toEqual([])
  })

  it('heavy rain by code or by amount; light rain, low chances and clouds make none', () => {
    const one = (step) => assess([at('2027-01-09T15:00:00Z', step)], window).found
    expect(one(HEAVY)[0]).toMatchObject({ condition: 'heavy_rain', severity: 'moderate' })
    expect(one({ weatherId: 501, pop: 0.7, rainMm: 16 })[0]).toMatchObject({
      condition: 'heavy_rain',
      severity: 'high',
    })
    expect(one({ weatherId: 500, pop: 0.9, rainMm: 2 })).toEqual([])
    expect(one({ ...HEAVY, pop: 0.2 })).toEqual([])
    expect(one({ ...STORM, pop: 0.1 })).toEqual([])
    expect(one({ weatherId: 804, pop: 0.3 })).toEqual([])
  })

  it('a forecast that ends before the event is "too early to say"', () => {
    expect(assess([at('2027-01-08T15:00:00Z', STORM)], window)).toEqual({ inRange: false, summary: null, found: [] })
  })

  it('a slot running past midnight ends the next day', () => {
    const w = eventWindow('2027-01-09', '20:00', '01:00')
    expect(w.end - w.start).toBe(5 * HOUR)
  })
})

describe('EUC-32 steps 1-4', () => {
  it('a thunderstorm on the event day: advisory saved, customer notified once, shown on the booking', async () => {
    const { v, customer, bookingId } = await outdoorBooking({ days: 2 })
    setWeatherForecaster(async () => forecast(STORM))
    expect(await runWeatherChecks()).toMatchObject({ checked: 1, raised: 1, failed: 0 })

    const advisory = await one(
      `SELECT condition, severity, rain_probability, message, details FROM weather_advisories WHERE booking_id = $1`,
      [bookingId],
    )
    expect(advisory).toMatchObject({ condition: 'thunderstorm', severity: 'severe' })
    expect(advisory.message).toMatch(
      /^Thunderstorms are forecast in .+ during your event on .+: 90% chance, about \d+ mm of rain and gusts up to 45 km\/h\. Ask .+ for a covered or indoor backup\.$/,
    )
    expect(advisory.details.hours.length).toBeGreaterThan(0)
    const [n] = await notices(customer.user.id)
    expect(n).toMatchObject({ kind: 'weather.advisory', title: 'Weather advisory: thunderstorm expected' })

    // On the booking (My bookings) and the weather endpoint, for the customer and the owner.
    const mine = await v.agent.get(`/api/bookings/${bookingId}`).set(...auth(customer))
    expect(mine.body.booking).toMatchObject({
      outdoor: true,
      weather: { advisory: { condition: 'thunderstorm', severity: 'severe', rainChance: 90 } },
    })
    expect(mine.body.booking.venuePhone).toMatch(/^\+923\d{9}$/) // EUC-32 step 6: call the venue
    const w = await v.agent.get(`/api/bookings/${bookingId}/weather`).set(...auth(customer))
    expect(w.body.weather).toMatchObject({ watched: true, reason: null, check: { status: 'ok' } })
    expect(w.body.weather.advisories[0]).toMatchObject({ condition: 'thunderstorm', active: true })
    expect((await v.agent.get(`/api/bookings/${bookingId}/weather`).set(...auth(v.owner))).status).toBe(200)
    const stranger = await signedIn(v.agent, 'customer')
    expect((await v.agent.get(`/api/bookings/${bookingId}/weather`).set(...auth(stranger))).status).toBe(404)

    // Not due again for 6 hours; when it is, the same storm is refreshed, not notified twice.
    expect((await runWeatherChecks()).checked).toBe(0)
    await makeDue()
    await runWeatherChecks()
    expect(await notices(customer.user.id)).toHaveLength(1)
    expect(await count('SELECT count(*) FROM weather_advisories')).toBe(1)
  })

  it('step 3.1: a good forecast creates nothing; a later good forecast clears an advisory (customer told)', async () => {
    const { customer, bookingId, v } = await outdoorBooking({ days: 1 })
    setWeatherForecaster(async () => forecast(CLEAR))
    expect(await runWeatherChecks()).toMatchObject({ checked: 1, raised: 0 })
    expect(await count('SELECT count(*) FROM weather_advisories')).toBe(0)
    expect(await notices(customer.user.id)).toEqual([])
    const booking = (await v.agent.get(`/api/bookings/${bookingId}`).set(...auth(customer))).body.booking
    expect(booking.weather).toMatchObject({
      advisory: null,
      check: { status: 'ok', summary: { description: 'clear sky', rainChance: 5 } },
    })

    await makeDue()
    setWeatherForecaster(async () => forecast(HEAVY))
    expect((await runWeatherChecks()).raised).toBe(1)
    await makeDue()
    setWeatherForecaster(async () => forecast(CLEAR))
    expect((await runWeatherChecks()).cleared).toBe(1)
    expect((await one(`SELECT cleared_at IS NOT NULL AS cleared FROM weather_advisories`)).cleared).toBe(true)
    expect((await notices(customer.user.id)).map((n) => n.kind)).toEqual(['weather.advisory', 'weather.cleared'])
    // If it comes back, the customer hears again.
    await makeDue()
    setWeatherForecaster(async () => forecast(HEAVY))
    expect((await runWeatherChecks()).raised).toBe(1)
    expect((await notices(customer.user.id)).map((n) => n.kind)).toEqual([
      'weather.advisory',
      'weather.cleared',
      'weather.advisory',
    ])
  })

  it('step 2.1: the service down -> recorded as failed, retried later with a growing wait, then works', async () => {
    const { bookingId } = await outdoorBooking({ days: 2 })
    setWeatherForecaster(async () => {
      throw new Error('openweathermap: timed out')
    })
    expect(await runWeatherChecks()).toMatchObject({ failed: 1, checked: 0 })
    const first = await one(
      `SELECT status, attempts, last_error, round(extract(epoch FROM next_check_at - checked_at) / 60) AS wait FROM weather_checks WHERE booking_id = $1`,
      [bookingId],
    )
    expect(first).toMatchObject({ status: 'failed', attempts: 1, last_error: 'openweathermap: timed out', wait: '30' })
    await makeDue()
    await runWeatherChecks()
    expect(
      await one(
        `SELECT attempts, round(extract(epoch FROM next_check_at - checked_at) / 60) AS wait FROM weather_checks`,
      ),
    ).toEqual({ attempts: 2, wait: '60' })
    await makeDue()
    setWeatherForecaster(async () => forecast(STORM))
    expect((await runWeatherChecks()).raised).toBe(1)
    expect(await one(`SELECT status, attempts FROM weather_checks`)).toEqual({ status: 'ok', attempts: 0 })
  })

  it('step 1: only confirmed bookings at outdoor or semi-outdoor places, within the 5-day range; one call per venue', async () => {
    const indoor = await outdoorBooking({ days: 2, venueType: 'indoor' })
    const far = await outdoorBooking({ days: 10 })
    const requested = await outdoorBooking({ days: 3, confirm: false, v: far.v })
    const semi = await outdoorBooking({ days: 2, venueType: 'semi_outdoor' })
    const second = await outdoorBooking({ days: 3, venueType: 'semi_outdoor', v: semi.v })
    let calls = 0
    setWeatherForecaster(async () => {
      calls++
      return forecast(CLEAR)
    })
    expect((await runWeatherChecks()).checked).toBe(2)
    expect(calls).toBe(1) // both bookings at the same venue share one forecast
    const checked = (await pool.query('SELECT booking_id FROM weather_checks')).rows.map((r) => r.booking_id).sort()
    expect(checked).toEqual([semi.bookingId, second.bookingId].sort())
    for (const b of [indoor, far, requested]) expect(checked).not.toContain(b.bookingId)
    // An indoor hall at an indoor venue isn't watched; a lawn (outdoor hall) at an indoor venue is.
    expect(
      (await indoor.v.agent.get(`/api/bookings/${indoor.bookingId}/weather`).set(...auth(indoor.customer))).body
        .weather,
    ).toMatchObject({ watched: false, reason: 'indoor' })
    expect(
      (await far.v.agent.get(`/api/bookings/${far.bookingId}/weather`).set(...auth(far.customer))).body.weather,
    ).toMatchObject({ watched: true, reason: 'too_early', check: null })
    await pool.query(`UPDATE halls SET setting = 'outdoor' WHERE venue_id = $1`, [indoor.v.venueId])
    expect((await runWeatherChecks()).checked).toBe(1)
  })

  it('a forecast that doesn’t reach the event yet is "out of range" and checked again later', async () => {
    const { bookingId } = await outdoorBooking({ days: 5 })
    setWeatherForecaster(async () => forecast(STORM, { length: 8 })) // only 24 hours
    expect((await runWeatherChecks()).outOfRange).toBe(1)
    expect(await one(`SELECT status FROM weather_checks WHERE booking_id = $1`, [bookingId])).toEqual({
      status: 'out_of_range',
    })
    expect(await count('SELECT count(*) FROM weather_advisories')).toBe(0)
  })
})
