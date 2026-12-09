import nodemailer from 'nodemailer'
import { env } from '../config/env.js'
import { logger } from '../lib/logger.js'
import { createGmailApiTransport } from './gmailApi.js'

// Email adapter (docs/architecture.md "External services"): the Gmail API (GMAIL_*), Brevo (BREVO_API_KEY) or SMTP
// through nodemailer, with timeouts; the first one configured is used. Without any of them:
//   - test:        messages go to `testOutbox` (never sent, never logged), so tests can read the code
//   - development: the reset code is logged to the server console, clearly marked as not emailed
//   - production:  sending fails (the caller logs it without the code); a code is never logged in production
// Tests always use the outbox, even if the root .env has SMTP settings.

export const testOutbox = []

let transport = null
function getTransport() {
  transport ??= nodemailer.createTransport({
    host: env.mail.host,
    port: env.mail.port,
    secure: env.mail.port === 465, // 465 = TLS from the start; 587 / 25 upgrade with STARTTLS
    auth: env.mail.user ? { user: env.mail.user, pass: env.mail.pass } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  })
  return transport
}

// "MarkieSharkie <a@b.pk>" -> { name, email }
function parseAddress(text) {
  const match = /^\s*(?:"?([^"<]*?)"?\s*)?<([^>]+)>\s*$/.exec(text)
  return match ? { name: match[1]?.trim() || undefined, email: match[2].trim() } : { email: text.trim() }
}

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email'
const BREVO_TIMEOUT_MS = 15_000

// Brevo transactional email over HTTPS (port 443), for hosts that block outbound SMTP (Render's free plan).
async function sendWithBrevo(to, { subject, text, html }) {
  const response = await fetch(BREVO_URL, {
    method: 'POST',
    headers: { 'api-key': env.mail.brevoApiKey, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: parseAddress(env.mail.from),
      to: [{ email: to }],
      replyTo: { email: env.mail.replyTo },
      subject,
      textContent: text,
      htmlContent: html,
    }),
    signal: AbortSignal.timeout(BREVO_TIMEOUT_MS),
  })
  if (!response.ok) {
    // Brevo's error body names the problem (e.g. an unverified sender); never the key.
    const detail = await response.text().catch(() => '')
    throw new Error(`Brevo refused the email (${response.status}): ${detail.slice(0, 160)}`)
  }
}

// The Gmail API transport (env.mail.gmail set), created once.
let gmailTransport = null
const getGmail = () => (gmailTransport ??= createGmailApiTransport(env.mail.gmail))

// Every email goes out from the one sending account (MAIL_FROM: password reset codes, bookings, invitations, venue
// and dispute emails): over the Gmail API when GMAIL_* is set, else Brevo's HTTPS API when BREVO_API_KEY is set, else
// SMTP. Replies go to the support inbox.
const send = (to, message) => {
  const mail = { from: env.mail.from, replyTo: env.mail.replyTo, to, ...message }
  if (env.mail.provider === 'gmail') return getGmail().sendMail(mail)
  if (env.mail.provider === 'brevo') return sendWithBrevo(to, message)
  return getTransport().sendMail(mail)
}

// Checks the sending account without sending anything (npm run mail:check). -> { user, ok, error? }
export async function verifyMailAccount() {
  if (!env.mail.configured)
    return { user: env.mail.user, ok: false, error: 'none of GMAIL_*, BREVO_API_KEY or SMTP_HOST is set' }
  if (env.mail.provider === 'gmail') {
    const sender = parseAddress(env.mail.from).email
    try {
      await getGmail().verify()
      return { user: `${sender} (Gmail API)`, ok: true }
    } catch (err) {
      // The message names the problem (e.g. "token refused: invalid_grant"), never a token or secret.
      return { user: `${sender} (Gmail API)`, ok: false, error: String(err.message).slice(0, 160) }
    }
  }
  if (env.mail.provider === 'brevo') {
    const sender = parseAddress(env.mail.from).email
    try {
      const response = await fetch('https://api.brevo.com/v3/senders', {
        headers: { 'api-key': env.mail.brevoApiKey, accept: 'application/json' },
        signal: AbortSignal.timeout(BREVO_TIMEOUT_MS),
      })
      if (!response.ok)
        return { user: sender, ok: false, error: `Brevo answered ${response.status} (check BREVO_API_KEY)` }
      const { senders = [] } = await response.json()
      const verified = senders.some((s) => s.email?.toLowerCase() === sender.toLowerCase() && s.active)
      return verified
        ? { user: `${sender} (Brevo)`, ok: true }
        : { user: `${sender} (Brevo)`, ok: false, error: 'MAIL_FROM is not a verified, active sender in Brevo' }
    } catch (err) {
      return { user: sender, ok: false, error: String(err.message).slice(0, 160) }
    }
  }
  try {
    await getTransport().verify()
    return { user: env.mail.user, ok: true }
  } catch (err) {
    // nodemailer's message names the problem (e.g. "Invalid login: 535 ..."), never the password.
    return { user: env.mail.user, ok: false, error: String(err.message).slice(0, 160) }
  }
}

