import { env } from '../config/env.js'
import { logger } from '../lib/logger.js'

// REQ-46 weather forecast (docs/architecture.md "IWeatherForecast"). Server only: the API key never reaches the
// browser (NFR-4) and is never logged (it travels in the query string, so the URL is never logged either).
//
// forecast({ lat, lng }) -> { source, entries: [{ at, hours, weatherId, main, description, pop, rainMm, windKph,
// tempC }] } in 3-hour steps for the next ~5 days, `at` = start of the step (ISO, UTC). Throws when the service
// can't answer (timeout, network, bad key, quota); the caller then tries again later (EUC-32 2.1) and never blocks
// anything else (NFR-2).
//
// Providers:
//   openweathermap  GET https://api.openweathermap.org/data/2.5/forecast (free plan, 5 day / 3 hour), metric units
//   fake            used when OPENWEATHER_API_KEY is empty (and always in tests): WEATHER_FAKE_FORECAST decides what
//                   it says for every step: clear (default), rain (heavy rain) or storm (thunderstorm), so an
//                   advisory can be demoed without a key. Tests swap in their own with setWeatherForecaster().

const OWM_URL = 'https://api.openweathermap.org/data/2.5/forecast'
const STEP_HOURS = 3

async function openWeatherMap({ lat, lng }) {
  const { apiKey, timeoutMs } = env.weather
  const url = `${OWM_URL}?${new URLSearchParams({ lat: String(lat), lon: String(lng), units: 'metric', appid: apiKey })}`
  let response
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
  } catch (err) {
    throw new Error(err?.name === 'TimeoutError' ? 'openweathermap: timed out' : 'openweathermap: network error', {
      cause: err,
    })
  }
  const data = await response.json().catch(() => null)
  if (!response.ok || !Array.isArray(data?.list)) {
    // OpenWeatherMap's message ("Invalid API key", ...) never contains the key itself.
    throw new Error(`openweathermap: ${String(data?.message ?? `HTTP ${response.status}`).slice(0, 120)}`)
  }
  return {
    source: 'openweathermap',
    entries: data.list.map((item) => ({
      at: new Date(item.dt * 1000).toISOString(),
      hours: STEP_HOURS,
      weatherId: item.weather?.[0]?.id ?? 800,
      main: item.weather?.[0]?.main ?? 'Clear',
      description: item.weather?.[0]?.description ?? '',
      pop: typeof item.pop === 'number' ? item.pop : 0,
      rainMm: item.rain?.['3h'] ?? 0,
      windKph: Math.round((item.wind?.speed ?? 0) * 3.6),
      tempC: Math.round(item.main?.temp ?? 0),
    })),
  }
}

const FAKE = {
  clear: { weatherId: 800, main: 'Clear', description: 'clear sky', pop: 0.05, rainMm: 0, windKph: 9 },
  rain: { weatherId: 502, main: 'Rain', description: 'heavy intensity rain', pop: 0.85, rainMm: 14, windKph: 22 },
  storm: { weatherId: 211, main: 'Thunderstorm', description: 'thunderstorm', pop: 0.9, rainMm: 9, windKph: 41 },
}

// 40 steps of 3 hours from the current UTC step, like the real 5-day forecast.
async function fake() {
  const kind = FAKE[env.weather.fakeForecast] ?? FAKE.clear
  const start = Math.floor(Date.now() / (STEP_HOURS * 3_600_000)) * STEP_HOURS * 3_600_000
  return {
    source: 'fake',
    entries: Array.from({ length: 40 }, (_, i) => ({
      at: new Date(start + i * STEP_HOURS * 3_600_000).toISOString(),
      hours: STEP_HOURS,
      tempC: 18,
      ...kind,
    })),
  }
}

let forecaster = null
let announced = false
function current() {
  if (forecaster) return forecaster
  if (env.weather.provider === 'openweathermap') return openWeatherMap
  if (!announced && !env.isTest) {
    logger.info(
      `[weather] using fake adapter (${env.weather.fakeForecast}); set OPENWEATHER_API_KEY for real forecasts`,
    )
    announced = true
  }
  return fake
}

export const getForecast = (place) => current()(place)

// Tests replace the forecaster. Pass null to go back to the configured one.
export function setWeatherForecaster(fn) {
  forecaster = fn
}
