import { normalizeEmail } from '../lib/accountRules.js'
import { normalizePkMobile } from '../lib/phone.js'
import { ApiError, apiFetch, configureAuth, setAccessToken } from './http.js'

// Real auth against the server (docs/api-and-security.md "Authentication", server/openapi.yaml):
//   POST /api/auth/register  -> 201, no session (so signUp logs in right after, to resume the trigger's action)
//   POST /api/auth/login     -> { accessToken, user, homePath } + httpOnly refresh cookie (7 days)
//   POST /api/auth/refresh   -> same shape; the refresh token rotates and is single-use (srs-alignment #26)
//   POST /api/auth/logout    -> 204, cookie cleared
//   GET  /api/me             -> { user }
// The access token stays in memory (api/http.js); a page load gets a new one from the refresh cookie.
//
//   POST /api/auth/forgot-password, /verify-reset-code, /reset-password -> REQ-2 reset by a 6-digit emailed code
// Not on the server: Google / Apple sign-in, and an account lookup (srs-alignment #23: login gives one error for
// "no account" and "wrong password").
//
// "Keep me logged in" off: the server always sets a 7-day cookie, so the client marks the login as "this browser
// session only" (a localStorage flag plus a session cookie on this origin, which the browser drops when it closes).
// On the next start the flag is there but the session cookie isn't, so the session is ended instead of restored.
// TODO(server): accept `remember` on /auth/login and send a session cookie (no Expires) when it is false.

export const RESET_CODE_MINUTES = 10
export const RESEND_SECONDS = 30

export class AuthError extends Error {
  constructor(code, message, details) {
    super(message)
    this.name = 'AuthError'
    this.code = code
    this.details = details
  }
}

// --- Session store (read with useSyncExternalStore) --------------------------------------------------------------

// { ready, user }: ready is false until the first restore on page load has finished.
let snapshot = { ready: false, user: null }
const listeners = new Set()

function setSnapshot(next) {
  snapshot = { ...snapshot, ...next }
  for (const listener of listeners) listener()
}

