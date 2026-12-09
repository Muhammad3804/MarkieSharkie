import nodemailer from 'nodemailer'

// Sends email through the Gmail API over HTTPS (port 443), as the Gmail account that authorised it. For hosts that
// block outbound SMTP: Render's free web services block ports 25 / 465 / 587 since September 2025.
//
//   1. a short-lived access token from the long-lived refresh token (POST oauth2.googleapis.com/token), cached until
//      a minute before it expires
//   2. the message built by nodemailer exactly as for SMTP (headers, text + HTML parts, Reply-To)
//   3. POST gmail.googleapis.com/gmail/v1/users/me/messages/send { raw: base64url(message) }
//
// Scope: gmail.send only (it can send, it can't read the mailbox). The refresh token comes from `npm run
// gmail:token`. Same shape as a nodemailer transport: sendMail(options) and verify(). Never logs a token or secret.

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const API = 'https://gmail.googleapis.com/gmail/v1'
export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send'

export function createGmailApiTransport({ clientId, clientSecret, refreshToken, timeoutMs = 15_000 }) {
  // Builds the raw RFC 822 message without sending it anywhere.
  const composer = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' })
  let cached = null // { value, expiresAt }

  async function accessToken() {
    if (cached && cached.expiresAt > Date.now()) return cached.value
    let res
    try {
      res = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (err) {
      throw new Error(`gmail api: can't reach Google (${err.name === 'TimeoutError' ? 'timed out' : 'network'})`, {
        cause: err,
      })
    }
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data.access_token) {
      // invalid_grant = the refresh token was revoked or expired (e.g. the OAuth app is still in "Testing", whose
      // tokens last 7 days): authorise again with `npm run gmail:token`.
      const hint = data.error === 'invalid_grant' ? ' (authorise again: npm run gmail:token)' : ''
      throw new Error(`gmail api: token refused: ${data.error ?? `HTTP ${res.status}`}${hint}`)
    }
    cached = { value: data.access_token, expiresAt: Date.now() + Math.max(0, (data.expires_in ?? 3600) - 60) * 1000 }
    return cached.value
  }

  async function call(path, init = {}) {
    const res = await fetch(`${API}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    })
    const data = await res.json().catch(() => ({}))
    if (res.status === 401) cached = null // the access token went stale early: fetch a new one next time
    if (!res.ok) throw new Error(`gmail api: ${res.status} ${data.error?.message ?? 'request failed'}`.slice(0, 200))
    return data
  }

  return {
    kind: 'gmail-api',
    async sendMail(options) {
      const { message } = await composer.sendMail(options)
      const sent = await call('/users/me/messages/send', {
        method: 'POST',
        body: JSON.stringify({ raw: Buffer.from(message).toString('base64url') }),
      })
      return { messageId: sent.id }
    },
    // True when Google accepts the refresh token (the gmail.send scope can't read the profile, so this is the check).
    async verify() {
      await accessToken()
      return true
    },
  }
}
