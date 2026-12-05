-- Up Migration
-- 021_weather-advisories (srs-alignment #50)
-- REQ-46 / EUC-32: for a Confirmed booking at an outdoor or semi-outdoor venue (or hall), the server gets the
-- forecast for the event date and place, and warns the customer about heavy rain or a thunderstorm; a good forecast
-- creates nothing; if the weather service is down it tries again later. The ERD table weather_advisories (with
-- booking_id, #3) holds the warnings; this adds, without renaming or removing any ERD column:
--   weather_advisories.details      the forecast behind it: hours, rain mm, wind, temperature (shown to the customer)
--   weather_advisories.updated_at   when a later forecast refreshed it
--   weather_advisories.cleared_at   a later forecast no longer shows it (kept, marked "now looks better")
--   weather_checks                  one row per booking: when it was last checked, the outcome (ok / failed /
--                                   not in range yet), when to check next (the "try again later" of EUC-32 2.1),
--                                   and the latest forecast summary, so the customer also sees "forecast looks good"
-- plus a check on the condition values the code writes.

ALTER TABLE weather_advisories
  ADD COLUMN details    jsonb,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN cleared_at timestamptz,
  ADD CONSTRAINT weather_advisories_condition CHECK (condition IN ('heavy_rain', 'thunderstorm')),
  ADD CONSTRAINT weather_advisories_message_len CHECK (char_length(message) BETWEEN 1 AND 500);
CREATE TRIGGER weather_advisories_updated_at BEFORE UPDATE ON weather_advisories
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE weather_checks (
  booking_id    uuid        PRIMARY KEY REFERENCES bookings(booking_id) ON DELETE CASCADE,
  status        text        NOT NULL CHECK (status IN ('ok', 'failed', 'out_of_range')),
  checked_at    timestamptz NOT NULL DEFAULT now(),
  next_check_at timestamptz NOT NULL,
  attempts      int         NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error    text        CHECK (char_length(last_error) <= 200),
  summary       jsonb
);
CREATE INDEX weather_checks_due_idx ON weather_checks (next_check_at);

-- Down Migration
DROP TABLE weather_checks;
DROP TRIGGER weather_advisories_updated_at ON weather_advisories;
ALTER TABLE weather_advisories
  DROP CONSTRAINT weather_advisories_message_len,
  DROP CONSTRAINT weather_advisories_condition,
  DROP COLUMN cleared_at,
  DROP COLUMN updated_at,
  DROP COLUMN details;
