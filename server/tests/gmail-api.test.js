import { afterEach, describe, expect, it, vi } from 'vitest'
import { GMAIL_SEND_SCOPE, createGmailApiTransport } from '../src/integrations/gmailApi.js'
import { parseEnv } from '../src/config/env.js'

// The Gmail API sender (Render's free plan blocks SMTP). Google's endpoints are faked: nothing is sent.

const creds = { clientId: 'client-id', clientSecret: 'client-secret', refreshToken: 'refresh-token' }
const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

afterEach(() => vi.unstubAllGlobals())

function fakeGoogle({ token = () => json(200, { access_token: 'at-1', expires_in: 3600 }), send } = {}) {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init) => {
      calls.push({ url: String(url), init })
      if (String(url).startsWith('https://oauth2.googleapis.com/token')) return token(init)
      return send ? send(init) : json(200, { id: 'msg-1' })
    }),
  )
  return calls
}

const mail = {
  from: 'MarkieSharkie <markiesharkie.admin@gmail.com>',
  replyTo: 'markiesharkie.support@gmail.com',
  to: 'guest@example.com',
  subject: 'Your MarkieSharkie password reset code',
  text: 'Use this code: 123456',
  html: '<p>Use this code: <b>123456</b></p>',
}

describe('Gmail API transport', () => {
  it('sends the whole message as base64url with a bearer token, and reuses the token', async () => {
    const calls = fakeGoogle()
    const t = createGmailApiTransport(creds)
    expect(await t.sendMail(mail)).toEqual({ messageId: 'msg-1' })
    await t.sendMail({ ...mail, to: 'other@example.com' })

    const tokenCalls = calls.filter((c) => c.url.includes('oauth2'))
    const sends = calls.filter((c) => c.url.endsWith('/gmail/v1/users/me/messages/send'))
    expect(tokenCalls).toHaveLength(1) // cached until it expires
    expect(String(tokenCalls[0].init.body)).toContain('grant_type=refresh_token')
    expect(sends).toHaveLength(2)
    expect(sends[0].init.method).toBe('POST')
    expect(sends[0].init.headers.Authorization).toBe('Bearer at-1')
    const raw = Buffer.from(JSON.parse(sends[0].init.body).raw, 'base64url').toString('utf8')
    expect(raw).toMatch(/^From: MarkieSharkie <markiesharkie\.admin@gmail\.com>/m)
    expect(raw).toMatch(/^Reply-To: markiesharkie\.support@gmail\.com/m)
    expect(raw).toMatch(/^To: guest@example\.com/m)
    expect(raw).toMatch(/^Subject: Your MarkieSharkie password reset code/m)
    expect(raw).toContain('Use this code: 123456')
    expect(raw).toContain('text/html')
  })

  it('a revoked or expired refresh token says how to fix it, without showing any secret', async () => {
    fakeGoogle({ token: () => json(400, { error: 'invalid_grant' }) })
    const t = createGmailApiTransport(creds)
    const err = await t.sendMail(mail).catch((e) => e)
    expect(err.message).toBe('gmail api: token refused: invalid_grant (authorise again: npm run gmail:token)')
    expect(err.message).not.toMatch(/client-secret|refresh-token/)
    await expect(t.verify()).rejects.toThrow(/invalid_grant/)
  })

  it('a refused send is an error the caller can log, and a 401 drops the cached token', async () => {
    let n = 0
    const calls = fakeGoogle({
      send: () => (++n === 1 ? json(401, { error: { message: 'Invalid Credentials' } }) : json(200, { id: 'm2' })),
    })
    const t = createGmailApiTransport(creds)
    await expect(t.sendMail(mail)).rejects.toThrow('gmail api: 401 Invalid Credentials')
    expect(await t.sendMail(mail)).toEqual({ messageId: 'm2' })
    expect(calls.filter((c) => c.url.includes('oauth2'))).toHaveLength(2)
  })

  it('Google unreachable -> a clear error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      }),
    )
    await expect(createGmailApiTransport(creds).verify()).rejects.toThrow("gmail api: can't reach Google (network)")
  })

  it('asks only for the send scope', () => {
    expect(GMAIL_SEND_SCOPE).toBe('https://www.googleapis.com/auth/gmail.send')
  })
})

describe('which way email leaves (config)', () => {
  const base = {
    NODE_ENV: 'development',
    CLIENT_ORIGIN: 'http://localhost:5173',
    DATABASE_URL: 'postgres://u:p@localhost:5432/db',
    JWT_ACCESS_SECRET: 'x'.repeat(40),
  }
  it('Gmail API when all three GMAIL_* are set, ahead of Brevo and SMTP', () => {
    const gmail = { GMAIL_CLIENT_ID: 'id', GMAIL_CLIENT_SECRET: 'secret', GMAIL_REFRESH_TOKEN: 'rt' }
    expect(parseEnv({ ...base, ...gmail, BREVO_API_KEY: 'k', SMTP_HOST: 'smtp.gmail.com' }).mail.provider).toBe('gmail')
    expect(parseEnv({ ...base, ...gmail }).mail).toMatchObject({ configured: true, gmail: { clientId: 'id' } })
  })
  it('a missing GMAIL_* value falls back to Brevo, then SMTP, then none', () => {
    const partial = { GMAIL_CLIENT_ID: 'id', GMAIL_CLIENT_SECRET: 'secret' }
    expect(parseEnv({ ...base, ...partial, BREVO_API_KEY: 'k' }).mail.provider).toBe('brevo')
    expect(parseEnv({ ...base, ...partial, SMTP_HOST: 'smtp.gmail.com' }).mail.provider).toBe('smtp')
    expect(parseEnv({ ...base, ...partial }).mail).toMatchObject({ provider: 'none', configured: false, gmail: null })
  })
})
