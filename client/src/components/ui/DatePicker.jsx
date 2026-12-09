import { useCallback, useId, useRef, useState } from 'react'
import { addDays, addMonths, daysInMonth, monthOf, monthStart, weekdayOf } from '../../lib/days.js'
import { todayKey } from '../../lib/format.js'
import { FormCarrier } from './fieldParts.jsx'
import { changeEvent, panelMotion, usePopover } from './popover.js'

// The app's one date field (replaces <input type="date">). A button shows the chosen date; it opens a
// one-month calendar (non-modal dialog, WAI-ARIA grid). Arrows move a day / week, Home / End the week, Page Up /
// Down a month (Shift: a year), Enter / Space pick, Esc closes and returns focus to the field.
// Same API as a native date input: value / defaultValue as yyyy-mm-dd ('' = empty), min, max, name, id,
// onChange(event) with event.target.value, aria-* on the trigger. Days outside min..max can't be picked.
// The venue page keeps its own availability calendar (components/venue/DatePickerPopover.jsx) because it shows
// free / booked slots per day; this one has the same look.

const longDate = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const dayName = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const monthName = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const noon = (key) => new Date(`${key}T12:00:00Z`)
const isKey = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '')
const WEEKDAYS = [['S', 'Sunday'], ['M', 'Monday'], ['T', 'Tuesday'], ['W', 'Wednesday'], ['T', 'Thursday'], ['F', 'Friday'], ['S', 'Saturday']]

const CalendarIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="size-[18px] shrink-0 text-muted-warm" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="4.5" width="18" height="16" rx="2.5" />
    <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
  </svg>
)

