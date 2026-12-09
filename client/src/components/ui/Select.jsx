import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Chevron, FormCarrier } from './fieldParts.jsx'
import { changeEvent, panelMotion, usePopover } from './popover.js'

// The app's one dropdown (replaces native <select>). WAI-ARIA select-only combobox: focus stays on the trigger,
// Up / Down move, Home / End, Enter / Space pick, Esc closes, typing jumps to a matching option, Tab closes.
// Same API as a native select: value / defaultValue, onChange(event) with event.target.value, name for forms,
// id for <label htmlFor>, aria-* passed to the trigger.
//
// options: [{ value, label, disabled? }]. placeholder: shown (muted) while the value is ''.
// className styles the trigger box (each form keeps its own field look); renderValue(option) and icon replace
// the trigger's text and chevron when a field needs a custom layout.
export default function Select({ id, name, value, defaultValue = '', onChange, onBlur, options, placeholder, disabled = false, required, className = '', renderValue, icon, ref, ...aria }) {
  const autoId = useId()
  const triggerId = id ?? autoId
  const listId = `${triggerId}-list`
  const triggerRef = useRef(null)
  const panelRef = useRef(null)
  const typed = useRef({ text: '', timer: 0 })
  const [inner, setInner] = useState(defaultValue)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const current = value !== undefined ? value : inner
  const selectedIndex = options.findIndex((o) => String(o.value) === String(current ?? ''))
  const selected = options[selectedIndex]
  const optionId = (i) => `${triggerId}-opt-${i}`

  const close = useCallback(() => setOpen(false), [])
  usePopover({ open, triggerRef, panelRef, onClose: close, matchWidth: true })

  useEffect(() => {
    if (open && active >= 0) document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' })
  })

  const enabled = (i) => options[i] && !options[i].disabled
  const step = (from, dir) => {
    for (let i = from + dir; i >= 0 && i < options.length; i += dir) if (enabled(i)) return i
    return from
  }
  const first = () => step(-1, 1)
  const last = () => step(options.length, -1)

  function show(index = selectedIndex >= 0 ? selectedIndex : first()) {
    if (disabled) return
    setActive(index)
    setOpen(true)
  }

  function pick(i) {
    if (!enabled(i)) return
    const next = options[i].value
    setOpen(false)
    if (String(next) === String(current ?? '')) return
    if (value === undefined) setInner(next)
    onChange?.(changeEvent(name, triggerId, next))
  }

  // Type-ahead: letters typed within half a second build one search.
  function typeAhead(char) {
    clearTimeout(typed.current.timer)
    typed.current.text += char.toLowerCase()
    typed.current.timer = setTimeout(() => (typed.current.text = ''), 500)
    const text = typed.current.text
    const from = open ? active : selectedIndex
    const order = [...options.keys()].map((k) => (k + from + (text.length === 1 ? 1 : 0) + options.length) % options.length)
    const hit = order.find((i) => enabled(i) && String(options[i].label).toLowerCase().startsWith(text))
    if (hit === undefined) return
    if (open) setActive(hit)
    else pick(hit)
  }

  function onKeyDown(event) {
    const { key } = event
    if (key.length === 1 && key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) return typeAhead(key)
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(key)) {
        event.preventDefault()
        show(key === 'ArrowUp' && selectedIndex < 0 ? last() : undefined)
      }
      return
    }
    const moves = { ArrowDown: () => step(active, 1), ArrowUp: () => step(active, -1), Home: first, End: last, PageDown: () => step(Math.min(options.length, active + 9), 1), PageUp: () => step(Math.max(-1, active - 9), -1) }
    if (moves[key]) {
      event.preventDefault()
      setActive(moves[key]())
    } else if (key === 'Enter' || key === ' ') {
      event.preventDefault()
      pick(active)
    } else if (key === 'Escape') {
      // Stop a surrounding <dialog> from closing too.
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    } else if (key === 'Tab') setOpen(false)
  }

  const muted = !selected || (placeholder && String(current ?? '') === '')
  const text = placeholder && String(current ?? '') === '' ? placeholder : (selected?.label ?? current)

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
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
        aria-required={required || undefined}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        className={`flex! cursor-pointer items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
        {...aria}
      >
        {renderValue ? renderValue(selected) : <span className={`min-w-0 flex-1 truncate ${muted ? 'text-placeholder' : ''}`}>{text}</span>}
        {icon ?? <Chevron open={open} />}
      </button>
      <FormCarrier name={name} value={current} triggerRef={triggerRef} required={required} />
      <ul
        ref={panelRef}
        id={listId}
        popover="manual"
        role="listbox"
        aria-labelledby={triggerId}
        // Keep focus on the trigger while picking with the mouse or a finger.
        onMouseDown={(event) => event.preventDefault()}
        className={`${panelMotion} z-50 max-h-72 max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain rounded-xl border border-line bg-white p-1 text-[14px] text-ink-strong shadow-modal`}
      >
        {options.map((option, i) => {
          const isSelected = i === selectedIndex
          return (
            <li
              key={`${option.value}`}
              id={optionId(i)}
              role="option"
              aria-selected={isSelected}
              aria-disabled={option.disabled || undefined}
              onClick={() => pick(i)}
              onMouseMove={() => enabled(i) && active !== i && setActive(i)}
              className={`flex min-h-10 items-center justify-between gap-3 rounded-lg px-3 py-2 transition-colors duration-100 pointer-coarse:min-h-11 ${
                option.disabled ? 'cursor-not-allowed text-placeholder' : 'cursor-pointer'
              } ${i === active && !option.disabled ? 'bg-blush' : ''} ${isSelected ? 'font-semibold text-primary' : ''}`}
            >
              <span className="min-w-0">{option.label}</span>
              {isSelected && (
                <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m3.5 8.5 3 3 6-7" />
                </svg>
              )}
            </li>
          )
        })}
      </ul>
    </>
  )
}
