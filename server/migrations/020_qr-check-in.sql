-- Up Migration
-- 020_qr-check-in (srs-alignment #49)
-- REQ-40 / REQ-41 / EUC-28 / SYS-03: the customer turns QR check-in on for the invitation (invitations.qr_enabled,
-- already in the ERD), every guest gets a unique QR ticket, and attendants (no account, REQ-3 / Table 7) scan them
-- at the door: valid, invalid or duplicate, with the arrival time and a live attendance count for the customer.
-- The ERD tables qr_codes, attendants and check_ins already exist; this adds, without renaming or removing any
-- ERD column:
--   guests.invite_link_enc        the guest's personal link token, encrypted (AES-256-GCM, server key), so the host
--                                 can copy the link at any time; guests.invite_token keeps only its sha256 for lookup
--   attendants.access_code_enc    the same for the attendant's access code / check-in link
--   attendants: unique access_code_hash (the code alone identifies the attendant), name 1-60
--   check_ins.booking_id          which event an attempt was made at (an invalid scan has no qr_id, REQ-41 still
--                                 wants it on record), plus an index for the event's scan history
-- qr_codes.code holds the sha256 of the guest's ticket code (the ticket itself is derived with an HMAC from qr_id
-- and never stored).

ALTER TABLE guests
  ADD COLUMN invite_link_enc text CHECK (char_length(invite_link_enc) <= 300);

ALTER TABLE attendants
  ADD COLUMN access_code_enc text CHECK (char_length(access_code_enc) <= 300),
  ADD CONSTRAINT attendants_name_len CHECK (char_length(name) BETWEEN 1 AND 60);
CREATE UNIQUE INDEX attendants_access_code_hash ON attendants (access_code_hash);

ALTER TABLE check_ins
  ADD COLUMN booking_id uuid REFERENCES bookings(booking_id) ON DELETE CASCADE;
CREATE INDEX check_ins_booking_idx ON check_ins (booking_id, scanned_at DESC);

-- Down Migration
DROP INDEX check_ins_booking_idx;
ALTER TABLE check_ins DROP COLUMN booking_id;
DROP INDEX attendants_access_code_hash;
ALTER TABLE attendants
  DROP CONSTRAINT attendants_name_len,
  DROP COLUMN access_code_enc;
ALTER TABLE guests DROP COLUMN invite_link_enc;
