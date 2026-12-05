// REQ-46 / EUC-32 step 3: does the forecast for the event's hours show heavy rain or a thunderstorm? Pure (no I/O),
// so the rules are easy to test and explain.
//
// The window is the event's own hours (Pakistan time) plus the 2 hours before (setting up, guests arriving). A
// 3-hour forecast step counts if it overlaps that window. OpenWeatherMap weather codes:
//   2xx thunderstorm                         -> 'thunderstorm' when the chance of rain (pop) is at least 30%
//   502-504, 522, 531 heavy rain, or >= 7.5 mm in a 3-hour step   -> 'heavy_rain' when pop is at least 40%
// One warning per event: a thunderstorm already covers its rain, so heavy rain is only reported when there's no storm.
// Light or moderate rain, clouds, heat or wind alone make no advisory (EUC-32 3.1: a good forecast creates nothing).

const HEAVY_RAIN_CODES = new Set([502, 503, 504, 522, 531])
const VIOLENT_STORM_CODES = new Set([202, 212, 221, 232])
const BEFORE_MS = 2 * 3_600_000

// 'YYYY-MM-DD' + 'HH:MM' in Pakistan (UTC+5, no daylight saving) -> epoch ms. An end time not after the start (a
// slot running past midnight) is on the next day.
export function eventWindow(date, startTime, endTime) {
  const start = Date.parse(`${date}T${startTime}:00+05:00`)
  let end = Date.parse(`${date}T${endTime}:00+05:00`)
  if (end <= start) end += 86_400_000
  return { from: start - BEFORE_MS, start, end }
}

const pct = (p) => Math.round(p * 100)
const round1 = (n) => Math.round(n * 10) / 10

// -> { inRange, summary, found: [{ condition, severity, rainProbability, details }] }
export function assess(entries, window) {
  const steps = entries.filter((e) => {
    const from = Date.parse(e.at)
    return from < window.end && from + e.hours * 3_600_000 > window.from
  })
  const lastEnd = entries.length ? Math.max(...entries.map((e) => Date.parse(e.at) + e.hours * 3_600_000)) : 0
  // The forecast must reach the start of the event; otherwise it's too early to say (checked again later).
  if (!steps.length || lastEnd < window.start) return { inRange: false, summary: null, found: [] }

  const maxPop = Math.max(...steps.map((s) => s.pop))
  const rainMm = round1(steps.reduce((sum, s) => sum + (s.rainMm ?? 0), 0))
  const worst = [...steps].sort((a, b) => rank(b) - rank(a))[0]
  const summary = {
    description: worst.description || worst.main,
    main: worst.main,
    rainChance: pct(maxPop),
    rainMm,
    windKph: Math.max(...steps.map((s) => s.windKph ?? 0)),
    tempC: { min: Math.min(...steps.map((s) => s.tempC)), max: Math.max(...steps.map((s) => s.tempC)) },
    from: new Date(Math.max(window.from, Date.parse(steps[0].at))).toISOString(),
    to: new Date(window.end).toISOString(),
  }

  const found = []
  const storms = steps.filter((s) => s.weatherId >= 200 && s.weatherId < 300 && s.pop >= 0.3)
  if (storms.length) {
    const pop = Math.max(...storms.map((s) => s.pop))
    found.push({
      condition: 'thunderstorm',
      severity: storms.some((s) => VIOLENT_STORM_CODES.has(s.weatherId)) || pop >= 0.8 ? 'severe' : 'high',
      rainProbability: pop,
      details: detailsOf(storms),
    })
  }
  const heavy = steps.filter((s) => (HEAVY_RAIN_CODES.has(s.weatherId) || (s.rainMm ?? 0) >= 7.5) && s.pop >= 0.4)
  if (heavy.length && !storms.length) {
    const pop = Math.max(...heavy.map((s) => s.pop))
    const mm = heavy.reduce((sum, s) => sum + (s.rainMm ?? 0), 0)
    found.push({
      condition: 'heavy_rain',
      severity: mm >= 15 || heavy.some((s) => s.weatherId >= 503) ? 'high' : 'moderate',
      rainProbability: pop,
      details: detailsOf(heavy),
    })
  }
  return { inRange: true, summary, found }
}

// Thunderstorms first, then heavy rain, then other rain, then the rest (for the summary's wording).
function rank(s) {
  if (s.weatherId >= 200 && s.weatherId < 300) return 4
  if (HEAVY_RAIN_CODES.has(s.weatherId)) return 3
  if (s.weatherId >= 300 && s.weatherId < 600) return 2
  return s.weatherId === 800 ? 0 : 1
}

function detailsOf(steps) {
  return {
    hours: steps.map((s) => ({ at: s.at, description: s.description, pop: pct(s.pop), rainMm: round1(s.rainMm ?? 0) })),
    rainChance: pct(Math.max(...steps.map((s) => s.pop))),
    rainMm: round1(steps.reduce((sum, s) => sum + (s.rainMm ?? 0), 0)),
    windKph: Math.max(...steps.map((s) => s.windKph ?? 0)),
  }
}
