import rateLimit from 'express-rate-limit'
import { AppError } from '../lib/AppError.js'

const MINUTE = 60 * 1000

// docs/api-and-security.md "Hardening": rate limits on the auth routes, per client IP (see TRUST_PROXY).
// The REQ-2 per-account lockout is separate (users.failed_login_attempts); this one slows guessing across accounts.
export const AUTH_RATE_LIMITS = Object.freeze({
  register: { windowMs: 60 * MINUTE, limit: 10 },
  login: { windowMs: 15 * MINUTE, limit: 20 },
  // Every logged-in page load refreshes once; a demo room or a family on one Wi-Fi shares an IP. Refresh tokens are
  // 256 random bits (single use), so this limit is about load, not guessing.
  refresh: { windowMs: 15 * MINUTE, limit: 300 },
  // REQ-2 password reset: per IP, plus per email address (so one inbox can't be flooded from many IPs).
  forgotPassword: { windowMs: 15 * MINUTE, limit: 10 },
  forgotPasswordPerEmail: { windowMs: 15 * MINUTE, limit: 3, by: 'email' },
  resetCode: { windowMs: 15 * MINUTE, limit: 30 },
  // Venues API (Phase 2): public reads, owner writes / uploads, admin writes. Per IP.
  publicRead: { windowMs: 15 * MINUTE, limit: 1500 },
  ownerWrite: { windowMs: 15 * MINUTE, limit: 600 },
  uploads: { windowMs: 60 * MINUTE, limit: 400 },
  adminWrite: { windowMs: 15 * MINUTE, limit: 600 },
  // Each test may call the paid Sightengine API: keep it to a demo's worth.
  detectionTest: { windowMs: 60 * MINUTE, limit: 30 },
  // REQ-44: reporting reviews (one report per user per review is also enforced by the database).
  reviewReports: { windowMs: 60 * MINUTE, limit: 30 },
  notificationWrite: { windowMs: 15 * MINUTE, limit: 600 }, // EUC-31: opening and marking read
  reviewWrite: { windowMs: 60 * MINUTE, limit: 30 }, // EUC-29: one review per booking; this only stops floods
  // Holds, bookings, cancels and owner decisions (EUC-14 to 16), per IP.
  bookingWrite: { windowMs: 15 * MINUTE, limit: 300 },
  paymentWrite: { windowMs: 15 * MINUTE, limit: 300 }, // EUC-19: the owner records / voids payments
  // EUC-28 QR check-in: the host's settings, attendants opening a session (per IP: access codes can't be guessed
  // by trying), and scans at the door (a busy entrance).
  checkinHostWrite: { windowMs: 15 * MINUTE, limit: 300 },
  checkinSession: { windowMs: 15 * MINUTE, limit: 20 },
  checkinScan: { windowMs: 15 * MINUTE, limit: 1500 },
  quotationWrite: { windowMs: 15 * MINUTE, limit: 300 }, // EUC-18: requests, offers, answers, booking
  // Guest invitation links (no account, REQ-38): reading, and replying.
  inviteGuest: { windowMs: 15 * MINUTE, limit: 300 },
  inviteRsvp: { windowMs: 15 * MINUTE, limit: 60 },
  // REQ-48 disputes (open, reply) and "Report this listing" (one open report per venue per user is also in the DB).
  disputeWrite: { windowMs: 15 * MINUTE, limit: 120 },
  venueReports: { windowMs: 60 * MINUTE, limit: 20 },
})

const RATE_LIMITED_MESSAGES = {
  ip: 'Too many attempts from this device. Wait a few minutes and try again.',
  email: 'Too many codes asked for this email. Wait 15 minutes, then ask for a new one.',
}

// The submitted email, normalised like the validators do (the limiter runs before validation).
const emailKey = (req) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : ''
  return `email:${email.slice(0, 254)}`
}

// by: 'ip' (default) or 'email' (keyed on req.body.email).
export function createRateLimiter({ windowMs, limit, by = 'ip' }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    ...(by === 'email' ? { keyGenerator: emailKey } : {}),
    handler: (_req, _res, next) => {
      next(new AppError(429, 'RATE_LIMITED', RATE_LIMITED_MESSAGES[by]))
    },
  })
}
