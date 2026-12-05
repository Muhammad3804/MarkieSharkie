-- Up Migration
-- 019_quotation-requests (srs-alignment #48)
-- REQ-24 / EUC-18: the customer requests a quotation for a venue, date and event details (steps 1-2), the owner
-- quotes an amount, terms and valid-until date (step 4), and the two sides counter until one accepts or rejects
-- (steps 6-7). The ERD `quotations` table is one priced round; it has no place for the request itself, which comes
-- before any amount (amount and valid_until are NOT NULL). This adds:
--   quotation_requests   the negotiation: who, which venue / slot, event details, the customer's message, and how
--                        it ended (open -> accepted | rejected | expired | withdrawn, accepted -> booked)
--   quotations.request_id the rounds of that negotiation (round 1, 2, ... linked by previous_quotation_id as before)
-- plus guards in the database: one live ('proposed') round per negotiation, unique round numbers, and one open
-- negotiation per customer per slot. No ERD column is renamed or removed.

CREATE TABLE quotation_requests (
  request_id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id     uuid        NOT NULL REFERENCES customers(user_id),
  venue_id        uuid        NOT NULL REFERENCES venues(venue_id),
  slot_id         uuid        NOT NULL REFERENCES time_slots(slot_id),
  event_type      event_type  NOT NULL,
  guest_count     int         NOT NULL CHECK (guest_count > 0),
  menu_package_id uuid        REFERENCES menu_packages(menu_id),
  message         text        CHECK (char_length(message) <= 1000),
  status          text        NOT NULL DEFAULT 'open'
                              CHECK (status IN ('open', 'accepted', 'rejected', 'expired', 'withdrawn', 'booked')),
  closed_by       text        CHECK (closed_by IN ('customer', 'venue_owner', 'system')),
  close_reason    text        CHECK (char_length(close_reason) <= 500),
  booking_id      uuid        REFERENCES bookings(booking_id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  closed_at       timestamptz,
  CONSTRAINT quotation_requests_closed CHECK ((status = 'open') = (closed_at IS NULL)),
  CONSTRAINT quotation_requests_booked CHECK ((status = 'booked') = (booking_id IS NOT NULL))
);
CREATE TRIGGER quotation_requests_updated_at BEFORE UPDATE ON quotation_requests
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
-- One negotiation in progress (or agreed and not yet booked) per customer per slot.
CREATE UNIQUE INDEX quotation_requests_one_open ON quotation_requests (customer_id, slot_id)
  WHERE status IN ('open', 'accepted');
CREATE INDEX quotation_requests_venue_idx ON quotation_requests (venue_id, status);
CREATE INDEX quotation_requests_customer_idx ON quotation_requests (customer_id, created_at DESC);

ALTER TABLE quotations
  ADD COLUMN request_id uuid REFERENCES quotation_requests(request_id),
  ADD CONSTRAINT quotations_terms_len CHECK (char_length(terms) <= 2000);
-- Turn-taking in the database too: at most one round waiting for an answer, and no repeated round numbers.
CREATE UNIQUE INDEX quotations_one_live_round ON quotations (request_id) WHERE status = 'proposed';
CREATE UNIQUE INDEX quotations_request_round ON quotations (request_id, round);

-- Down Migration
DROP INDEX quotations_request_round;
DROP INDEX quotations_one_live_round;
ALTER TABLE quotations
  DROP CONSTRAINT quotations_terms_len,
  DROP COLUMN request_id;
DROP TABLE quotation_requests;
