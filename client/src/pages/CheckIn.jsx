import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { endSession, loadSession, openSession, scanTicket, sessionStatus } from '../api/checkin.js'
import QrScanner from '../features/checkin/QrScanner.jsx'
import { formatLongDate } from '../features/invitations/format.js'

// /checkin: the attendant at the entrance (EUC-28, REQ-41, SYS-03). No account (SRS Table 7): the host's link
// (/checkin#code=XXXXX-XXXXX) or the typed access code opens check-in for that one event. Then:
//   step 2   scan a guest's QR ticket with the camera (or type the code printed under it)
//   3-6      the server answers VALID / DUPLICATE / INVALID: shown full screen in green / amber / red, with a
//            vibration, then back to scanning; the attendance count updates (also from other gates, every 15 s)
// The code in the link sits after '#', so it never reaches a server log; it is removed from the address bar.

const time = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Karachi' })
const POLL_MS = 15_000
const VALID_SHOWN_MS = 2600

// What the page starts from: the code in the link (then removed from the address bar), or this tab's session.
function bootState() {
  const code = new URLSearchParams(window.location.hash.slice(1)).get('code')
  if (code) window.history.replaceState(null, '', window.location.pathname)
  return { code, saved: code ? null : loadSession() }
}

export default function CheckIn() {
  const [boot] = useState(bootState)
  const [phase, setPhase] = useState(() => ({ name: boot.code ? 'opening' : boot.saved ? 'starting' : 'code' }))
  const [notice, setNotice] = useState('')

  const open = useCallback(
    (code) =>
      openSession(code)
        .then((data) => setPhase({ name: 'ready', token: data.token, data }))
        .catch((error) => {
          setNotice(error?.message ?? 'We couldn’t open check-in. Try again.')
          setPhase({ name: 'code' })
        }),
    [],
  )
  const begin = (code) => {
    setPhase({ name: 'opening' })
    open(code)
  }

  useEffect(() => {
    if (boot.code) {
      open(boot.code)
      return
    }
    if (!boot.saved) return
    sessionStatus(boot.saved.token)
      .then((data) => setPhase({ name: 'ready', token: boot.saved.token, data }))
      .catch((error) => {
        endSession()
        if (error?.code === 'SESSION_ENDED') setNotice(error.message)
        setPhase({ name: 'code' })
      })
  }, [boot, open])

  return (
    <main className="min-h-dvh bg-surface">
      <title>Guest check-in · MarkieSharkie</title>
      {phase.name === 'ready' ? (
        <Desk
          token={phase.token}
          initial={phase.data}
          onEnded={(message) => {
            endSession()
            setNotice(message ?? '')
            setPhase({ name: 'code' })
          }}
        />
      ) : (
        <CodeForm busy={phase.name !== 'code'} notice={notice} onSubmit={begin} />
      )}
    </main>
  )
}

function CodeForm({ busy, notice, onSubmit }) {
  const id = useId()
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  return (
    <div className="mx-auto flex min-h-dvh max-w-[440px] flex-col justify-center px-4 py-10">
      <div className="rounded-[28px] border border-line bg-white px-6 py-8 shadow-modal">
        <p className="text-[13px] font-semibold uppercase tracking-wide text-primary">Guest check-in</p>
        <h1 className="mt-1 font-heading text-[26px] font-semibold leading-tight text-ink-strong">Enter your access code</h1>
        <p className="mt-2 text-[15px] text-muted-warm">The host sent you a check-in link with a code like K7Q4M-2XPRT. Opening the link fills it in for you.</p>
        <form
          noValidate
          className="mt-5 flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (busy) return
            if (code.replace(/[\s-]/g, '').length !== 10) {
              setError('The code has 10 letters and numbers, like K7Q4M-2XPRT.')
              return
            }
            setError('')
            onSubmit(code)
          }}
        >
          <label htmlFor={`${id}-code`} className="text-[14px] font-semibold text-ink-strong">
            Access code
          </label>
          <input
            id={`${id}-code`}
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            autoComplete="one-time-code"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={14}
            placeholder="XXXXX-XXXXX"
            aria-invalid={Boolean(error || notice) || undefined}
            aria-describedby={`${id}-note`}
            className="h-14 rounded-xl border border-outline-strong px-4 text-center font-mono text-[22px] tracking-[0.2em] text-ink-strong placeholder:text-placeholder focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-primary aria-[invalid=true]:border-danger"
          />
          <p id={`${id}-note`} role={error || notice ? 'alert' : undefined} className="text-[14px] text-danger empty:hidden">
            {error || notice}
          </p>
          <button type="submit" aria-disabled={busy || undefined} className="min-h-12 cursor-pointer rounded-xl bg-primary px-5 text-[16px] font-semibold text-white hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary aria-disabled:opacity-60">
            {busy ? 'Opening…' : 'Open check-in'}
          </button>
        </form>
      </div>
      <p className="mt-6 text-center text-[13px] text-muted-warm">
        <Link to="/" className="underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-primary">
          MarkieSharkie
        </Link>
      </p>
    </div>
  )
}

