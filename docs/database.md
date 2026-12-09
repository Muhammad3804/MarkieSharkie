# Database

`db/schema.sql` is the full schema. It loads cleanly on PostgreSQL 16 with pgvector and PostGIS, and the double-booking, slot-overlap, hold-field, offline-booking and phone-format constraints were tested.

Source: SRS Figure 6 (ERD). All 36 ERD tables and every ERD column are present. Extra columns/tables required by SRS text are marked `-- [SRS]` and explained in `docs/srs-alignment.md`.

## Extensions

`pgcrypto` (UUIDs), `vector` (pgvector), `postgis` (venue location), `btree_gist` (slot overlap exclusion), `citext` (emails). Managed hosts that support all of them: Neon, Supabase, Render, AWS RDS.

## ERD → table names

| ERD entity | Table | | ERD entity | Table |
|---|---|---|---|---|
| User | `users` | | Invitation | `invitations` |
| Customer | `customers` | | Guest | `guests` |
| VenueOwner | `venue_owners` | | RSVP | `rsvps` |
| Decorator | `decorators` | | QRCode | `qr_codes` |
| Admin | `admins` | | CheckIn | `check_ins` |
| Venue | `venues` | | Attendant | `attendants` |
| TimeSlot | `time_slots` | | WeatherAdvisory | `weather_advisories` |
| Booking | `bookings` | | DecorPackage | `decor_packages` |
| Quotation | `quotations` (+ `quotation_requests`, #48) | | DecorQuotation | `decor_quotations` |
| Payment | `payments` | | DecorPreview | `decor_previews` |
| MenuPackage | `menu_packages` | | DecorBooking | `decor_bookings` |
| MenuItem | `menu_items` | | Dispute | `disputes` |
| AddOn | `add_ons` | | Review | `reviews` |
| BookingAddOn | `booking_add_ons` | | GoogleReview | `google_reviews` |
| VenueImage | `venue_images` | | Notification | `notifications` |
| ImageVerification | `image_verifications` | | ChatSession | `chat_sessions` |
| WalkthroughAsset | `walkthrough_assets` | | ChatMessage | `chat_messages` |
| StagePhoto | `stage_photos` | | SearchHistory | `search_history` |

Added by SRS text: `password_reset_codes`, `refresh_tokens`, `admin_audit_log`.

Team design additions (`-- [Design]`, not in the ERD or SRS, see `docs/srs-alignment.md` #17): `halls` (`hall_id`, `venue_id`, `name`, `capacity`, `created_at`) and `bookings.hall_id` (nullable; NULL = whole venue). `venues.capacity` stays as the largest capacity. Also `[Design]` (#18): `approval_status` value `changes_requested` and `venues.changes_note` (admin asks the owner for fixes; resubmit sets `pending` again).

Columns: ERD camelCase → snake_case (`heldUntil` → `held_until`, `menuPackageId` → `menu_package_id`). Exceptions: `MenuPackage.menuId` stays `menu_id`, `Booking.menuPackageId` → `menu_package_id` (FK to `menu_packages.menu_id`).

## Role tables

`customers`, `venue_owners`, `decorators`, `admins` share `users.user_id` as PK + FK (ERD note). Registration inserts `users` + the role row in one transaction. `users.role` must match the role table the user has a row in.

## Enums

| Enum | Values | From |
|---|---|---|
| role | customer, venue_owner, decorator, admin | REQ-3 |
| venue_type | indoor, outdoor, semi_outdoor | REQ-5 |
| event_type | wedding, mehndi, barat, walima, engagement, birthday, corporate, conference, religious, other | chosen |
| approval_status | pending, approved, rejected, changes_requested, suspended | REQ-7 (`changes_requested` [Design] #18, `suspended` [Design] #29, migration 003) |
| slot_status | available, held, booked, blocked | REQ-16 |
| booking_status | requested, held, confirmed, completed, cancelled | REQ-21 |
| booking_source | online, offline | REQ-23 |
| quotation_status | proposed, countered, accepted, rejected, expired | REQ-24 |
| payment_type | advance, balance | REQ-25 |
| payment_status | recorded, received, void | chosen; the app writes `recorded` and `void` only (#47) |
| add_on_type | sound_system, smd | REQ-34 |
| verification_status | pending, genuine, flagged, approved, rejected | REQ-9, REQ-10 |
| asset_type | model_3d, panorama_360, video_360 | REQ-11 |
| notification_type | booking, quotation, payment, venue_approval, image_verification, decor, invitation, weather, review, dispute, account, system | REQ-45 |
| sender_type | customer, assistant | chat |
| rsvp_response | yes, no | REQ-38 |
| scan_result | valid, invalid, duplicate | REQ-41 |
| severity | low, moderate, high, severe | REQ-46 |
| dispute_status | open, under_review, resolved, rejected (013) | REQ-48 |
| delivery_status | pending, sent, delivered, read, failed | REQ-37 |

Adding an enum value: `ALTER TYPE x ADD VALUE 'y';` in a migration. Never remove values.

## Integrity the database enforces

| Constraint | Protects |
|---|---|
| `bookings_one_active_per_slot` (partial unique on `slot_id` where not cancelled) | REQ-20 double booking |
| `time_slots_no_overlap` (exclusion, gist, per `hall_id` since migration 002) | overlapping slots in one hall (srs-alignment #19) |
| `time_slots_hall_same_venue` (composite FK `(venue_id, hall_id)` → `halls`) | a slot's hall belongs to its venue |
| `venue_images_one_cover` (partial unique) | at most one cover photo per venue |
| `time_slots_hold_fields` | `held` ⇔ `held_by` + `held_until` set |
| `bookings_party` | online needs `customer_id`; offline needs client name + phone |
| `bookings_cancel_reason` | REQ-22 reason required |
| `bookings_hall_same_venue` (composite FK `(venue_id, hall_id)` → `halls`) | a booking's hall belongs to the booked venue |
| `halls_name_per_venue` | no two halls with the same name in one venue |
| `venue_images_publish_rule` | REQ-9 only genuine/approved images published |
| `reviews.booking_id UNIQUE` | REQ-42 one review per booking |
| `rsvps.guest_id UNIQUE` | one current reply per guest, updated on change |
| `qr_codes.guest_id UNIQUE`, `check_ins_one_valid_per_qr` | REQ-40/41 one QR per guest, no double entry |
| `users_phone_pk_format` | REQ-1 phone stored as `+923XXXXXXXXX` |
| `disputes_resolved_fields` | resolved disputes have resolution, time, admin |

Rules enforced in services (need data from several tables): review only after `completed` booking; invitation only for `confirmed` booking; payment ≤ balance; menu `min_guests`; guest count ≤ capacity (the booked hall's `capacity` when `hall_id` is set, else `venues.capacity`); add-on available on the date; slot state transitions; quotation turn-taking.

## Derived values (do not store separately)

- Remaining balance = `bookings.total_amount - SUM(payments.amount where status <> 'void')`.
- Attendance count = `COUNT(check_ins WHERE result='valid')` for the booking's invitation guests.
- RSVP summary = counts of `rsvps.response` grouped, plus guests with no RSVP row.
- `venues.avg_rating` IS stored (ERD) and recalculated in the same transaction that inserts/removes a review.

## Embeddings

- `venues.description_embedding`: built from name + city + type + events + facilities + description + capacity + price. Recompute when any of those change.
- `customers.preference_embedding`: average of embeddings of venues the customer viewed/booked plus their recent search text.
- Similarity: `ORDER BY description_embedding <=> $1 LIMIT k` (cosine; HNSW index exists).

## Location

`venues.location` is `geography(Point, 4326)`. Insert with `ST_SetSRID(ST_MakePoint(lng, lat), 4326)`. Distance search: `ST_DWithin(location, ST_MakePoint($lng,$lat)::geography, $meters)`.

## Migrations and seeds

- `db/schema.sql` = full current schema (for reading and fresh setup).
- `server/migrations/` (node-pg-migrate 9, SQL files) = how the live DB gets there. `npm run migrate` (dev) and `npm run migrate:test` (test) apply pending files in numeric order and record them in the `pgmigrations` table; the test suite migrates the test DB itself before running.
- **`001_initial-schema.sql` is the baseline: a byte-identical copy of `schema.sql` as of 2026-11-21** (`server/tests/infra.test.js` checks this; Prettier ignores `migrations/`). It was first applied to real PostgreSQL 16 + pgvector 0.8.0 + PostGIS 3.5.2 on 2026-11-21 and loads cleanly (42 tables incl. `pgmigrations` and PostGIS's `spatial_ref_sys`).
- From now on every schema change = a new migration `NNN_<name>.sql` (`npm run migrate:create -- <name>`, starts with `-- Up Migration`) + the same change in `schema.sql` + this doc (CLAUDE.md rule 10). Never edit an applied migration. Migration 001 stays frozen, so once 002 exists the byte-identical check compares 001 with the schema as it was; update that test then.
- Migrations are **forward-only** (no down migrations): to undo, write a new migration. Locally you can start over with `docker compose down -v`.
- Migration 001 is frozen by checksum (`server/tests/infra.test.js`); `db/schema.sql` includes 002+.
- **002 time-slots-per-hall** (srs-alignment #19): `time_slots.hall_id` NOT NULL, composite FK to `halls`, overlap
  exclusion per hall. `bookings_one_active_per_slot` unchanged (one slot row per hall makes it per hall).
- **003 approval-status-suspended** (#29): enum value `suspended` (alone: a new value can't be used in the same
  transaction).
- **004 venue-listing-details** (#30): wizard fields. `venues`: category, headline, area, postal_code,
  google_maps_url, hosting_since, landmark (+ minutes), directions, parking_spaces, house_rules, custom_menu_note,
  advance_percent, cancellation_policy (+ note), booking_days, suspension_reason, submitted_at, reviewed_at.
  `halls`: standing_capacity, setting, has_ac, length/width/ceiling_ft, description, floor plan (url + type), zones
  (stage / entrance / seating cell 0-8), walkthrough mode + url, sort_order. `venue_images`: hall_id, category,
  is_cover, sort_order, mime_type, size_bytes. `walkthrough_assets.hall_id`; `sort_order` on menus and dishes. New
  tables `bridal_suites`, `venue_slot_templates` (lunch / dinner times), `venue_cancellation_tiers`.
- **005 owner-drafts-and-uploads** (#31): `venue_drafts` (one autosaved wizard draft per owner and listing, jsonb
  ≤ 256 KB) and `media_uploads` (files uploaded before the listing exists, attached on submit).
- **006 venue-edits-and-revisions** (#35): `venue_revisions` (an owner's edit of a live venue waiting for the
  admin: `changes` / `previous` jsonb, status pending / approved / rejected / withdrawn, at most one pending per venue
  via the partial unique index `venue_revisions_one_pending`), `owner_activity_log` (owner actions; admin_audit_log
  needs an admin), `menu_packages.archived_at` and `add_ons.archived_at` (replaced or removed rows kept for bookings;
  public queries filter `archived_at IS NULL`) and `bookings.menu_price_per_head` (price snapshot at booking time).
  Has a working `-- Down Migration` section (tested on the test DB).
- **007 review-reports** (#36): `review_reports` (reason enum-like CHECK, optional note ≤ 500, `resolved_at`,
  UNIQUE per review and reporter) and `reviews.removal_reason`; partial index on flagged reviews. Down section tested.
- **008 google-maps-url-check** (#37): `venues.google_maps_url` already existed (004); 008 turns empty strings into
  NULL and adds `venues_google_maps_url_check` (NULL or `https://…` ≤ 500 chars). `google_place_id` and the
  `google_reviews` table (ERD) stay untouched and unused. Down section tested.
- **009 booking-engine** (#38): price and policy snapshot on `bookings` (`hall_charge`, `billable_guests`,
  `advance_percent`, `advance_due`, `policy_snapshot` jsonb), `customer_notes`, `closed_as` (cancelled / rejected /
  expired, required exactly when status = cancelled), `refund_percent`, `refund_amount`, and `booking_events`
  (from / to status, actor, role, reason, time). Down section tested.
- **010 booking-contact** (#38): `bookings.event_name`, `host_name`, `host_phone` (the booking flow's event details;
  the host may not be the account holder). Down section tested.
- **011 invitations-per-guest** (#39): invitation card fields (`template`, `event_type`, `host_names`, `rsvp_by`,
  `contact_phone`, `dress_code`, `notes`, `updated_at`), one invitation per booking; guests with email and / or a
  Pakistani mobile (`phone` nullable, `guests_contact` CHECK), `invite_token` holds the sha256 of the link token,
  `token_expires_at`, `revoked_at`, `sent_at`, `created_at`; `rsvps.party_size` (0 for no), `note`, `updated_at`.
  Down section tested (it drops email-only guests, which can't exist before 011).
- **013 dispute-status-rejected** (#41): `dispute_status` gains `rejected` (alone; forward-only, an enum value
  can't be dropped).
- **015 ai-image-gate** (#42): `platform_settings` (one row: `ai_image_reject_threshold` numeric 0-100, default 70,
  `updated_by`, `updated_at`); on `media_uploads` and `venue_images`: `ai_score`, `detection_status`
  (pending / scored / error), `decision` (accepted / rejected_ai; on venue_images also flagged_for_review,
  rejected_admin), `threshold_applied`, `checked_at`, `detection_attempts`, `quarantined_at`; on venue_images also
  `decided_by`, `decision_reason` and the check `venue_images_published_accepted` (published only when accepted).
  Backfill from `verification_status` (kept in sync; ERD column). A BEFORE INSERT trigger
  `venue_images_default_decision` fills `decision` for writers that only set `verification_status` (seed, test
  helpers). `venue_emails` (onboarded / ai_rejected, `UNIQUE (venue_id, kind, submission)`, status, attempts,
  last_error code). Down section tested.
- **022 saved-venues** (#51, `[Design]`): new `saved_venues` (user_id, venue_id, saved_at; PK (user_id, venue_id),
  both FKs ON DELETE CASCADE; indexes (user_id, saved_at DESC) and venue_id). The account's wishlist; only public
  venues are listed or can be saved (checked in the API). Down section drops it.
- **021 weather-advisories** (#50): on the ERD `weather_advisories`, `details` (jsonb: hours, rain mm, chance, wind,
  source), `updated_at` (+ trigger), `cleared_at`, checks (condition heavy_rain / thunderstorm, message 1–500). New
  `weather_checks` (one per booking: status ok / failed / out_of_range, checked_at, next_check_at, attempts,
  last_error ≤200, summary jsonb; index on next_check_at). Down section drops them.
- **020 qr-check-in** (#49): `guests.invite_link_enc` and `attendants.access_code_enc` (the link token / access code
  sealed with AES-256-GCM, key from HKDF of the server secret, so the host can copy them again; the lookup columns keep
  only a sha256), unique `attendants.access_code_hash`, attendant name 1–60, `check_ins.booking_id` (+ index) so
  invalid scans are recorded against the event. `qr_codes.code` = sha256 of the ticket, which is an HMAC of `qr_id`
  (never stored). Down section drops them.
- **019 quotation-requests** (#48): new `quotation_requests` (customer, venue, slot, event type, guests, optional
  menu, message ≤1000, status open / accepted / rejected / expired / withdrawn / booked, closed_by customer /
  venue_owner / system, close_reason ≤500, booking_id, created / updated (+ trigger) / closed_at; checks: closed_at
  exactly when not open, booking_id exactly when booked; unique open-or-accepted per customer + slot). On the ERD
  `quotations`: `request_id`, terms ≤2000, unique `(request_id) WHERE status = 'proposed'` and `(request_id, round)`.
  Down section drops them.
- **018 payment-tracking** (#47): on the ERD `payments` table, `recorded_by`, `created_at`, `voided_at`, `voided_by`,
  `void_reason` (5–300); checks: `method` in cash / bank_transfer / jazzcash / easypaisa / sadapay / cheque / other,
  `reference` 1–60 chars, `status = 'void'` exactly when `voided_at` and `void_reason` are set. `paid_at` holds the
  day paid as noon Asia/Karachi. `bookings.advance_amount` = the non-void advance payments (kept in step by the
  service). Down section drops them.
- **017 notification-links** (#46): on the ERD `notifications` table, `kind` (exact event, e.g. `booking.confirmed`),
  `link` (in-app path only: one leading `/`, no spaces, ≤300), `read_at` (kept in step with `is_read` by a CHECK),
  title / message length checks, index `notifications_user_idx (user_id, sent_at DESC)`. Down section drops them.
- **016 booking-emails** (#43): `booking_emails` (booking, kind requested / confirmed / declined / cancelled /
  expired / completed, audience customer / owner, `recipient_id` → users (no address copied), status pending / sent /
  failed / skipped, attempts, last_error code, sent_at). `UNIQUE (booking_id, kind, audience)`; owners never get
  confirmed / declined; `sent_at` set exactly when sent; partial index for the retry job. Down: drop the table.
- **014 disputes-and-venue-reports** (#41): `disputes.category`, `raised_by_role`, `outcome`, `compensation_amount`
  (recorded only), `updated_at` (+ trigger); checks: reason 20–2000 chars, outcome exactly when resolved, rejected
  needs admin + reason + time (written as `status::text` because all pending migrations run in one transaction),
  compensation only when upheld / partly upheld; partial unique index `disputes_one_open_per_party`. New tables
  `dispute_files` (private evidence, `dispute_id` NULL until attached), `dispute_notes` (party replies, admin notes,
  `internal` admin-only), `venue_reports` (one open per venue per reporter). Down section tested.
- **012 user-management** (#40): `users.suspension_reason` (≤ 500) and `suspended_at`; `users_phone_pk_format` now
  skips deleted rows (`deleted_at IS NOT NULL OR phone ~ '^\+923[0-9]{9}$'`) so an anonymised account stores
  `deleted:<id>` and frees the real number. Down section tested.
- **Files:** `venue_images.image_url`, `halls.floor_plan_url` and `walkthrough_assets.file_url` hold the path
  `/uploads/<key>` (the API adds its origin). `media_uploads` tracks every upload and which venue it was attached to.
  Enum arrays (`supported_events event_type[]`) must be selected as `::text[]`, or node-postgres returns the raw
  `{a,b}` string.
- **Seed** (`npm run seed` in `server/`, code in `db/seeds/`): reads the client's mock catalogue
  (`client/src/features/venues/mockVenues.js`) at run time, so the site looks the same on real data. 20 approved
  venues + 3 pending, 1 rejected, 1 suspended (with halls, bridal suite, photos, menus + dishes, add-ons, slot
  templates, custom cancellation tiers, PostGIS location); 60 days of Lunch / Dinner slots per hall for live venues,
  the mock's booked dates booked in every hall (offline, confirmed bookings); every mock review comes from a past,
  completed booking by one of 46 reviewer accounts. Each venue has its own review count (3 to 40, one approved venue,
  Sapphire Hall, has none) and a 1-5 star mix around its own level (averages about 3.3 to 4.9), from a fixed seed in
  `mockVenues.js` (`mockReviews`). `avg_rating` is recomputed from the reviews on every run (same SQL as
  `recomputeRating`). A run also deletes the old seed's six identical reviews per venue (before 2026-12-10) and their
  past bookings and slots. Accounts: the admin from
  `SEED_ADMIN_*`, demo customer / owner / decorator from `SEED_DEMO_PASSWORD` (each skipped with a note when unset),
  the catalogue owner and the reviewers (random passwords, can't log in). Idempotent: fixed UUIDv5 ids +
  `ON CONFLICT DO NOTHING`, one transaction; refuses a non-local `DATABASE_URL` without `--allow-remote`;
  `--reset-passwords` re-applies the admin / demo passwords from `.env`. Photos: the client's WebP files are copied
  into `server/uploads/seed/` (git-ignored, ~7 MB) and served at `/uploads/seed/`.
