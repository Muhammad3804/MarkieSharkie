import crypto from 'node:crypto'
import { hmac } from '../../lib/sealed.js'

// Codes people read, type or scan (EUC-28). Crockford base32 (no I, L, O, U): easy to read aloud and type.
//   ticket  MS-XXXX-XXXX-XXXX   a guest's QR code (REQ-40). Derived with an HMAC from qr_codes.qr_id, never stored;
//                               qr_codes.code holds its sha256 (60 bits: unguessable, and scans are rate limited)
//   access  XXXXX-XXXXX         an attendant's access code (REQ-3), random 50 bits; its sha256 identifies them

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

function base32(bytes, length) {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5 && out.length < length) {
      out += ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  return out
}

const group = (text, size) => text.match(new RegExp(`.{1,${size}}`, 'g')).join('-')

// What a person may have typed or a scanner read -> the bare characters, or null if it can't be one of ours.
// Common look-alikes are mapped (O -> 0, I / L -> 1) as Crockford base32 does.
function clean(input) {
  if (typeof input !== 'string' || input.length > 80) return null
  return input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
}

export const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex')

export function ticketFor(qrId) {
  return `MS-${group(base32(hmac('qr-ticket', qrId), 12), 4)}`
}
// -> the canonical ticket ('MS-XXXX-XXXX-XXXX') or null.
export function normalizeTicket(input) {
  const raw = clean(input)
  if (!raw) return null
  const body = raw.startsWith('MS') && raw.length === 14 ? raw.slice(2) : raw
  if (body.length !== 12 || [...body].some((c) => !ALPHABET.includes(c))) return null
  return `MS-${group(body, 4)}`
}
export const ticketHash = (ticket) => sha256(`ticket:${ticket}`)

export const newAccessCode = () => group(base32(crypto.randomBytes(8), 10), 5)
export function normalizeAccessCode(input) {
  const raw = clean(input)
  if (!raw || raw.length !== 10 || [...raw].some((c) => !ALPHABET.includes(c))) return null
  return group(raw, 5)
}
export const accessCodeHash = (code) => sha256(`attendant:${code}`)