export function subscribeAuth(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const getAuthSnapshot = () => snapshot

// The signed-in user, or null. Sync (api/bookings.js and the booking draft read it). `userId` mirrors `id` for the
// code that was written against the mock.
export const getSessionUser = () => snapshot.user

function toUser(user, homePath) {
  if (!user) return null
  return {
    id: user.id,
    userId: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone ?? null,
    city: user.city ?? null,
    role: user.role,
    createdAt: user.createdAt ?? snapshot.user?.createdAt ?? null,
    homePath: homePath ?? snapshot.user?.homePath ?? null,
  }
}

const unauthorizedListeners = new Set()
// onUnauthorized(fn): the session ended while the person was using the app (refresh failed). Returns unsubscribe.
export function onUnauthorized(listener) {
  unauthorizedListeners.add(listener)
  return () => unauthorizedListeners.delete(listener)
}

// --- Other tabs ---------------------------------------------------------------------------------------------------

const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('markiesharkie:auth')
const broadcast = (type) => channel?.postMessage({ type })
channel?.addEventListener('message', ({ data }) => {
  if (data?.type === 'logout' && snapshot.user) endSession()
  if (data?.type === 'login' && !snapshot.user) refreshAccessToken().catch(() => {})
})

// --- "Keep me logged in" ------------------------------------------------------------------------------------------

const SESSION_ONLY_KEY = 'markiesharkie:auth-session-only'
const ALIVE_COOKIE = 'ms_session_alive'

function markSessionOnly(sessionOnly) {
  try {
    if (sessionOnly) localStorage.setItem(SESSION_ONLY_KEY, '1')
    else localStorage.removeItem(SESSION_ONLY_KEY)
  } catch {
    // storage blocked: the login behaves as "keep me logged in"
  }
  if (sessionOnly) document.cookie = `${ALIVE_COOKIE}=1; path=/; SameSite=Strict`
}

// True when the last login was "this session only" and the browser has been closed since.
function sessionOnlyExpired() {
  let flagged = false
  try {
    flagged = localStorage.getItem(SESSION_ONLY_KEY) === '1'
  } catch {
    return false
  }
  return flagged && !document.cookie.split('; ').includes(`${ALIVE_COOKIE}=1`)
}

function clearSessionFlags() {
  try {
    localStorage.removeItem(SESSION_ONLY_KEY)
  } catch {
    // nothing stored
  }
  document.cookie = `${ALIVE_COOKIE}=; path=/; Max-Age=0; SameSite=Strict`
}

// --- Session hint -------------------------------------------------------------------------------------------------

// Whether this browser had a session the last time we knew: '1' after a login or a good refresh, '0' after a logout
// or a refused refresh, missing when unknown. The refresh cookie is httpOnly, so the page can't see it; without this
// hint every signed-out page load would call /auth/refresh just to hear 401 (and use up its rate limit). Unknown
// still tries once, so nobody who was logged in before this hint existed is logged out by it. Not a security
// control: the server decides, the hint only saves a pointless request.
const HINT_KEY = 'markiesharkie:auth-hint'
function setHint(value) {
  try {
    localStorage.setItem(HINT_KEY, value)
  } catch {
    // storage blocked: every load tries the refresh, as before
  }
}
function knownSignedOut() {
  try {
    return localStorage.getItem(HINT_KEY) === '0'
  } catch {
    return false
  }
}

// --- Refresh ------------------------------------------------------------------------------------------------------

// Refresh tokens are single-use, and a reused one logs the account out everywhere. So only one refresh runs at a
// time: one promise per tab (React StrictMode runs the restore effect twice in dev) and a Web Lock across tabs, so a
// second tab waits and then sends the cookie the first one just received.
let refreshing = null
const withLock = (task) =>
  typeof navigator !== 'undefined' && navigator.locks?.request ? navigator.locks.request('markiesharkie:auth-refresh', task) : task()

function refreshAccessToken() {
  if (!refreshing) {
    refreshing = withLock(async () => {
      try {
        const data = await apiFetch('/auth/refresh', { method: 'POST', body: {}, auth: false })
        setAccessToken(data.accessToken)
        setSnapshot({ user: toUser(data.user, data.homePath) })
        setHint('1')
        return true
      } catch (error) {
        if (error instanceof ApiError && error.status !== 0) {
          setAccessToken(null)
          // 401: no (valid) session. A 429 / 5xx says nothing about the session, so the hint stays.
          if (error.status === 401) setHint('0')
        }
        if (error?.status === 0) throw error // offline: keep what we have
        return false
      }
    }).finally(() => {
      refreshing = null
    })
  }
  return refreshing
}

function endSession() {
  setAccessToken(null)
  setSnapshot({ user: null })
  setHint('0')
}

configureAuth({
  refresh: refreshAccessToken,
  onUnauthorized: () => {
    if (!snapshot.user) return
    endSession()
    for (const listener of unauthorizedListeners) listener()
  },
})

// Page load: new access token from the refresh cookie, then the profile from GET /me. Safe to call more than once.
let restoring = null
export function restoreSession() {
  if (!restoring) {
    restoring = (async () => {
      try {
        // Known to be signed out (logged out, or the last refresh was refused): no request at all.
        if (knownSignedOut()) return null
        if (sessionOnlyExpired()) {
          await apiFetch('/auth/logout', { method: 'POST', body: {}, auth: false }).catch(() => {})
          clearSessionFlags()
          endSession()
          return null
        }
        if (!(await refreshAccessToken())) return null
        try {
          const data = await apiFetch('/me')
          setSnapshot({ user: toUser(data.user) })
        } catch {
          // the refresh already gave us the user; the profile can load later
        }
        return snapshot.user
      } catch {
        return null // offline or server down: signed out for now
      } finally {
        setSnapshot({ ready: true })
      }
    })()
  }
  return restoring
}

// After PATCH /me: the header avatar and menus show the new name / phone / city right away. Profile data only;
// the role and the tokens never change here.
export function updateSessionUser(user) {
  if (snapshot.user && user?.id === snapshot.user.id) setSnapshot({ user: toUser(user) })
}

// --- Login / signup / logout --------------------------------------------------------------------------------------

function rethrow(error) {
  if (error instanceof ApiError) throw new AuthError(error.code, error.message, error.fieldErrors)
  throw error
}

// POST /api/auth/login { identifier, password }. Errors: INVALID_CREDENTIALS (401, same for unknown account and wrong
// password), ACCOUNT_LOCKED (423), ACCOUNT_SUSPENDED (403), RATE_LIMITED (429), VALIDATION_ERROR (400), NETWORK.
export async function logInWithPassword({ identifier, password, remember = true }) {
  const id = String(identifier ?? '').trim()
  const data = await apiFetch('/auth/login', {
    method: 'POST',
    body: { identifier: normalizePkMobile(id) ?? id, password: String(password ?? '') },
    auth: false,
  }).catch(rethrow)
  setAccessToken(data.accessToken)
  clearSessionFlags()
  markSessionOnly(!remember)
  setHint('1')
  setSnapshot({ ready: true, user: toUser(data.user, data.homePath) })
  broadcast('login')
  // firstLogin (the account had never logged in) picks the welcome message; it isn't kept on the session user.
  return { ...snapshot.user, firstLogin: Boolean(data.firstLogin) }
}

// POST /api/auth/register, then log in with the same details. role: customer | venue_owner | decorator (REQ-1);
// venue owners add businessName + contactNumber, decorators businessName + bio. Errors: VALIDATION_ERROR (400, with
// per-field details), EMAIL_TAKEN / PHONE_TAKEN (409), RATE_LIMITED (429), NETWORK. If the account was created but the
// login after it fails, throws REGISTERED_LOGIN_FAILED so the form can send the person to the login step.
export async function signUp({ role = 'customer', name, email, phone, city, password, businessName, contactNumber, bio, remember = true }) {
  const cleanEmail = normalizeEmail(email)
  const body = {
    role,
    name: String(name ?? '').trim().replace(/\s+/g, ' '),
    email: cleanEmail,
    phone: normalizePkMobile(phone) ?? String(phone ?? '').trim(),
    password: String(password ?? ''),
    city: String(city ?? '').trim(),
  }
  if (role === 'venue_owner') {
    body.businessName = String(businessName ?? '').trim()
    body.contactNumber = normalizePkMobile(contactNumber) ?? String(contactNumber ?? '').trim()
  }
  if (role === 'decorator') {
    body.businessName = String(businessName ?? '').trim()
    body.bio = String(bio ?? '').trim()
  }
  await apiFetch('/auth/register', { method: 'POST', body, auth: false }).catch(rethrow)
  try {
    return await logInWithPassword({ identifier: cleanEmail, password: body.password, remember })
  } catch {
    throw new AuthError('REGISTERED_LOGIN_FAILED', 'Your account is ready. Log in to continue.')
  }
}

// POST /api/auth/logout. The session ends in this tab (and the others) even if the request fails.
export async function signOut() {
  await apiFetch('/auth/logout', { method: 'POST', body: {}, auth: false }).catch(() => {})
  clearSessionFlags()
  endSession()
  broadcast('logout')
}

// --- Password reset by emailed code (REQ-2) -----------------------------------------------------------------

// POST /api/auth/forgot-password { email }. Same answer whether or not the email has an account.
// -> { sentTo, expiresInMinutes, resendAfterSeconds }
export async function requestPasswordReset(email) {
  const clean = normalizeEmail(email)
  const data = await apiFetch('/auth/forgot-password', { method: 'POST', body: { email: clean }, auth: false }).catch(rethrow)
  return {
    sentTo: clean,
    expiresInMinutes: data?.expiresInMinutes ?? RESET_CODE_MINUTES,
    resendAfterSeconds: data?.resendAfterSeconds ?? RESEND_SECONDS,
  }
}

// POST /api/auth/verify-reset-code { email, code }: checks the code without using it up.
// Errors: RESET_CODE_INVALID (wrong; the message says how many tries are left), RESET_CODE_EXPIRED (expired, used or
// replaced), RESET_CODE_LOCKED (5 wrong codes), VALIDATION_ERROR, RATE_LIMITED, NETWORK.
export async function verifyResetCode({ email, code }) {
  await apiFetch('/auth/verify-reset-code', {
    method: 'POST',
    body: { email: normalizeEmail(email), code: String(code ?? '') },
    auth: false,
  }).catch(rethrow)
  return { valid: true }
}

// POST /api/auth/reset-password { email, code, newPassword }. Ends every session of the account (this tab's too).
export async function resetPassword({ email, code, newPassword }) {
  await apiFetch('/auth/reset-password', {
    method: 'POST',
    body: { email: normalizeEmail(email), code: String(code ?? ''), newPassword: String(newPassword ?? '') },
    auth: false,
  }).catch(rethrow)
  if (snapshot.user) {
    clearSessionFlags()
    endSession()
    broadcast('logout')
  }
  return { ok: true }
}

// Change password from the Profile page while staying logged in. Same server steps as "Forgot password?"
// (requestPasswordReset(user.email) sends the code, then POST /api/auth/reset-password), which ends every session of
// the account, so this logs straight back in with the new password and keeps the "Keep me logged in" choice. The
// access token in memory stays valid until then, so the page never sees a logged-out moment. Other devices stay
// logged out, which is what you want after a password change. Errors: the reset ones (RESET_CODE_INVALID /
// _EXPIRED / _LOCKED, VALIDATION_ERROR, RATE_LIMITED, NETWORK), or PASSWORD_CHANGED_LOGIN_FAILED when the password
// was changed but the login after it failed (the session is then ended here too).
export async function changePassword({ code, newPassword }) {
  const user = snapshot.user
  if (!user) throw new AuthError('NOT_SIGNED_IN', 'Log in to change your password.')
  await apiFetch('/auth/reset-password', {
    method: 'POST',
    body: { email: normalizeEmail(user.email), code: String(code ?? ''), newPassword: String(newPassword ?? '') },
    auth: false,
  }).catch(rethrow)
  let remember = true
  try {
    remember = localStorage.getItem(SESSION_ONLY_KEY) !== '1'
  } catch {
    // storage blocked: same as "keep me logged in"
  }
  try {
    await logInWithPassword({ identifier: user.email, password: String(newPassword), remember })
  } catch {
    clearSessionFlags()
    endSession()
    broadcast('logout')
    throw new AuthError('PASSWORD_CHANGED_LOGIN_FAILED', 'Your password is changed. Log in again with your new password.')
  }
  return { ok: true }
}