const escapeHtml = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

// The password reset email: subject, the code, the expiry and an "ignore this" line. Plain text plus simple HTML.
export function passwordResetEmail({ name, code, minutes }) {
  const subject = 'Your MarkieSharkie password reset code'
  const greeting = name ? `Hi ${name.split(' ')[0]},` : 'Hi,'
  const text = [
    greeting,
    '',
    'Use this code to reset your MarkieSharkie password:',
    '',
    `    ${code}`,
    '',
    `It expires in ${minutes} minutes and works once.`,
    '',
    "If you didn't ask to reset your password, you can ignore this email. Your password stays the same.",
    '',
    'MarkieSharkie',
  ].join('\n')
  const html = `<!doctype html>
<html lang="en"><body style="margin:0;padding:24px;background:#f6f3f1;font-family:Arial,Helvetica,sans-serif;color:#2b2326">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:16px;padding:32px">
    <tr><td>
      <p style="margin:0 0 8px;font-size:20px;font-weight:bold;color:#7a1631">MarkieSharkie</p>
      <p style="margin:0 0 16px;font-size:15px">${escapeHtml(greeting)}</p>
      <p style="margin:0 0 16px;font-size:15px">Use this code to reset your password:</p>
      <p style="margin:0 0 16px;font-size:32px;font-weight:bold;letter-spacing:8px;color:#2b2326">${escapeHtml(code)}</p>
      <p style="margin:0 0 16px;font-size:14px;color:#6b5f63">It expires in ${minutes} minutes and works once.</p>
      <p style="margin:0;font-size:13px;color:#6b5f63">If you didn't ask to reset your password, you can ignore this email. Your password stays the same.</p>
    </td></tr>
  </table>
</body></html>`
  return { subject, text, html }
}

// Sends the reset code. Throws when the email could not be sent (the caller decides what the user sees).
export async function sendPasswordResetCode({ to, name, code, minutes }) {
  const message = passwordResetEmail({ name, code, minutes })
  if (env.isTest) {
    testOutbox.push({ to, code, ...message })
    return { delivered: false }
  }
  if (!env.mail.configured) {
    if (env.nodeEnv === 'development') {
      logger.warn(
        `[mail] SMTP is not configured (development only): NOT emailed. Password reset code for ${to}: ${code} (expires in ${minutes} min)`,
      )
      return { delivered: false }
    }
    throw new Error('SMTP is not configured (set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM)')
  }
  await send(to, message)
  return { delivered: true }
}

// ---------------------------------------------------------------- invitations (EUC-25, srs-alignment #39)

// The guest's invitation email: who invites them, when, where, and their personal link. The link is a secret (it
// lets the guest reply), so it is never logged.
export function invitationEmail({ guestName, title, hostNames, eventDay, venueName, link, message }) {
  const subject = `You’re invited: ${title}`
  const greeting = guestName ? `Dear ${guestName},` : 'Hello,'
  const text = [
    greeting,
    '',
    `${hostNames || 'Your hosts'} invite you to ${title}.`,
    `${eventDay} at ${venueName}.`,
    ...(message ? ['', message] : []),
    '',
    'See the details and reply here (this link is just for you):',
    link,
    '',
    'MarkieSharkie',
  ].join('\n')
  const html = `<!doctype html>
<html lang="en"><body style="margin:0;padding:24px;background:#f6f3f1;font-family:Arial,Helvetica,sans-serif;color:#2b2326">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:16px;padding:32px">
    <tr><td>
      <p style="margin:0 0 8px;font-size:20px;font-weight:bold;color:#7a1631">${escapeHtml(title)}</p>
      <p style="margin:0 0 16px;font-size:15px">${escapeHtml(greeting)}</p>
      <p style="margin:0 0 8px;font-size:15px">${escapeHtml(hostNames || 'Your hosts')} invite you.</p>
      <p style="margin:0 0 16px;font-size:15px;font-weight:bold">${escapeHtml(eventDay)} at ${escapeHtml(venueName)}</p>
      ${message ? `<p style="margin:0 0 16px;font-size:15px;white-space:pre-line">${escapeHtml(message)}</p>` : ''}
      <p style="margin:0 0 24px"><a href="${escapeHtml(link)}" style="display:inline-block;background:#7a1631;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:12px;font-weight:bold">See the invitation and reply</a></p>
      <p style="margin:0;font-size:13px;color:#6b5f63">This link is just for you. Please don’t share it.</p>
    </td></tr>
  </table>
</body></html>`
  return { subject, text, html }
}

