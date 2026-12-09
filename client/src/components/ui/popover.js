import { useCallback, useLayoutEffect } from 'react'

// Shared bits for Select and DatePicker.

// onChange gets an event-like object, so handlers written for native <select> / <input type="date">
// (`(e) => set(e.target.value)`) keep working unchanged.
export const changeEvent = (name, id, value) => {
  const target = { name, id, value }
  return { target, currentTarget: target }
}

// The panel is a manual popover (top layer): it is never clipped by overflow-hidden parents and sits above
// modal <dialog>s. Positioned fixed under the trigger (flips above when there is no room), it follows scroll /
// resize, and a press outside the trigger and panel closes it.
export const panelMotion =
  'fixed inset-auto m-0 origin-top opacity-0 scale-[0.98] -translate-y-1 transition-[opacity,scale,translate,display,overlay] transition-discrete duration-100 ease-in open:opacity-100 open:scale-100 open:translate-y-0 open:duration-150 open:ease-out starting:open:opacity-0 starting:open:scale-[0.98] starting:open:-translate-y-1 data-[side=top]:origin-bottom motion-reduce:transition-none'

export function usePopover({ open, triggerRef, panelRef, onClose, matchWidth = false }) {
  const place = useCallback(() => {
    const trigger = triggerRef.current
    const panel = panelRef.current
    if (!trigger || !panel) return
    const r = trigger.getBoundingClientRect()
    if (matchWidth) panel.style.minWidth = `${Math.min(r.width, window.innerWidth - 16)}px`
    const width = panel.offsetWidth
    const height = panel.offsetHeight
    const below = window.innerHeight - r.bottom - 8
    const up = below < height + 6 && r.top > below
    panel.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - width - 8))}px`
    panel.style.top = `${up ? Math.max(8, r.top - height - 6) : r.bottom + 6}px`
    panel.dataset.side = up ? 'top' : 'bottom'
  }, [triggerRef, panelRef, matchWidth])

  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel?.showPopover) return
    const shown = panel.matches(':popover-open')
    if (open && !shown) panel.showPopover()
    if (!open && shown) panel.hidePopover()
    if (!open) return
    place()
    const onPointerDown = (event) => {
      if (panel.contains(event.target) || triggerRef.current?.contains(event.target)) return
      onClose()
    }
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [open, place, onClose, panelRef, triggerRef])

  return place
}
