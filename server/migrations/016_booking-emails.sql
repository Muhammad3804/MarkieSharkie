-- Up Migration
-- 016_booking-emails (srs-alignment #43)
-- REQ-19 "owner notified, customer gets confirmation", REQ-21 status visible to both, REQ-22 "owner notified" on a
-- cancellation: one email per booking event and recipient, at most once (booking_emails_once). Queued in the same
-- transaction as the status change, sent after the commit, failures retried by the booking job.
-- The address is NOT copied here: it is read from users at send time, so a changed or anonymised address is respected.

CREATE TABLE booking_emails (
  email_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id   uuid        NOT NULL REFERENCES bookings(booking_id) ON DELETE CASCADE,
  kind         text        NOT NULL
    CHECK (kind IN ('requested', 'confirmed', 'declined', 'cancelled', 'expired', 'completed')),
  audience     text        NOT NULL CHECK (audience IN ('customer', 'owner')),
  recipient_id uuid        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  status       text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'skipped')),
  attempts     smallint    NOT NULL DEFAULT 0,
  last_error   text        CHECK (char_length(last_error) <= 300),
  sent_at      timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_emails_once UNIQUE (booking_id, kind, audience),
  -- The owner made the confirm / decline decision, so only the customer is told.
  CONSTRAINT booking_emails_owner_kinds CHECK (audience = 'customer' OR kind NOT IN ('confirmed', 'declined')),
  CONSTRAINT booking_emails_sent_at CHECK ((status = 'sent') = (sent_at IS NOT NULL))
);
CREATE INDEX booking_emails_retry_idx ON booking_emails (created_at) WHERE status IN ('pending', 'failed');
CREATE TRIGGER booking_emails_updated_at BEFORE UPDATE ON booking_emails
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Down Migration
DROP TABLE booking_emails;