let invitationSender = null
// Tests can swap the sender (e.g. to make delivery fail); null restores the default.
export function setInvitationSender(fn) {
  invitationSender = fn
}

// Sends one invitation. Throws when it could not be sent; the caller marks the guest "not delivered".
export async function sendInvitationEmail({ to, ...fields }) {
  const message = invitationEmail(fields)
  if (invitationSender) return invitationSender({ to, ...message, link: fields.link })
  if (env.isTest) {
    testOutbox.push({ to, kind: 'invitation', link: fields.link, ...message })
    return { delivered: false }
  }
  if (!env.mail.configured) throw new Error('Email isn’t set up on this server. Copy the link and share it yourself.')
  await send(to, message)
  return { delivered: true }
}

// ---------------------------------------------------------------- bookings (REQ-19, REQ-21, REQ-22, srs-alignment #43)

// One email per booking event and recipient (modules/bookings/bookingEmails.js queues and sends them):
//   customer: requested (the receipt), confirmed, declined, cancelled, expired, completed
//   owner:    requested (a new request to answer), cancelled, expired, completed
// Plain language, the booking's facts and what happens next. Money is already formatted (strings, never float math).
// Never: the customer's phone (it stays in the dashboard, NFR-8), anything internal, payment details (REQ-25).

const firstName = (name) => (name ? `Hi ${name.split(' ')[0]},` : 'Hi,')
const NO_PAYMENTS =
  'MarkieSharkie never takes or sends payments: advances and refunds are settled with the venue directly.'

function bookingLayout({ heading, paragraphs, rows, buttonLabel, link, footnote }) {
  const rowHtml = rows.length
    ? `<table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;margin:0 0 16px;font-size:14px">
        ${rows.map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#6b5f63;width:110px;vertical-align:top">${escapeHtml(k)}</td><td style="padding:4px 0;font-weight:bold">${escapeHtml(v)}</td></tr>`).join('\n        ')}
      </table>`
    : ''
  return `<!doctype html>
<html lang="en"><body style="margin:0;padding:24px;background:#f6f3f1;font-family:Arial,Helvetica,sans-serif;color:#2b2326">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:16px;padding:32px">
    <tr><td>
      <p style="margin:0 0 16px;font-size:20px;font-weight:bold;color:#7a1631">${escapeHtml(heading)}</p>
      ${paragraphs
        .slice(0, 2)
        .map((p) => `<p style="margin:0 0 16px;font-size:15px;line-height:1.5">${escapeHtml(p)}</p>`)
        .join('\n      ')}
      ${rowHtml}
      ${paragraphs
        .slice(2)
        .map((p) => `<p style="margin:0 0 16px;font-size:14px;line-height:1.5">${escapeHtml(p)}</p>`)
        .join('\n      ')}
      <p style="margin:0 0 24px"><a href="${escapeHtml(link)}" style="display:inline-block;background:#7a1631;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:12px;font-weight:bold">${escapeHtml(buttonLabel)}</a></p>
      ${footnote ? `<p style="margin:0;font-size:13px;color:#6b5f63">${escapeHtml(footnote)}</p>` : ''}
    </td></tr>
  </table>
