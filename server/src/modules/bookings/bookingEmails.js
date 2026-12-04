import { env } from '../../config/env.js'
import { pool } from '../../db/pool.js'
import { withTransaction } from '../../db/withTransaction.js'
import { sendBookingEmail } from '../../integrations/mailer.js'
import { logger } from '../../lib/logger.js'
import { REJECTED_PREFIX, bookingReference, longDay, money, policyLines, time12 } from './format.js'
import * as repo from './repository.js'

// Booking emails (REQ-19, REQ-21, REQ-22, srs-alignment #43), the same pattern as venueEmails.js:
//   - queueBookingEmails runs INSIDE the status change's transaction: one booking_emails row per booking, event and
//     recipient (booking_emails_once), so a retry, a double click or a re-run job never queues a second email.
//     The nightly job queues its expired / completed emails in its own SQL (repository.settleBookings).
//   - deliverBookingEmail runs AFTER the commit. It locks the row (SKIP LOCKED) while sending, so two deliveries of
//     the same email can't overlap, and a sent email is never sent again. A failure keeps only an error code and
//     never undoes the booking change (NFR-2); retryBookingEmails (the 30 s booking job) tries again.
//   - The address is read from users when sending; a deleted (anonymised) account is skipped.

export const MAX_EMAIL_ATTEMPTS = 5

// Who hears about what. The owner made the confirm / decline decision, so only the customer is told.
export const AUDIENCES = {
  requested: ['customer', 'owner'],
  confirmed: ['customer'],
  declined: ['customer'],
  cancelled: ['customer', 'owner'],
  expired: ['customer', 'owner'],
  completed: ['customer', 'owner'],
}

// -> the new email ids (none for a recipient that doesn't exist, e.g. the customer of an offline booking, or for an
// email already queued).
export async function queueBookingEmails(client, bookingId, kind) {
  const { rows } = await client.query(
    `INSERT INTO booking_emails (booking_id, kind, audience, recipient_id)
     SELECT b.booking_id, $2, a.audience, CASE a.audience WHEN 'customer' THEN b.customer_id ELSE v.owner_id END
       FROM bookings b JOIN venues v ON v.venue_id = b.venue_id
      CROSS JOIN unnest($3::text[]) AS a(audience)
      WHERE b.booking_id = $1
        AND CASE a.audience WHEN 'customer' THEN b.customer_id ELSE v.owner_id END IS NOT NULL
     ON CONFLICT (booking_id, kind, audience) DO NOTHING
     RETURNING email_id`,
    [bookingId, kind, AUDIENCES[kind]],
  )
  return rows.map((r) => r.email_id)
}

const errorCode = (err) => String(err?.code ?? err?.responseCode ?? 'SEND_FAILED').slice(0, 60)

// Everything a template needs, from the booking as it is now (amounts already formatted).
async function emailFields(db, email) {
  const b = await repo.findBooking(db, email.booking_id)
  const { rows } = await db.query(
    `SELECT from_status FROM booking_events WHERE booking_id = $1 AND to_status = 'cancelled'
      ORDER BY created_at DESC LIMIT 1`,
    [email.booking_id],
  )
  const reason = (b.cancellation_reason ?? '').startsWith(REJECTED_PREFIX)
    ? b.cancellation_reason.slice(REJECTED_PREFIX.length)
    : b.cancellation_reason
  return {
    name: email.recipient_name,
    reference: bookingReference(b.booking_id),
    eventName: b.event_name,
    venueName: b.venue_name,
    hallName: b.hall_name,
    eventDay: longDay(b.event_date),
    timeRange: `${time12(b.start_time)} to ${time12(b.end_time)}`,
    guests: b.guest_count,
    total: money(b.total_amount),
    advanceDue: money(b.advance_due),
    advance:
      email.kind === 'requested'
        ? `${money(b.advance_due)} (${b.advance_percent ?? 0}%), once the venue confirms`
        : `${money(b.advance_due)} (${b.advance_percent ?? 0}%)`,
    customerName: b.customer_name ?? b.client_name,
    notes: email.audience === 'owner' ? b.customer_notes : null,
    reason,
    wasConfirmed: rows[0]?.from_status === 'confirmed',
    refund:
      b.refund_amount === null
        ? null
        : { percent: b.refund_percent ?? 0, amount: money(b.refund_amount), amountValue: b.refund_amount },
    policyLines: policyLines(b.policy_snapshot),
    link: `${env.clientOrigin}${email.audience === 'owner' ? '/owner/bookings' : '/bookings'}`,
    exploreLink: `${env.clientOrigin}/explore`,
  }
}

// -> 'sent' | 'failed' | 'skipped' (no address / deleted account / no SMTP in development) | 'busy' (already sent,
// or being sent by someone else right now).
export async function deliverBookingEmail(emailId) {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT e.email_id, e.booking_id, e.kind, e.audience, u.email AS recipient, u.name AS recipient_name,
              u.deleted_at
         FROM booking_emails e JOIN users u ON u.user_id = e.recipient_id
        WHERE e.email_id = $1 AND e.status IN ('pending', 'failed')
        FOR UPDATE OF e SKIP LOCKED`,
      [emailId],
    )
    const email = rows[0]
    if (!email) return 'busy'
    const finish = (status, error = null) =>
      client.query(
        `UPDATE booking_emails
            SET status = $2, attempts = attempts + 1, last_error = $3,
                sent_at = CASE WHEN $2 = 'sent' THEN now() END
          WHERE email_id = $1`,
        [emailId, status, error],
      )
    if (email.deleted_at || !email.recipient) {
      await finish('skipped', 'NO_RECIPIENT')
      return 'skipped'
    }
    try {
      const fields = await emailFields(client, email)
      const { delivered } = await sendBookingEmail({
        to: email.recipient,
        kind: email.kind,
        audience: email.audience,
        ...fields,
      })
      await finish(delivered ? 'sent' : 'skipped', delivered ? null : 'SMTP_NOT_CONFIGURED')
      return delivered ? 'sent' : 'skipped'
    } catch (err) {
      // Only an error code is kept and logged, never the message body, the address or SMTP details.
      logger.warn({ emailId, kind: email.kind, code: errorCode(err) }, '[booking email] not sent; will retry')
      await finish('failed', errorCode(err))
      return 'failed'
    }
  })
}

// Best effort after a commit: never throws into the caller (the booking change is already saved).
export async function deliverQuietly(emailIds = []) {
  return Promise.all(
    emailIds.map(async (emailId) => {
      try {
        return await deliverBookingEmail(emailId)
      } catch (err) {
        logger.warn({ emailId, err: { message: err.message } }, '[booking email] delivery crashed; the job will retry')
        return 'failed'
      }
    }),
  )
}

// The booking job (every 30 s): emails the nightly job queued (attempts = 0, sent right away) and failed ones, with a
// growing pause (backoffMinutes x attempts), up to MAX_EMAIL_ATTEMPTS. -> how many it tried.
export async function retryBookingEmails({ backoffMinutes = 2 } = {}) {
  const { rows } = await pool.query(
    `SELECT email_id FROM booking_emails
      WHERE status IN ('pending', 'failed') AND attempts < $1
        AND updated_at <= now() - make_interval(mins => $2 * attempts)
      ORDER BY created_at LIMIT 50`,
    [MAX_EMAIL_ATTEMPTS, backoffMinutes],
  )
  for (const row of rows) await deliverQuietly([row.email_id])
  return rows.length
}
