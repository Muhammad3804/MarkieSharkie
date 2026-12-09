// Small pieces shared by Select and DatePicker.

// A form field for uncontrolled use (FormData / form.elements[name]); focusing it focuses the trigger.
export function FormCarrier({ name, value, triggerRef, required }) {
  if (!name) return null
  return <input name={name} value={value ?? ''} required={required} readOnly tabIndex={-1} aria-hidden="true" className="sr-only" onFocus={() => triggerRef.current?.focus()} />
}

export function Chevron({ open }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className={`size-4 shrink-0 text-muted-warm transition-transform duration-150 motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="m4 6 4 4 4-4" />
    </svg>
  )
}