</body></html>`
}

// paragraphs[0] is the greeting and [1] the headline sentence; both go above the facts table, the rest below it.
function composeBookingEmail({ subject, heading, paragraphs, rows = [], buttonLabel, link, footnote = null }) {
  const text = [
    ...paragraphs.slice(0, 2).flatMap((p) => [p, '']),
    ...(rows.length ? [...rows.map(([k, v]) => `${k}: ${v}`), ''] : []),
    ...paragraphs.slice(2).flatMap((p) => [p, '']),
    `${buttonLabel}: ${link}`,
    '',
    ...(footnote ? [footnote, ''] : []),
    'MarkieSharkie',
  ].join('\n')
  return { subject, text, html: bookingLayout({ heading, paragraphs, rows, buttonLabel, link, footnote }) }
}

const label = (b) => b.eventName || b.venueName
const placeRow = (b) => ['Venue', `${b.venueName}${b.hallName ? `, ${b.hallName}` : ''}`]
const whenRow = (b) => ['When', `${b.eventDay}, ${b.timeRange}`]
const refRow = (b) => ['Reference', b.reference]

// What the recorded refund means, for whoever reads it.
function refundLine(b, audience) {
  if (!b.wasConfirmed) return 'The booking was never confirmed, so no advance was due and there is nothing to refund.'
  if (!b.refund || Number(b.refund.amountValue) === 0)
    return `Under the venue’s cancellation policy no refund is due this close to the event (${b.refund?.percent ?? 0}% of the advance).`
  return audience === 'owner'
    ? `Refund recorded: ${b.refund.amount} (${b.refund.percent}% of the advance), under your cancellation policy. Please return it to the customer directly.`
    : `Refund recorded: ${b.refund.amount} (${b.refund.percent}% of the advance), under the venue’s cancellation policy. The venue returns it to you directly.`
}

const BOOKING_TEMPLATES = {
  customer: {
    // EUC-14: the receipt (kept from the first version, 2026-11-23).
    requested: (b) =>
      composeBookingEmail({
        subject: `Booking request sent: ${label(b)} (${b.reference})`,
        heading: 'Booking request sent',
        paragraphs: [
          firstName(b.name),
          `Your booking request${b.eventName ? ` for ${b.eventName}` : ''} has been sent to ${b.venueName}.`,
          'The venue reviews it, usually within a day. Your slot stays reserved meanwhile. We’ll email you when they confirm or decline.',
        ],
        rows: [
          refRow(b),
          placeRow(b),
          whenRow(b),
          ['Guests', String(b.guests)],
          ['Total', b.total],
          ['Advance', b.advance],
        ],
        buttonLabel: 'See my bookings',
        link: b.link,
        footnote: 'MarkieSharkie never takes payments. Pay the advance to the venue directly once they confirm.',
      }),
    // REQ-19 "customer gets confirmation" / REQ-21.
    confirmed: (b) =>
      composeBookingEmail({
        subject: `Booking confirmed: ${label(b)} (${b.reference})`,
        heading: 'Your booking is confirmed',
        paragraphs: [
          firstName(b.name),
          `Good news: ${b.venueName} has confirmed your booking${b.eventName ? ` for ${b.eventName}` : ''}. The date is yours.`,
          `Next step: pay the advance of ${b.advanceDue} to the venue directly and keep their receipt.`,
          ...(b.policyLines.length
            ? [
                `If you need to cancel, the advance refund depends on how early you cancel: ${b.policyLines.join('; ')}.`,
              ]
            : []),
        ],
        rows: [
          refRow(b),
          placeRow(b),
          whenRow(b),
          ['Guests', String(b.guests)],
          ['Total', b.total],
          ['Advance', b.advance],
        ],
        buttonLabel: 'See my booking',
        link: b.link,
        footnote: NO_PAYMENTS,
      }),
    // EUC-15 3.1: the venue declined, with its reason.
    declined: (b) =>
      composeBookingEmail({
        subject: `Booking request declined: ${label(b)} (${b.reference})`,
        heading: 'The venue couldn’t accept your request',
        paragraphs: [
          firstName(b.name),
          `${b.venueName} has declined your booking request${b.eventName ? ` for ${b.eventName}` : ''}.`,
          ...(b.reason ? [`Their reason: “${b.reason}”`] : []),
          'Nothing was owed for this request. You can look for another date or venue on MarkieSharkie.',
        ],
        rows: [refRow(b), placeRow(b), whenRow(b)],
        buttonLabel: 'Find another venue',
        link: b.exploreLink,
      }),
    // REQ-22: the customer's own cancellation, with the refund recorded from the policy snapshot.
    cancelled: (b) =>
      composeBookingEmail({
        subject: `Booking cancelled: ${label(b)} (${b.reference})`,
        heading: 'Your booking is cancelled',
        paragraphs: [
          firstName(b.name),
          `You cancelled your booking${b.eventName ? ` for ${b.eventName}` : ''} at ${b.venueName}. The venue has been told.`,
          ...(b.reason ? [`Your reason: “${b.reason}”`] : []),
          refundLine(b, 'customer'),
        ],
        rows: [refRow(b), placeRow(b), whenRow(b)],
        buttonLabel: 'See my bookings',
        link: b.link,
        footnote: NO_PAYMENTS,
      }),
    // The nightly job: the venue never answered before the event date.
    expired: (b) =>
      composeBookingEmail({
        subject: `Booking request expired: ${label(b)} (${b.reference})`,
        heading: 'Your booking request expired',
        paragraphs: [
          firstName(b.name),
          `${b.venueName} didn’t confirm or decline your request${b.eventName ? ` for ${b.eventName}` : ''} before the event date, so it has closed.`,
          'Nothing was owed for this request. Sorry it didn’t work out.',
        ],
        rows: [refRow(b), placeRow(b), whenRow(b)],
        buttonLabel: 'Find another venue',
        link: b.exploreLink,
      }),
    // The nightly job: a confirmed event's date has passed.
    completed: (b) =>
      composeBookingEmail({
        subject: `Thanks for booking with MarkieSharkie: ${label(b)}`,
        heading: 'We hope your event went well',
        paragraphs: [
          firstName(b.name),
          `Your booking${b.eventName ? ` for ${b.eventName}` : ''} at ${b.venueName} is now marked as completed.`,
          'If something went wrong with the venue, you can report a problem from the booking in My bookings.',
        ],
        rows: [refRow(b), placeRow(b), whenRow(b)],
        buttonLabel: 'See my bookings',
        link: b.link,
      }),
  },
  owner: {
    // REQ-19 "owner notified".
    requested: (b) =>
      composeBookingEmail({
        subject: `New booking request: ${label(b)} on ${b.eventDay} (${b.reference})`,
        heading: 'New booking request',
        paragraphs: [
          firstName(b.name),
          `${b.customerName || 'A customer'} wants to book ${b.venueName}${b.eventName ? ` for ${b.eventName}` : ''}. The slot is reserved until you answer.`,
          ...(b.notes ? [`Their note: “${b.notes}”`] : []),
          'Please confirm or decline it from your bookings. If it isn’t answered before the event date it expires.',
        ],
        rows: [
          refRow(b),
          placeRow(b),
          whenRow(b),
          ['Guests', String(b.guests)],
          ['Total', b.total],
          ['Advance', b.advance],
        ],
        buttonLabel: 'Confirm or decline',
        link: b.link,
        footnote: 'The customer’s contact details are in the booking on your dashboard.',
      }),
    // REQ-22 "owner notified".
    cancelled: (b) =>
      composeBookingEmail({
        subject: `Booking cancelled by the customer: ${label(b)} (${b.reference})`,
        heading: 'A booking was cancelled',
        paragraphs: [
          firstName(b.name),
          `${b.customerName || 'The customer'} cancelled their booking${b.eventName ? ` for ${b.eventName}` : ''} at ${b.venueName}. The slot is open for bookings again.`,
          ...(b.reason ? [`Their reason: “${b.reason}”`] : []),
          refundLine(b, 'owner'),
        ],
        rows: [refRow(b), placeRow(b), whenRow(b)],
        buttonLabel: 'Open bookings',
        link: b.link,
        footnote: NO_PAYMENTS,
      }),
    expired: (b) =>
      composeBookingEmail({
        subject: `Booking request expired: ${label(b)} (${b.reference})`,
        heading: 'A booking request expired',
        paragraphs: [
          firstName(b.name),
          `The request from ${b.customerName || 'a customer'}${b.eventName ? ` for ${b.eventName}` : ''} wasn’t confirmed or declined before the event date, so it has closed. The customer has been told.`,
          'Answering requests quickly helps customers and keeps your calendar accurate.',
        ],
        rows: [refRow(b), placeRow(b), whenRow(b)],
        buttonLabel: 'Open bookings',
        link: b.link,
      }),
    completed: (b) =>
      composeBookingEmail({
        subject: `Event completed: ${label(b)} (${b.reference})`,
        heading: 'An event is completed',
        paragraphs: [
          firstName(b.name),
          `The booking${b.eventName ? ` for ${b.eventName}` : ''} at ${b.venueName} is now marked as completed.`,
        ],
        rows: [refRow(b), placeRow(b), whenRow(b), ['Guests', String(b.guests)], ['Total', b.total]],
        buttonLabel: 'Open bookings',
        link: b.link,
      }),
  },
}

// -> { subject, text, html }. Throws on a kind / audience pair that has no email (a bug, never user input).
export function bookingEmail({ kind, audience, ...fields }) {
  const template = BOOKING_TEMPLATES[audience]?.[kind]
  if (!template) throw new Error(`no booking email for ${audience} / ${kind}`)
  return template(fields)
}

let bookingSender = null
// Tests can swap the sender (e.g. to make it fail); null restores the default.
export function setBookingEmailSender(fn) {
  bookingSender = fn
}

// -> { delivered: true } | { delivered: false } (development without SMTP: recorded as skipped, not as sent).
// Throws when it could not be sent; bookingEmails.js records the failure and the booking job retries it.
export async function sendBookingEmail({ to, kind, audience, ...fields }) {
  const message = bookingEmail({ kind, audience, ...fields })
  if (bookingSender) return bookingSender({ to, kind, audience, ...message })
  if (env.isTest) {
    testOutbox.push({ to, kind: `booking_${kind}`, audience, reference: fields.reference, ...message })
    return { delivered: true } // the outbox is the delivery in tests
  }
  if (!env.mail.configured) {
    if (env.nodeEnv === 'development') {
      logger.info(
        `[mail] SMTP is not configured (development only): booking ${kind} email to the ${audience} (${fields.reference}) not sent`,
      )
      return { delivered: false }
    }
    throw new Error('SMTP is not configured')
  }
  await send(to, message)
  return { delivered: true }
}

// REQ-48 "records resolution, notifies both": the admin's decision on a dispute, to the customer and to the venue
// owner. decision: 'resolved' | 'rejected'. outcomeLabel / compensation only when resolved.
export function disputeDecisionEmail({
  name,
  reference,
  venueName,
  decision,
  outcomeLabel,
  compensation,
  reason,
  link,
}) {
  const resolved = decision === 'resolved'
  const subject = `Dispute ${resolved ? 'resolved' : 'closed'}: booking ${reference} at ${venueName}`
  const greeting = name ? `Hi ${name.split(' ')[0]},` : 'Hi,'
  const rows = [
    ['Booking', `${reference}, ${venueName}`],
    ['Decision', resolved ? outcomeLabel : 'Rejected (not taken forward)'],
    ...(resolved && compensation
      ? [['Compensation', `${compensation} (recorded; settled between you and the venue)`]]
      : []),
  ]
  const text = [
    greeting,
    '',
    `A MarkieSharkie admin has ${resolved ? 'resolved' : 'closed'} the dispute on this booking.`,
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    '',
    'The admin’s note:',
    reason,
    '',
    'See the details:',
    link,
    '',
    'MarkieSharkie',
  ].join('\n')
  const html = `<!doctype html>
