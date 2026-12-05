import { API_URL, ApiError, toApiError } from './http.js'

// The attendant's side of QR check-in (EUC-28; server/openapi.yaml "Check-in"). Attendants have no account: the
// access code from the host's link opens a check-in session for that one event. The session token lives in this
// tab's sessionStorage only and goes as Bearer to /checkin/*; it's never the user login.

const KEY = 'markiesharkie:checkin-session'

export function loadSession() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null')
    return saved && Date.parse(saved.expiresAt) > Date.now() ? saved : null
  } catch {
    return null
  }
}
const saveSession = (s) => {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    /* private mode: the session lasts as long as the page */
  }
}
export const endSession = () => {
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    /* nothing saved */
  }
}

async function send(path, { method = 'GET', body, token } = {}) {
  let response
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ApiError({ status: 0, code: 'NETWORK', message: 'No connection. Check the internet and try again.' })
  }
  const data = await response.json().catch(() => null)
  if (response.ok) return data
  throw toApiError(response.status, data)
}

// -> { token, expiresAt, attendant, event, attendance, recent } (saved for this tab)
export async function openSession(code) {
  const result = await send('/checkin/session', { method: 'POST', body: { code: code.trim() } })
  saveSession({ token: result.token, expiresAt: result.expiresAt })
  return result
}

export const sessionStatus = (token) => send('/checkin/status', { token })

// -> { result: 'valid' | 'invalid' | 'duplicate', reason?, message, guest?, firstCheckedInAt?, scannedAt, attendance }
export const scanTicket = (token, code) => send('/checkin/scan', { method: 'POST', body: { code }, token })
