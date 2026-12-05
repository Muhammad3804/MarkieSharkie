import { useCallback, useEffect, useId, useState } from 'react'
import { InvitationError, addAttendant, getCheckIn, removeAttendant, resetAttendant, setQrCheckIn } from '../../api/invitations.js'
import Button from '../../components/ui/Button.jsx'
import ConfirmDialog from '../admin/ConfirmDialog.jsx'
import { useToast } from '../admin/toastContext.js'
import { subscribeUserEvents } from '../../lib/socket.js'
import { formatLongDate } from './format.js'

// The host's QR check-in (EUC-28, REQ-40, REQ-41) on the guests page:
//   - the on / off switch (REQ-40: guests get a QR ticket on their invitation while it's on)
//   - the attendance count, live while attendants scan (REQ-41 "give the Customer the attendance count")
//   - attendants: each gets a check-in link + access code to copy or send on WhatsApp; new link, remove
//   - the latest scans (valid, duplicate, invalid)
// onArrival() lets the page re-read its guest list when someone checks in.

const time = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Karachi' })
const RESULT = {
  valid: { label: 'Checked in', tone: 'bg-success-bg text-success' },
  duplicate: { label: 'Already used', tone: 'bg-pending-bg text-pending' },
  invalid: { label: 'Invalid', tone: 'bg-danger-bg text-danger' },
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

function windowText(w, date) {
  if (w.state === 'open') return `Check-in is open now, until ${time.format(new Date(w.closesAt))} tomorrow morning.`
  if (w.state === 'closed') return 'Check-in for this event has closed.'
  return `Check-in opens on the event day, ${formatLongDate(date)}. Attendants can open their link before then to try it.`
}

export default function CheckInPanel({ invitationId, qrEnabled, onToggled, onArrival }) {
  const id = useId()
  const toast = useToast()
  const [data, setData] = useState({ status: 'loading' })
  const [version, setVersion] = useState(0)
  const [toggling, setToggling] = useState(false)
  const [dialog, setDialog] = useState(null) // { kind: 'reset' | 'remove', attendant }
  const reload = useCallback(() => setVersion((v) => v + 1), [])

  useEffect(() => {
    let cancelled = false
    getCheckIn(invitationId)
      .then((d) => !cancelled && setData({ status: 'ready', ...d }))
      .catch(() => !cancelled && setData((s) => (s.status === 'ready' ? s : { status: 'error' })))
    return () => {
      cancelled = true
    }
  }, [invitationId, version])

  // Live arrivals: the server pushes checkin:updated to the host after each valid scan.
  useEffect(
    () =>
      subscribeUserEvents((name, event) => {
        if (name !== 'checkin:updated' || event.invitationId !== invitationId) return
        setData((s) => (s.status === 'ready' ? { ...s, attendance: event.attendance } : s))
        reload()
        onArrival?.()
      }),
    [invitationId, reload, onArrival],
  )

  async function toggle() {
    if (toggling) return
    setToggling(true)
    try {
      const { qrEnabled: next } = await setQrCheckIn(invitationId, !qrEnabled)
      onToggled(next)
      reload()
      toast(next ? 'QR check-in is on. Each guest now has a QR ticket on their invitation.' : 'QR check-in is off. Tickets are hidden from guests.')
    } catch (error) {
      toast(error instanceof InvitationError ? error.message : 'We couldn’t change QR check-in. Try again.', { tone: 'error' })
    } finally {
      setToggling(false)
    }
  }

  const ready = data.status === 'ready'
  const a = ready ? data.attendance : null
  return (
    <section aria-labelledby={`${id}-title`} className="mt-8 rounded-3xl border border-line p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 max-w-[60ch]">
          <h2 id={`${id}-title`} className="font-heading text-[22px] font-semibold text-ink-strong">
            QR check-in
          </h2>
          <p className="mt-1 text-[14px] text-muted-warm">Each guest gets a personal QR code on their invitation. Attendants at the door scan it with their phone: valid, already used or invalid, and you see who has arrived.</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={qrEnabled}
          aria-labelledby={`${id}-switch`}
          onClick={toggle}
          aria-disabled={toggling || undefined}
          className="flex min-h-11 cursor-pointer items-center gap-3 rounded-full focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
        >
          <span id={`${id}-switch`} className="text-[15px] font-semibold text-ink-strong">
            {qrEnabled ? 'On' : 'Off'}
          </span>
          <span aria-hidden="true" className={`relative block h-7 w-12 shrink-0 rounded-full transition-colors motion-reduce:transition-none ${qrEnabled ? 'bg-primary' : 'bg-outline-strong'}`}>
            <span className={`absolute left-0.5 top-0.5 size-6 rounded-full bg-white shadow transition-transform motion-reduce:transition-none ${qrEnabled ? 'translate-x-5' : 'translate-x-0'}`} />
          </span>
          <span className="sr-only">Use QR check-in</span>
        </button>
      </div>

      {data.status === 'error' && (
        <p role="alert" className="mt-4 text-[14px] text-danger">
          We couldn’t load check-in.{' '}
          <button type="button" onClick={reload} className="cursor-pointer font-semibold underline underline-offset-4">
            Try again
          </button>
        </p>
      )}

      {ready && qrEnabled && (
        <>
          <p className="mt-4 rounded-2xl bg-surface px-4 py-3 text-[14px] text-ink">{windowText(data.event.window, data.event.date)}</p>
          <dl aria-live="polite" className="mt-4 grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
            {[
              ['Checked in', `${a.checkedIn} of ${a.invited}`],
              ['People in', a.peopleIn],
              ['Expected (RSVP)', a.peopleExpected],
              ['Still to arrive', Math.max(0, a.invited - a.checkedIn)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-2xl bg-blush/60 px-3 py-3">
                <dt className="text-[13px] text-muted-warm">{label}</dt>
                <dd className="font-heading text-[24px] font-semibold tabular-nums text-ink-strong">{value}</dd>
              </div>
            ))}
          </dl>

          <h3 className="mt-6 font-heading text-[18px] font-semibold text-ink-strong">Attendants</h3>
          <p className="mt-1 text-[14px] text-muted-warm">The people at the entrance. Send each one their check-in link: it opens the scanner for this event only, no account needed.</p>
          {data.attendants.length > 0 && (
            <ul className="mt-3 grid gap-3">
              {data.attendants.map((att) => (
                <AttendantRow key={att.id} attendant={att} event={data.event} onAction={(kind) => setDialog({ kind, attendant: att })} onCopied={(what) => toast(`${what} for ${att.name} copied.`)} />
              ))}
            </ul>
          )}
          {data.event.window.state !== 'closed' && (
            <AddAttendant
              onAdd={async (name) => {
                const { attendant } = await addAttendant(invitationId, name)
                reload()
                const copied = attendant.link && (await copy(attendant.link))
                toast(copied ? `${attendant.name} added. Their check-in link is copied: send it to them.` : `${attendant.name} added. Copy their link below.`)
              }}
            />
          )}

          {data.recent.length > 0 && (
            <>
              <h3 className="mt-6 font-heading text-[18px] font-semibold text-ink-strong">Latest scans</h3>
              <ul className="mt-2 divide-y divide-line rounded-2xl border border-line bg-white">
                {data.recent.slice(0, 8).map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[14px]">
                    <span className="min-w-0">
                      <span className={`mr-2 inline-flex rounded-full px-2 py-0.5 text-[12px] font-semibold ${RESULT[s.result].tone}`}>{RESULT[s.result].label}</span>
                      <span className="font-medium text-ink-strong">{s.guestName ?? 'Unknown code'}</span>
                    </span>
                    <span className="text-muted-warm">
                      {time.format(new Date(s.at))} · {s.attendantName}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}

      <ConfirmDialog
        open={Boolean(dialog)}
        title={dialog && (dialog.kind === 'reset' ? `New link for ${dialog.attendant.name}?` : `Remove ${dialog.attendant.name}?`)}
        body={dialog && (dialog.kind === 'reset' ? 'Their current link and code stop working at once, and their scanner closes. Send them the new link.' : 'Their link stops working at once. Scans they already made stay in the history.')}
        confirmLabel={dialog?.kind === 'reset' ? 'Make new link' : 'Remove attendant'}
        tone={dialog?.kind === 'remove' ? 'danger' : 'primary'}
        onClose={() => setDialog(null)}
        onConfirm={async () => {
          const { kind, attendant } = dialog
          if (kind === 'remove') {
            await removeAttendant(invitationId, attendant.id)
            reload()
            return `${attendant.name} was removed.`
          }
          const { attendant: fresh } = await resetAttendant(invitationId, attendant.id)
          reload()
          return (await copy(fresh.link)) ? `New link for ${attendant.name} copied. Send it to them.` : `New link for ${attendant.name} is ready.`
        }}
      />
    </section>
  )
}

function AttendantRow({ attendant: att, event, onAction, onCopied }) {
  const message = att.link
    ? `Assalam o Alaikum ${att.name}, please check guests in at ${event.title} (${formatLongDate(event.date)}, ${event.venueName}). Open this link on your phone and allow the camera: ${att.link} If it asks for a code: ${att.code}`
    : ''
  return (
    <li className="rounded-2xl border border-line bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words text-[15px] font-semibold text-ink-strong">{att.name}</p>
          <p className="text-[13px] text-muted-warm">
            {att.scans ? `${att.scans} ${att.scans === 1 ? 'scan' : 'scans'}, last at ${time.format(new Date(att.lastScanAt))}` : 'No scans yet'}
          </p>
        </div>
        {att.code && (
          <p className="text-right text-[13px] text-muted-warm">
            Access code
            <span className="block font-mono text-[17px] font-semibold tracking-wider text-ink-strong">{att.code}</span>
          </p>
        )}
      </div>
      {att.link ? (
        <>
          <label className="mt-3 block">
            <span className="sr-only">Check-in link for {att.name}</span>
            <input readOnly value={att.link} onFocus={(e) => e.target.select()} className="h-11 w-full min-w-0 truncate rounded-xl border border-line bg-surface px-3 font-mono text-[13px] text-ink" />
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              onClick={async () => {
                if (await copy(att.link)) onCopied('Check-in link')
              }}
              className="min-h-11 px-4"
            >
              Copy link<span className="sr-only"> for {att.name}</span>
            </Button>
            <Button
              variant="outline"
              onClick={async () => {
                if (await copy(att.code)) onCopied('Access code')
              }}
              className="min-h-11 px-4"
            >
              Copy code
            </Button>
            <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-[20px] border border-line px-4 text-[14px] font-semibold text-ink-strong hover:border-ink-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              Send on WhatsApp<span className="sr-only"> (opens a new tab)</span>
            </a>
            <button type="button" onClick={() => onAction('reset')} className="min-h-11 cursor-pointer rounded-[20px] px-3 text-[14px] font-medium text-ink underline underline-offset-4 hover:bg-surface focus-visible:outline-2 focus-visible:outline-primary">
              New link
            </button>
            <button type="button" onClick={() => onAction('remove')} className="min-h-11 cursor-pointer rounded-[20px] px-3 text-[14px] font-medium text-danger underline underline-offset-4 hover:bg-danger-bg focus-visible:outline-2 focus-visible:outline-primary">
              Remove<span className="sr-only"> {att.name}</span>
            </button>
          </div>
        </>
      ) : (
        <p className="mt-2 text-[14px] text-muted-warm">
          This link can’t be shown any more.{' '}
          <button type="button" onClick={() => onAction('reset')} className="cursor-pointer font-semibold text-primary underline underline-offset-4">
            Make a new one
          </button>
        </p>
      )}
    </li>
  )
}

function AddAttendant({ onAdd }) {
  const id = useId()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event) {
    event.preventDefault()
    if (busy) return
    if (!name.trim()) {
      setError('Enter the attendant’s name.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await onAdd(name)
      setName('')
    } catch (err) {
      setError(err instanceof InvitationError ? err.message : 'We couldn’t add the attendant. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} noValidate className="mt-3 flex flex-wrap items-start gap-2">
      <div className="min-w-0 grow sm:max-w-sm">
        <label htmlFor={`${id}-name`} className="sr-only">
          Attendant’s name
        </label>
        <input id={`${id}-name`} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Attendant’s name, e.g. Usman (main gate)" aria-invalid={Boolean(error) || undefined} aria-describedby={`${id}-error`} className="h-11 w-full rounded-xl border border-outline-strong px-3 text-[16px] text-ink-strong focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-primary aria-[invalid=true]:border-danger" />
        <p id={`${id}-error`} role={error ? 'alert' : undefined} className="mt-1 text-[13px] text-danger empty:hidden">
          {error}
        </p>
      </div>
      <Button type="submit" disabled={busy} className="min-h-11 px-5 disabled:opacity-60">
        {busy ? 'Adding…' : 'Add attendant'}
      </Button>
    </form>
  )
}