<html lang="en"><body style="margin:0;padding:24px;background:#f6f3f1;font-family:Arial,Helvetica,sans-serif;color:#2b2326">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:16px;padding:32px">
    <tr><td>
      <p style="margin:0 0 8px;font-size:20px;font-weight:bold;color:#7a1631">Dispute ${resolved ? 'resolved' : 'closed'}</p>
      <p style="margin:0 0 16px;font-size:15px">${escapeHtml(greeting)}</p>
      <p style="margin:0 0 16px;font-size:15px">A MarkieSharkie admin has ${resolved ? 'resolved' : 'closed'} the dispute on this booking.</p>
      <table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;margin:0 0 16px;font-size:14px">
        ${rows.map(([k, v]) => `<tr><td style="padding:4px 0;color:#6b5f63;width:110px;vertical-align:top">${escapeHtml(k)}</td><td style="padding:4px 0;font-weight:bold">${escapeHtml(v)}</td></tr>`).join('')}
      </table>
      <p style="margin:0 0 4px;font-size:13px;color:#6b5f63">The admin’s note</p>
      <p style="margin:0 0 24px;font-size:14px;white-space:pre-line">${escapeHtml(reason)}</p>
      <p style="margin:0"><a href="${escapeHtml(link)}" style="display:inline-block;background:#7a1631;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:12px;font-weight:bold">See the dispute</a></p>
    </td></tr>
  </table>
