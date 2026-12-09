-- Up Migration
-- 022_saved-venues (srs-alignment #51)
-- [Design] Saved venues (the heart on venue cards and "Save" on the venue page), kept per account so they follow
-- the person to any device. Not in the ERD or the SRS text; a team design addition. One row per user and venue;
-- removing the user or the venue removes their rows. Only approved, active venues are listed or can be saved (the
-- API checks), so a venue that is suspended later simply stops showing until it is public again.

CREATE TABLE saved_venues (
  user_id  uuid        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  venue_id uuid        NOT NULL REFERENCES venues(venue_id) ON DELETE CASCADE,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, venue_id)
);
CREATE INDEX saved_venues_user_saved_idx ON saved_venues (user_id, saved_at DESC);
CREATE INDEX saved_venues_venue_idx ON saved_venues (venue_id);

-- Down Migration
DROP TABLE saved_venues;
