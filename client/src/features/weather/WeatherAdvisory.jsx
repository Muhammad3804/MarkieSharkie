import { formatPkMobile } from '../../lib/phone.js'

// EUC-32 steps 5-6 on a booking card: the active weather advisory (heavy rain or thunderstorm in the event's hours),
// with a "Call the venue" to ask for a covered or indoor backup. Without one, an outdoor event shows the latest
// forecast check in one quiet line, so the customer knows it's being watched. Indoor events show nothing.
// weather: booking.weather ({ advisory, check }) for outdoor places, else null.

const time = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Karachi' })
const TITLES = { thunderstorm: 'Thunderstorm expected', heavy_rain: 'Heavy rain expected' }

export default function WeatherAdvisory({ weather, venueName, venuePhone, owner = false }) {
  if (!weather) return null
  const { advisory, check } = weather
  if (advisory) {
    const severe = advisory.severity === 'severe' || advisory.severity === 'high'
    return (
      <section aria-label="Weather advisory" className={`mt-3 rounded-2xl border px-4 py-3 text-[14px] ${severe ? 'border-danger/30 bg-danger-bg' : 'border-pending/30 bg-pending-bg'}`}>
        <div className="flex items-start gap-3">
          <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={`mt-0.5 shrink-0 ${severe ? 'text-danger' : 'text-pending'}`}>
            <path d="M7 16a4 4 0 0 1-.5-7.97A5.5 5.5 0 0 1 17 7a4.5 4.5 0 0 1 .5 9M12 13l-2 4h4l-2 4" />
          </svg>
          <div className="min-w-0">
            <h4 className={`font-semibold ${severe ? 'text-danger' : 'text-pending'}`}>
              Weather advisory: {TITLES[advisory.condition] ?? 'bad weather expected'}
            </h4>
            <p className="mt-0.5 break-words text-ink">
              {owner ? advisory.message.replace(/ Ask .+ for a covered or indoor backup\.$/, ' The customer was told to ask you for a covered or indoor backup.') : advisory.message}
            </p>
            <p className="mt-1 text-[12px] text-muted-warm">Forecast updated {time.format(new Date(advisory.updatedAt))}. We check again every few hours until the day.</p>
            {!owner && venuePhone && (
              <a href={`tel:${venuePhone}`} className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-xl bg-white px-4 text-[14px] font-semibold text-ink-strong ring-1 ring-line hover:ring-ink-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                Call {venueName} · {formatPkMobile(venuePhone)}
              </a>
            )}
          </div>
        </div>
      </section>
    )
  }
  if (owner || !check) return null
  const s = check.summary
  const text =
    check.status === 'ok' && s
      ? `Forecast for your event looks fine: ${s.description}, ${s.rainChance}% chance of rain, ${s.tempC.min === s.tempC.max ? s.tempC.min : `${s.tempC.min}–${s.tempC.max}`}°C.`
      : check.status === 'failed'
        ? 'We couldn’t get the forecast just now. We’ll try again shortly.'
        : 'We’ll check the forecast as your event gets closer.'
  return (
    <p className="mt-3 flex items-center gap-2 text-[13px] text-muted-warm">
      <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="shrink-0">
        <path d="M7 18a4 4 0 0 1-.5-7.97A5.5 5.5 0 0 1 17 9a4.5 4.5 0 0 1 .5 9H7Z" />
      </svg>
      <span>
        {text}
        {check.status === 'ok' && ` Checked ${time.format(new Date(check.checkedAt))}.`}
      </span>
    </p>
  )
}