</body></html>`
  return { subject, text, html }
}

let disputeSender = null
export function setDisputeEmailSender(fn) {
  disputeSender = fn
}

// Throws when it could not be sent; the dispute service logs it (the decision is already saved).
export async function sendDisputeDecisionEmail({ to, ...fields }) {
  const message = disputeDecisionEmail(fields)
  if (disputeSender) return disputeSender({ to, ...message })
  if (env.isTest) {
    testOutbox.push({ to, kind: 'dispute_decision', reference: fields.reference, ...message })
    return { delivered: false }
  }
  if (!env.mail.configured) {
    if (env.nodeEnv === 'development') {
      logger.info(`[mail] SMTP is not configured (development only): dispute email ${fields.reference} not sent`)
      return { delivered: false }
    }
    throw new Error('SMTP is not configured')
  }
  await send(to, message)
  return { delivered: true }
}

// REQ-7 "owner notified" (srs-alignment #42): the venue decision emails. Plain language, the venue name, what to do
// next. Never a score, a threshold or anything internal.
function venueLayout({ heading, paragraphs, buttonLabel, link }) {
  return `<!doctype html>
<html lang="en"><body style="margin:0;padding:24px;background:#f6f3f1;font-family:Arial,Helvetica,sans-serif;color:#2b2326">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:16px;padding:32px">
    <tr><td>
      <p style="margin:0 0 16px;font-size:20px;font-weight:bold;color:#7a1631">${escapeHtml(heading)}</p>
      ${paragraphs.map((p) => `<p style="margin:0 0 16px;font-size:15px;line-height:1.5">${escapeHtml(p)}</p>`).join('\n      ')}
      <p style="margin:8px 0 0"><a href="${escapeHtml(link)}" style="display:inline-block;background:#7a1631;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:12px;font-weight:bold">${escapeHtml(buttonLabel)}</a></p>
    </td></tr>
  </table>
