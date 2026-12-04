import { useEffect, useRef, useState } from 'react'
import { subscribeConnection, watchVenue } from '../../lib/socket.js'

// Live changes to one venue's slots (REQ-16). Calls onChange (debounced, so a burst of events is one reload) when a
// slot changes or the calendar is rebuilt. Returns whether the live connection is up, so the caller can fall back to
// polling while it isn't.
export function useVenueLive(venueId, onChange, { debounceMs = 250 } = {}) {
  const [connected, setConnected] = useState(false)
  const latest = useRef(onChange)
  useEffect(() => {
    latest.current = onChange
  }, [onChange])

  // Events sent while the connection was down are lost: re-read once when it comes back.
  useEffect(() => {
    let wasDown = false
    return subscribeConnection((up) => {
      setConnected(up)
      if (up && wasDown) latest.current?.(null)
      wasDown = !up
    })
  }, [])

  useEffect(() => {
    if (!venueId) return undefined
    let timer = null
    const changed = (event) => {
      clearTimeout(timer)
      timer = setTimeout(() => latest.current?.(event), debounceMs)
    }
    const unwatch = watchVenue(venueId, { onSlot: changed, onCalendar: changed })
    return () => {
      clearTimeout(timer)
      unwatch()
    }
  }, [venueId, debounceMs])

  return connected
}
