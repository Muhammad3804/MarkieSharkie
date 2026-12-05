import { useEffect, useRef } from 'react'
import { useNotificationState } from './store.js'

// Re-read a page when a notification of one of `types` arrives while it's open (e.g. 'quotation' on a quotation
// thread), so the other side's reply shows without a reload. The header's feed (store.js) hears the push.
export function useRefreshOnNotice(types, refresh) {
  const { version, latest } = useNotificationState()
  const seen = useRef(version)
  const callback = useRef(refresh)
  useEffect(() => {
    callback.current = refresh
  })
  useEffect(() => {
    if (version === seen.current) return
    seen.current = version
    if (latest && types.includes(latest.type)) callback.current()
  }, [version, latest, types])
}
