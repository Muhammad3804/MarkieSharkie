// npm run weather:check -> runs one weather advisory pass now (EUC-32), against the dev database. Handy for a demo:
// with no OPENWEATHER_API_KEY, WEATHER_FAKE_FORECAST=storm makes the fake forecast show a thunderstorm.
// Only bookings that are due are checked (never checked, or past their next check time).
import { pool } from '../src/db/pool.js'
import { runWeatherChecks } from '../src/modules/weather/service.js'
import { env } from '../src/config/env.js'

const result = await runWeatherChecks()
console.log(
  `[weather] ${env.weather.provider === 'fake' ? `fake forecast (${env.weather.fakeForecast})` : 'OpenWeatherMap'}:`,
  result,
)
await pool.end()
