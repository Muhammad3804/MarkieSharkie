-- Up Migration
-- 017_notification-links (srs-alignment #46)
-- REQ-45 / EUC-31: in-app notifications. The ERD table already has user, booking, type, title, message, is_read and
-- sent_at; this adds what the list needs to be useful, without renaming or removing any ERD column:
--   kind     the exact event (e.g. 'booking.confirmed'), for the icon and wording; `type` stays the ERD category
--   link     where opening it goes: an in-app path only (starts with one '/', no scheme or host)
--   read_at  when it was read (EUC-31 step 5); kept in step with is_read
-- and an index for "my notifications, newest first" (the existing one only covers unread rows).

ALTER TABLE notifications
  ADD COLUMN kind    text NOT NULL DEFAULT 'general' CHECK (kind ~ '^[a-z_]+(\.[a-z_]+)?$' AND char_length(kind) <= 60),
  ADD COLUMN link    text CHECK (char_length(link) <= 300 AND link ~ '^/[^/\\]' AND link !~ '[[:space:]]'),
  ADD COLUMN read_at timestamptz,
  ADD CONSTRAINT notifications_read_at CHECK (is_read = (read_at IS NOT NULL)),
  ADD CONSTRAINT notifications_title_len CHECK (char_length(title) BETWEEN 1 AND 120),
  ADD CONSTRAINT notifications_message_len CHECK (char_length(message) BETWEEN 1 AND 500);

CREATE INDEX notifications_user_idx ON notifications (user_id, sent_at DESC);

-- Down Migration
DROP INDEX notifications_user_idx;
ALTER TABLE notifications
  DROP CONSTRAINT notifications_message_len,
  DROP CONSTRAINT notifications_title_len,
  DROP CONSTRAINT notifications_read_at,
  DROP COLUMN read_at,
  DROP COLUMN link,
  DROP COLUMN kind;