export default function DatePicker({ id, name, value, defaultValue = '', onChange, onBlur, min, max, placeholder = 'Select a date', disabled = false, required, className = '', ref, ...aria }) {
  const autoId = useId()
  const triggerId = id ?? autoId
  const titleId = `${triggerId}-month`
  const triggerRef = useRef(null)
  const panelRef = useRef(null)
  const [inner, setInner] = useState(defaultValue)
  const [open, setOpen] = useState(false)
  const current = value !== undefined ? value : inner
  const today = todayKey()
  const [focusKey, setFocusKey] = useState(today)
  const view = monthOf(focusKey)

  const outOfRange = (key) => (min && key < min) || (max && key > max)
  const clamp = (key) => (min && key < min ? min : max && key > max ? max : key)

  const close = useCallback(({ restoreFocus = false } = {}) => {
    setOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
  }, [])
  const closeOutside = useCallback(() => close(), [close])
  const place = usePopover({ open, triggerRef, panelRef, onClose: closeOutside })

  function focusDay(key) {
    setFocusKey(key)
    requestAnimationFrame(() => panelRef.current?.querySelector(`[data-day="${key}"]`)?.focus())
  }

  function show() {
    if (disabled) return
    const start = isKey(current) ? current : clamp(today)
    setOpen(true)
    focusDay(start)
  }

  function emit(next) {
    if (next === (current ?? '')) return
    if (value === undefined) setInner(next)
    onChange?.(changeEvent(name, triggerId, next))
  }

  function pick(key) {
    if (outOfRange(key)) return
    emit(key)
    close({ restoreFocus: true })
  }

  function onGridKeyDown(event) {
    const key = event.target.dataset?.day
    if (!key) return
    const moves = {
      ArrowLeft: () => addDays(key, -1),
      ArrowRight: () => addDays(key, 1),
      ArrowUp: () => addDays(key, -7),
      ArrowDown: () => addDays(key, 7),
      Home: () => addDays(key, -weekdayOf(key)),
      End: () => addDays(key, 6 - weekdayOf(key)),
      PageUp: () => addMonths(key, event.shiftKey ? -12 : -1),
      PageDown: () => addMonths(key, event.shiftKey ? 12 : 1),
    }
    if (!moves[event.key]) return
    event.preventDefault()
    focusDay(moves[event.key]())
    requestAnimationFrame(place)
  }

  function shiftMonth(dir) {
    const next = addMonths(focusKey, dir)
    setFocusKey(next)
    requestAnimationFrame(place)
  }

  // Grid cells for the visible month.
  const first = monthStart(view.year, view.month)
  const cells = [...Array.from({ length: weekdayOf(first) }, () => null), ...Array.from({ length: daysInMonth(view.year, view.month) }, (_, i) => addDays(first, i))]
  while (cells.length % 7) cells.push(null)
  const lastOfMonth = addDays(addMonths(first, 1), -1)
  const prevDisabled = Boolean(min && addDays(first, -1) < min)
  const nextDisabled = Boolean(max && addDays(lastOfMonth, 1) > max)
  const canToday = !outOfRange(today)

  const navButton = 'flex size-9 cursor-pointer items-center justify-center rounded-full text-ink-strong transition-colors hover:bg-blush focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary disabled:cursor-not-allowed disabled:text-outline-strong disabled:hover:bg-transparent pointer-coarse:size-11'
  const footButton = 'min-h-9 cursor-pointer rounded-lg px-3 text-[13px] font-semibold text-primary transition-colors hover:bg-blush focus-visible:outline-2 focus-visible:outline-primary pointer-coarse:min-h-11'

  return (
    <>
      <button
        ref={(node) => {
          triggerRef.current = node
          if (typeof ref === 'function') ref(node)
          else if (ref) ref.current = node
        }}
        id={triggerId}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-required={required || undefined}
        disabled={disabled}
        onClick={() => (open ? close() : show())}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && !open) {
            event.preventDefault()
            show()
          }
        }}
        onBlur={onBlur}
        className={`flex! cursor-pointer items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
        {...aria}
      >
        <span className={`min-w-0 flex-1 truncate ${isKey(current) ? '' : 'text-placeholder'}`}>{isKey(current) ? longDate.format(noon(current)) : placeholder}</span>
        <CalendarIcon />
      </button>
      <FormCarrier name={name} value={current} triggerRef={triggerRef} required={required} />
      <div
        ref={panelRef}
        popover="manual"
        role="dialog"
        aria-label="Choose a date"
        // Focusable so a click on empty space or a disabled arrow keeps focus inside (and the panel open).
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            close({ restoreFocus: true })
          }
        }}
        onBlur={(event) => {
          if (open && !panelRef.current?.contains(event.relatedTarget) && event.relatedTarget !== triggerRef.current) close()
        }}
        className={`${panelMotion} z-50 w-[304px] max-w-[calc(100vw-16px)] rounded-2xl outline-none border border-line bg-white p-3 text-ink-strong shadow-modal`}
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <button type="button" aria-label="Previous month" disabled={prevDisabled} onClick={() => shiftMonth(-1)} className={navButton}>
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
          </button>
          <h3 id={titleId} aria-live="polite" className="font-heading text-[15px] font-semibold">{monthName.format(noon(first))}</h3>
          <button type="button" aria-label="Next month" disabled={nextDisabled} onClick={() => shiftMonth(1)} className={navButton}>
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
          </button>
        </div>
        <table role="grid" aria-labelledby={titleId} onKeyDown={onGridKeyDown} className="w-full table-fixed border-collapse text-center">
          <thead>
            <tr>
              {WEEKDAYS.map(([short, long]) => (
                <th key={long} scope="col" abbr={long} className="pb-1.5 text-[11px] font-semibold text-muted-warm">{short}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: cells.length / 7 }, (_, row) => (
              <tr key={row}>
                {cells.slice(row * 7, row * 7 + 7).map((key, col) => {
                  if (!key) return <td key={`empty-${col}`} aria-hidden="true" />
                  const selected = key === current
                  const off = outOfRange(key)
                  const isToday = key === today
                  return (
                    <td key={key} role="gridcell" aria-selected={selected} className="p-0.5">
                      <button
                        type="button"
                        data-day={key}
                        tabIndex={key === focusKey ? 0 : -1}
                        aria-disabled={off || undefined}
                        aria-current={isToday ? 'date' : undefined}
                        aria-label={`${dayName.format(noon(key))}${isToday ? ', today' : ''}${off ? ', not available' : ''}`}
                        onFocus={() => setFocusKey(key)}
                        onClick={() => pick(key)}
                        className={`mx-auto flex h-9 w-full max-w-10 items-center justify-center rounded-lg text-[13px] font-medium tabular-nums transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary motion-reduce:transition-none pointer-coarse:h-10 ${
                          selected ? 'bg-primary text-white shadow-[0_6px_16px_-6px_rgba(122,23,49,0.55)]' : off ? 'cursor-not-allowed text-day-past' : 'cursor-pointer hover:bg-blush'
                        } ${isToday && !selected ? 'font-semibold text-primary ring-1 ring-primary ring-inset' : ''}`}
                      >
                        {Number(key.slice(8))}
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
          {!required && isKey(current) ? (
            <button type="button" className={footButton} onClick={() => { emit(''); close({ restoreFocus: true }) }}>Clear</button>
          ) : <span />}
          {canToday && <button type="button" className={footButton} onClick={() => pick(today)}>Today</button>}
        </div>
      </div>
    </>
  )
}
