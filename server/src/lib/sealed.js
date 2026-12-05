import crypto from 'node:crypto'
import { env } from '../config/env.js'

// Small secrets the server must be able to show again (a guest's invitation link token, an attendant's access code)
// are kept encrypted: AES-256-GCM with a key derived (HKDF-SHA256) from the server secret and a purpose label, so
// each kind has its own key. The lookup columns keep only a sha256. Format: v1.<iv>.<ciphertext>.<tag> (base64url).
// If the server secret changes, old values simply can't be opened (callers treat that as "make a new one").

const keys = new Map()
const keyFor = (purpose) => {
  if (!keys.has(purpose))
    keys.set(purpose, Buffer.from(crypto.hkdfSync('sha256', env.auth.jwtSecret, '', `markiesharkie:${purpose}:v1`, 32)))
  return keys.get(purpose)
}

export function seal(purpose, text) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFor(purpose), iv)
  const body = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()])
  return ['v1', iv, body, cipher.getAuthTag()]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
    .join('.')
}

// -> the text, or null when it can't be opened (tampered, other key, malformed).
export function unseal(purpose, sealed) {
  if (typeof sealed !== 'string') return null
  const [version, iv, body, tag] = sealed.split('.')
  if (version !== 'v1' || !iv || !body || !tag) return null
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyFor(purpose), Buffer.from(iv, 'base64url'))
    decipher.setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}

// An HMAC with its own derived key (e.g. QR tickets).
export const hmac = (purpose, text) => crypto.createHmac('sha256', keyFor(purpose)).update(String(text)).digest()