const STYLES = {
  valid: { bg: 'bg-[#0f7a3d]', title: 'Valid', icon: '✓' },
  duplicate: { bg: 'bg-[#b45309]', title: 'Already checked in', icon: '!' },
  invalid: { bg: 'bg-[#b91c1c]', title: 'Invalid', icon: '✕' },
}

function Desk({ token, initial, onEnded }) {
  const id = useId()
  const [data, setData] = useState(initial)
  const [result, setResult] = useState(null)
  const [banner, setBanner] = useState('')
  const [checking, setChecking] = useState(false)
  const [manual, setManual] = useState('')
  const dismissRef = useRef(null)
  const { event, attendance, attendant } = data
  const open = event.window.state === 'open'

  const refresh = useCallback(
    () =>
      sessionStatus(token)
        .then(setData)
        .catch((error) => {
          if (error?.status === 401) onEnded(error.message)
        }),
    [token, onEnded],
  )
  useEffect(() => {
    const timer = setInterval(refresh, POLL_MS)
    return () => clearInterval(timer)
  }, [refresh])

  const dismiss = useCallback(() => {
    clearTimeout(dismissRef.current)
    setResult(null)
  }, [])

  const check = useCallback(
    async (code) => {
      if (checking || result) return
      setChecking(true)
      setBanner('')
      try {
        const r = await scanTicket(token, code)
        setResult(r)
        setData((d) => ({ ...d, attendance: r.attendance, recent: [{ id: r.scannedAt, result: r.result, at: r.scannedAt, guestName: r.guest?.name ?? null }, ...d.recent].slice(0, 10) }))
        navigator.vibrate?.(r.result === 'valid' ? 120 : [80, 60, 80, 60, 200])
        if (r.result === 'valid') dismissRef.current = setTimeout(() => setResult(null), VALID_SHOWN_MS)
      } catch (error) {
        if (error?.status === 401) onEnded(error.message)
        else if (error?.code === 'CHECKIN_NOT_OPEN' || error?.code === 'CHECKIN_CLOSED' || error?.code === 'QR_DISABLED' || error?.code === 'EVENT_CANCELLED') {
          setBanner(error.message)
          refresh()
        } else setBanner(error?.message ?? 'That didn’t go through. Scan again.')
      } finally {
        setChecking(false)
      }
    },
    [checking, result, token, onEnded, refresh],
  )

  useEffect(() => () => clearTimeout(dismissRef.current), [])

  return (
    <div className="mx-auto flex w-full max-w-[560px] flex-col gap-4 px-4 pb-10 pt-5">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] font-semibold uppercase tracking-wide text-primary">Guest check-in · {attendant.name}</p>
          <h1 className="break-words font-heading text-[22px] font-semibold leading-tight text-ink-strong">{event.title}</h1>
          <p className="text-[14px] text-muted-warm">
            {formatLongDate(event.date)} · {event.venueName}
            {event.hallName ? `, ${event.hallName}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onEnded('')}
          className="min-h-11 shrink-0 cursor-pointer rounded-xl border border-line bg-white px-3 text-[14px] font-medium text-ink-strong hover:border-ink-strong focus-visible:outline-2 focus-visible:outline-primary"
        >
          End
        </button>
      </header>

      <section aria-label="Attendance" aria-live="polite" className="grid grid-cols-3 gap-2 text-center">
        {[
          ['Checked in', attendance.checkedIn],
          ['Invited', attendance.invited],
          ['People in', attendance.peopleIn],
        ].map(([label, value]) => (
          <div key={label} className="rounded-2xl bg-white px-2 py-3">
            <p className="font-heading text-[26px] font-semibold tabular-nums text-ink-strong">{value}</p>
            <p className="text-[12px] text-muted-warm">{label}</p>
          </div>
        ))}
      </section>

      {!open && (
        <p role="status" className="rounded-2xl bg-pending-bg px-4 py-3 text-[15px] text-pending">
          {event.window.state === 'closed' ? 'Check-in for this event has closed.' : `Check-in opens on the event day, ${formatLongDate(event.date)}. You can try the camera now; scans count from the event day.`}
        </p>
      )}
      {!event.qrEnabled && <p className="rounded-2xl bg-pending-bg px-4 py-3 text-[15px] text-pending">The host has turned QR check-in off for this event.</p>}
      {banner && (
        <p role="alert" className="rounded-2xl bg-danger-bg px-4 py-3 text-[15px] text-danger">
          {banner}
        </p>
      )}

      <QrScanner onCode={check} paused={Boolean(result) || checking} />
      <p className="text-center text-[14px] text-muted-warm">{checking ? 'Checking…' : 'Point the camera at the guest’s QR code.'}</p>

      <form
        noValidate
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (manual.trim()) {
            check(manual)
            setManual('')
          }
        }}
      >
        <label htmlFor={`${id}-manual`} className="sr-only">
          Ticket code
        </label>
        <input
          id={`${id}-manual`}
          value={manual}
          onChange={(e) => setManual(e.target.value.toUpperCase())}
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="Or type the code: MS-XXXX-XXXX-XXXX"
          className="h-12 min-w-0 grow rounded-xl border border-outline-strong bg-white px-3 font-mono text-[15px] text-ink-strong placeholder:font-sans placeholder:text-placeholder focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-primary"
        />
        <button type="submit" className="min-h-12 shrink-0 cursor-pointer rounded-xl bg-primary px-5 text-[15px] font-semibold text-white hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          Check
        </button>
      </form>

      {data.recent.length > 0 && (
        <section aria-labelledby={`${id}-recent`}>
          <h2 id={`${id}-recent`} className="text-[15px] font-semibold text-ink-strong">
            Your latest scans
          </h2>
          <ul className="mt-2 divide-y divide-line rounded-2xl bg-white">
            {data.recent.map((s) => (
              <li key={`${s.id}-${s.at}`} className="flex items-center justify-between gap-2 px-4 py-2.5 text-[14px]">
                <span className="min-w-0 truncate font-medium text-ink-strong">{s.guestName ?? 'Unknown code'}</span>
                <span className="shrink-0 text-muted-warm">
                  {STYLES[s.result].title} · {time.format(new Date(s.at))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {result && <ResultScreen result={result} onDone={dismiss} />}
    </div>
  )
}

// Full screen, high contrast, readable at arm's length; text carries the meaning, colour only reinforces it.
function ResultScreen({ result: r, onDone }) {
  const s = STYLES[r.result]
  const button = useRef(null)
  useEffect(() => {
    button.current?.focus()
  }, [])
  return (
    <div role="alertdialog" aria-modal="true" aria-labelledby="scan-result-title" aria-describedby="scan-result-detail" className={`fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 px-6 text-center text-white ${s.bg}`}>
      <span aria-hidden="true" className="grid size-24 place-items-center rounded-full bg-white/20 text-[56px] font-bold leading-none">
        {s.icon}
      </span>
      <h2 id="scan-result-title" className="font-heading text-[40px] font-bold leading-tight">
        {s.title}
      </h2>
      <div id="scan-result-detail" className="max-w-[30ch] text-[20px] leading-snug">
        {r.result === 'valid' && (
          <>
            <p className="text-[26px] font-semibold">{r.guest.name}</p>
            {r.guest.partySize > 1 && <p className="mt-1">Party of {r.guest.partySize}</p>}
            {r.guest.reply === 'no' && <p className="mt-1 text-[17px]">They had replied they can’t make it.</p>}
          </>
        )}
        {r.result === 'duplicate' && (
          <>
            <p className="text-[24px] font-semibold">{r.guest.name}</p>
            <p className="mt-1">
              Came in at {time.format(new Date(r.firstCheckedInAt))}
              {r.firstCheckedInBy ? ` (${r.firstCheckedInBy})` : ''}. Don’t let this code in twice.
            </p>
          </>
        )}
        {r.result === 'invalid' && <p>{r.message} Don’t allow entry on this code.</p>}
      </div>
      <button ref={button} type="button" onClick={onDone} className="mt-4 min-h-14 cursor-pointer rounded-2xl bg-white px-8 text-[18px] font-semibold text-ink-strong focus-visible:outline-4 focus-visible:outline-offset-4 focus-visible:outline-white">
        Scan next guest
      </button>
    </div>
  )
}