</body></html>`
}

export function venueOnboardedEmail({ name, venueName, link }) {
  const greeting = name ? `Hi ${name.split(' ')[0]},` : 'Hi,'
  const paragraphs = [
    greeting,
    `Your marquee has been onboarded. ${venueName} is now live on MarkieSharkie, and customers can find it, check availability and send booking requests.`,
    'You can follow requests and update your listing from My listings.',
  ]
  return {
    subject: `Your marquee has been onboarded: ${venueName}`,
    text: [...paragraphs, '', link, '', 'MarkieSharkie'].join('\n'),
    html: venueLayout({
      heading: 'Your marquee has been onboarded',
      paragraphs,
      buttonLabel: 'Open My listings',
      link,
    }),
  }
}

export function venueAiRejectedEmail({ name, venueName, link }) {
  const greeting = name ? `Hi ${name.split(' ')[0]},` : 'Hi,'
  const paragraphs = [
    greeting,
    `Your marquee hasn't been selected for listing because the images appear to be AI-generated. This is about ${venueName}.`,
    'How to fix it: take real photographs of the venue on site (the hall, stage, seating and entrance) and upload those instead. Don’t use generated, heavily edited or stock images.',
    'Then open your listing in My listings, replace the photos and resubmit. A resubmission starts a fresh review.',
  ]
  return {
    subject: `Your listing wasn't selected: ${venueName}`,
    text: [...paragraphs, '', link, '', 'MarkieSharkie'].join('\n'),
    html: venueLayout({
      heading: 'Your listing wasn’t selected',
      paragraphs,
      buttonLabel: 'Replace photos and resubmit',
      link,
    }),
  }
}

let venueSender = null
// Tests can swap the sender (e.g. to make it fail); null restores the default.
export function setVenueEmailSender(fn) {
  venueSender = fn
}

// kind: 'onboarded' | 'ai_rejected'. Throws when it could not be sent; venueEmails.js records it and retries later.
export async function sendVenueEmail({ to, kind, ...fields }) {
  const message = kind === 'onboarded' ? venueOnboardedEmail(fields) : venueAiRejectedEmail(fields)
  if (venueSender) return venueSender({ to, kind, ...message })
  if (env.isTest) {
    testOutbox.push({ to, kind: `venue_${kind}`, ...message })
    return { delivered: false }
  }
  if (!env.mail.configured) {
    if (env.nodeEnv === 'development') {
      logger.info(`[mail] SMTP is not configured (development only): venue ${kind} email not sent`)
      return { delivered: false }
    }
    throw new Error('SMTP is not configured')
  }
  await send(to, message)
  return { delivered: true }
}
