// npm run gmail:token -> one-time setup for sending email through the Gmail API (docs/deployment.md "Email on
// Render"). Needs GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET in the root .env (a Google Cloud OAuth client of type
// "Desktop app"). It opens Google's consent page: sign in as the sending account (the address in MAIL_FROM) and
// allow "Send email on your behalf". Google redirects back to a temporary local address, and the refresh token is
// saved to .env as GMAIL_REFRESH_TOKEN. Nothing secret is printed: copy the value from .env into Render yourself.
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import { exec } from 'node:child_process'
import { ROOT_ENV_PATH, loadDotenv } from '../src/config/dotenv.js'
import { GMAIL_SEND_SCOPE } from '../src/integrations/gmailApi.js'

loadDotenv()
const clientId = process.env.GMAIL_CLIENT_ID?.trim()
const clientSecret = process.env.GMAIL_CLIENT_SECRET?.trim()
if (!clientId || !clientSecret) {
  console.error('[gmail:token] put GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET in the root .env first (docs/deployment.md)')
  process.exit(1)
}

const state = crypto.randomBytes(16).toString('hex')
const server = http.createServer()
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const redirectUri = `http://127.0.0.1:${server.address().port}`
const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
  client_id: clientId,
  redirect_uri: redirectUri,
  response_type: 'code',
  scope: GMAIL_SEND_SCOPE,
  access_type: 'offline', // a refresh token
  prompt: 'consent', // always a new refresh token, even if allowed before
  state,
})}`

console.log('[gmail:token] Opening Google in your browser. If it does not open, paste this address into it:\n')
console.log(`  ${authUrl}\n`)
console.log('[gmail:token] Sign in as the sending Gmail account and allow access. Waiting (5 minutes)...')
const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start ""' : 'xdg-open'
exec(`${opener} "${authUrl}"`, () => {})

const timer = setTimeout(() => {
  console.error('[gmail:token] gave up after 5 minutes; run it again')
  process.exit(1)
}, 5 * 60_000)

const escape = (t) =>
  String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
server.on('request', async (req, res) => {
  const url = new URL(req.url, redirectUri)
  if (url.pathname !== '/') return res.writeHead(404).end()
  const page = (title, text) =>
    res
      .writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      .end(
        `<!doctype html><title>${title}</title><body style="font-family:sans-serif;padding:40px"><h1>${title}</h1><p>${escape(text)}</p>`,
      )
  try {
    if (url.searchParams.get('state') !== state) throw new Error('the answer did not match this request')
    if (url.searchParams.get('error')) throw new Error(`Google said: ${url.searchParams.get('error')}`)
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: url.searchParams.get('code') ?? '',
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
      }),
    })
    const data = await tokenRes.json().catch(() => ({}))
    if (!data.refresh_token) throw new Error(`no refresh token (${data.error ?? `HTTP ${tokenRes.status}`})`)

    // Save it to the root .env (replacing an older one); never printed.
    let text = fs.readFileSync(ROOT_ENV_PATH, 'utf8')
    const line = `GMAIL_REFRESH_TOKEN=${data.refresh_token}`
    text = /^GMAIL_REFRESH_TOKEN=.*$/m.test(text)
      ? text.replace(/^GMAIL_REFRESH_TOKEN=.*$/m, line)
      : `${text.replace(/\n*$/, '\n')}${line}\n`
    fs.writeFileSync(ROOT_ENV_PATH, text)
    page('Done', 'MarkieSharkie can now send email. You can close this tab.')
    console.log('[gmail:token] Saved GMAIL_REFRESH_TOKEN to .env (value not shown).')
    console.log('[gmail:token] Next: npm run mail:check, then copy the three GMAIL_* values from .env into Render.')
    clearTimeout(timer)
    server.close()
  } catch (err) {
    page('Something went wrong', err.message)
    console.error(`[gmail:token] failed: ${err.message}`)
    clearTimeout(timer)
    server.close()
    process.exitCode = 1
  }
})
