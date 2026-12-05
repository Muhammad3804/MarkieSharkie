# Booking engine

The booking engine is the core of the project and the thing most likely to be demoed and attacked by the panel ("what if two people click Book at the same time?"). Treat it with extra care.

Covers: REQ-16 to REQ-26, EUC-13 to EUC-19, SYS-01, SRS Figures 7, 18, 19.

## States

### Time slot (`time_slots.status`, REQ-16)

```
available --select--> held --customer confirms--> booked
    ^                   |                            |
    |<--hold expires----|                            |
    |<--customer leaves-|                            |
    |<---------------booking cancelled / rejected----|
available --owner blocks--> blocked --owner unblocks--> available
available --owner logs offline booking--> booked
```

- `held` always has `held_by` + `held_until` (DB check constraint). Other states never do.
- `booked` and `held` slots cannot be blocked (REQ-17).

### Booking (`bookings.status`, REQ-21)

Decided interpretation (see `docs/srs-alignment.md` #1):

| Status | Meaning | Slot |
|---|---|---|
| `requested` | Customer confirmed the held slot with event type + guest count (REQ-19). Waiting for the owner. | `booked` (locked so nobody else can take it, REQ-20) |
| `held` | Owner accepted the request; waiting for the advance payment (state machine "slot Held, awaiting advance"). | `booked` |
| `confirmed` | Owner confirmed (normally after recording the advance). Invitations, decor, weather advisory unlock. | `booked` |
| `completed` | Event date has passed (nightly job). Reviews unlock. | `booked` (history kept) |
| `cancelled` | Customer cancelled (with reason), owner rejected, or owner never acted before the event. | back to `available` |

Allowed transitions (enforce in `booking.service`, reject everything else with 409):

```
requested -> held | confirmed | cancelled
held      -> confirmed | cancelled
confirmed -> completed | cancelled      (cancel only before event date, REQ-22)
completed -> (none)                      (REQ-22: cannot cancel)
cancelled -> (none)
```

Offline bookings (REQ-23) are created directly as `confirmed` with `source = 'offline'`.

### Quotation (`quotations.status`, REQ-24)

Each row is one round. A counter-offer creates a new row with `round + 1`, `previous_quotation_id`, and marks the previous row `countered`.

```
proposed --other side counters--> countered (old row) + new proposed row
proposed --accept--> accepted --> customer books the slot at the agreed amount
proposed --reject--> rejected
proposed --valid_until passes--> expired   (nightly job + check on read)
```

`proposed_by` is `customer` or `venue_owner`. Only the side that did NOT propose a round can accept/reject/counter it.

A quotation can exist before a booking (customer is still negotiating). When the customer books after an accepted quote, set `quotations.booking_id` and use the accepted amount as `bookings.total_amount`.

Built 2026-12-05 (srs-alignment #48, `server/src/modules/quotations/`). The negotiation is a `quotation_requests`
row (open → accepted | rejected | expired | withdrawn; accepted → booked); its rounds are `quotations` rows.

```
POST /api/quotations {slotId, eventType, guestCount, menuPackageId?, message?}   customer; slot not booked/blocked,
     not past; guests 25..hall capacity; one open per customer + slot (409 ALREADY_REQUESTED); notify owner
POST /api/quotations/:id/offer {amount, terms, validUntil?}   whose turn (403 NOT_YOUR_TURN); lock the request;
     owner: validUntil required, today..event date, <= 90 days; customer: valid 7 days (or to the event);
     waiting round -> countered, new round proposed (round + 1, previous_quotation_id); max 10 rounds
POST /api/quotations/:id/accept | reject {reason?}   whose turn; owner may reject before quoting; both notified
POST /api/quotations/:id/withdraw {reason?}          customer, any turn while open
POST /api/quotations/:id/book {eventName, hostName, hostPhone, specialRequests?}   customer, accepted only;
     lock request, then slot (free or held by me, else 409 SLOT_TAKEN); insertRequestedBooking() with
     total = agreed amount, advance = venue advance % of it, hall charge 0, no add-ons; request -> booked
GET  /api/quotations, /api/quotations/:id, /api/owner/quotations?tab=needs_reply|waiting|closed|all
```

- Nothing holds the slot during a negotiation; the thread shows `slot.free`.
- Expiry (5.1): a proposed round past `valid_until` (Pakistan date) → round + request `expired`; an open request
  whose event date passed → `expired`. Both sides notified. Run before every quotation read / change and by the
  30 s job (`bookings/jobs.js`).
- A booking made from a quotation is a normal `requested` booking: the owner still confirms it (one path for
  emails, notifications, cancellation). Its special requests carry "Agreed quotation: Rs. X. Terms: …".
- Withdrawing closes a waiting round as `rejected` (the enum has no "withdrawn" for rounds).

## The hold-and-book flow (EUC-14, Figure 19)

```
POST /api/venues/:venueId/slots/:slotId/hold
  BEGIN
    SELECT * FROM time_slots WHERE slot_id = $1 AND venue_id = $2 FOR UPDATE;
    -- lazily release an expired hold on this row
    IF status = 'held' AND held_until < now() THEN status := 'available'
    IF status <> 'available' -> ROLLBACK, 409 SLOT_UNAVAILABLE (+ list of other free slots, EUC-14 2.1)
    UPDATE time_slots SET status='held', held_by=$customer, held_until=now() + HOLD_MINUTES
  COMMIT
  emit to room venue:<venueId>  'slot:updated' {slotId, status:'held'}

POST /api/bookings   { slotId, eventType, guestCount, menuPackageId?, addOns?, quotationId? }
  BEGIN
    SELECT ... FROM time_slots WHERE slot_id=$1 FOR UPDATE;
    IF status <> 'held' OR held_by <> $customer OR held_until < now()
        -> ROLLBACK, 409 HOLD_EXPIRED (EUC-14 4.1)
    validate guestCount <= venue.capacity, menu min_guests, add-on availability on that date
    compute total_amount (quotation amount or base price + menu + add-ons)
    INSERT INTO bookings (... status 'requested')        -- unique index is the last line of defence
    UPDATE time_slots SET status='booked', held_by=NULL, held_until=NULL
    INSERT notifications (owner, type 'booking')
  COMMIT
  emit 'slot:updated' {status:'booked'}; notify owner via socket
```

Rules:
- **Always lock the slot row first** (`FOR UPDATE`), then the booking row if needed. Same order everywhere, to avoid deadlocks.
- Catch Postgres `23505` (unique violation) and `23P01` (exclusion violation) and turn them into `409` responses. They mean a race was lost, not a server error.
- Emit socket events **after COMMIT** only.
- `HOLD_MINUTES` comes from config (`SLOT_HOLD_MINUTES`, default 10, REQ-18).

## Releasing holds (REQ-18)

Three ways, all needed:
1. **Timer job** every 30 s: `UPDATE time_slots SET status='available', held_by=NULL, held_until=NULL WHERE status='held' AND held_until < now() RETURNING slot_id, venue_id` → emit `slot:updated` for each.
2. **Lazy check** inside the hold/book transaction (above), so correctness never depends on the job.
3. **Customer leaves**: client calls `DELETE /api/slots/:slotId/hold` on route leave / `beforeunload` (`navigator.sendBeacon`), and the socket `disconnect` handler releases holds owned by that socket's user.

## Owner actions

- **Block/unblock** (REQ-17, EUC-13, built 2026-12-04, srs-alignment #44): lock slot row; only `available -> blocked` and `blocked -> available`. Booked → 409 `SLOT_BOOKED` (EUC-13 3.1), held → 409 `SLOT_HELD`, past → `PAST_DATE`; an expired hold counts as available; repeating a block / unblock changes nothing (`changed: false`). `bookings/ownerCalendar.js`, `GET /owner/venues/:id/calendar`, `POST /owner/slots/:slotId/block|unblock`.
- **Confirm/reject request** (REQ-21, EUC-15, built 2026-11-22): lock slot, then booking. Confirm = `requested → confirmed` (srs-alignment #38: booking `held` waits for payments). Reject = `cancelled`, `closed_as = 'rejected'`, reason required ("Rejected by the venue: …"), slot `available`. The customer is emailed (confirmed / declined, srs-alignment #43). In-app notification to the other side (REQ-45, #46).
- **Offline booking** (REQ-23, EUC-17, built 2026-12-04): lock slot; must be `available` (EUC-17 6.1 otherwise 409 `SLOT_TAKEN` with alternatives; blocked → `SLOT_BLOCKED`); guests ≤ hall capacity; insert booking `source='offline'`, `status='confirmed'`, `client_name`, `client_phone`, optional agreed `total_amount`; slot `booked`; event actor `venue_owner`. `POST /owner/bookings/offline`. The owner can cancel it before the event date (`POST /owner/bookings/:id/cancel`, offline only, #44).
- **Deactivated venue** (REQ-5, srs-alignment #35): `venues.is_active = false` -> no new holds, requests or
  quotations (check it with the venue row locked). Confirmed bookings stay valid; requested / held ones stay with the
  owner to accept or reject (they are not cancelled automatically).
- **Price snapshot**: when a booking is created, store `bookings.menu_price_per_head` (the package's price at that
  moment) and `booking_add_ons.unit_price`. Packages and add-ons a booking points at are never changed afterwards
  (editing archives them and creates new rows), so totals and receipts never move.
- **Create slots**: owner defines slots per date (e.g. Lunch 12:00-16:00, Dinner 19:00-23:00). The exclusion constraint rejects overlaps. Midnight end = `24:00`. Slots that cross midnight are not supported.

## Payments (REQ-25, REQ-26, EUC-19)

Built 2026-12-05 (srs-alignment #47, `server/src/modules/payments/`):

```
POST /api/owner/bookings/:id/payments  { amount, type, method, reference, paidOn }   (venue owner, own venue)
  BEGIN
    SELECT ... FROM bookings WHERE booking_id=$1 FOR UPDATE OF b;      -- the only lock (no slot change)
    status not confirmed / completed (/ held)      -> 409 NOT_PAYABLE
    total_amount = 0 (offline booking, no amount)  -> 409 NO_AGREED_AMOUNT
    paid := SUM(amount) FROM payments WHERE booking_id=$1 AND status <> 'void'
    IF amount > total_amount - paid -> 422 AMOUNT_EXCEEDS_BALANCE (EUC-19 3.1), nothing saved
    INSERT payment (recorded_by = owner); if type='advance' bookings.advance_amount := SUM(non-void advances)
    notify(customer, 'payment.recorded')                                  (REQ-26, UC-17; none for offline)
  COMMIT                                            -> notification:new to user:<customer> after the commit
POST /api/owner/bookings/:id/payments/:paymentId/void  { reason }   lock booking, then payment; 409 ALREADY_VOID;
  status 'void' + who / when / why (kept in the history, out of the totals); advance_amount re-summed;
  notify(customer, 'payment.voided'). Any booking status (a mistake can be corrected after the event).
GET  /api/bookings/:id/payments   the booking's customer or venue owner -> { summary, payments }
```

- Methods: cash, bank_transfer, jazzcash, easypaisa, sadapay, cheque, other. Reference (transaction ID, receipt or
  cheque number) required unless cash. `paidOn` not in the future, at most 2 years back.
- Money is compared in integer paisa (`owner/money.js`); totals come from SQL `numeric`.
- Bookings carry `amountPaid` / `balanceDue` (lateral sum in `BOOKING_FROM`). The admin's dispute view (REQ-48)
  includes `payments`.
- Not changed: the owner still confirms `requested -> confirmed` directly; the booking `held` state (accepted,
  awaiting advance) stays unused. The cancellation refund is still a % of `advance_due` (the snapshot), not of the
  advance actually recorded.

Balance is always computed, never stored separately. No payment gateway, ever.

## Cancellation (REQ-22, EUC-16)

Customer can cancel `requested | held | confirmed` bookings when `slot.date > today`. Reason required (DB check). Slot back to `available`. `completed` → 409. Built 2026-11-22: `closed_as = 'cancelled'`; `refund_percent` from `policy_snapshot` tiers by days before the event; `refund_amount` = that % of `advance_due`, only if the booking was `confirmed` (recorded, never paid out). Both sides are emailed, with the recorded refund (srs-alignment #43). In-app notification to the other side (REQ-45, #46).

## Scheduled jobs

| Job | Every | Does |
|---|---|---|
| release-expired-holds | 30 s | REQ-18 |
| expire-quotations | 30 s + before reads (built #48) | `proposed` rows with `valid_until < today` → `expired`, notify both (EUC-18 5.1) |
| complete-bookings | daily 03:00 PKT | `confirmed` bookings whose slot date has passed → `completed` |
| weather-advisory | job every 30 min, each booking every 6 h (3 h on the last day), failures retried after 30 min doubling to 6 h (built #50) | `confirmed` bookings at an outdoor / semi-outdoor venue or hall with a location, event today to 5 days ahead → one forecast per venue → advisory on heavy rain / thunderstorm in the event's hours (+2 h before), cleared if a later forecast is good; customer notified (REQ-46). `npm run weather:check` runs a pass now |
| refresh-google-reviews | daily | re-fetch for venues with `google_place_id` |

Use `node-cron` in the API process for the FYP. Jobs must be idempotent (safe to run twice).

**Built (2026-11-22):** `modules/bookings/jobs.js` runs every 30 s in the API process (`server.js`, not in tests): releases expired holds, turns unanswered `requested` bookings whose date has passed into `cancelled` / `closed_as = 'expired'`, and `confirmed` ones into `completed`, each with a `booking_events` row (actor `system`). The same settle runs lazily before every booking read and change, so correctness never waits for the timer.

**Booking emails (2026-12-04, srs-alignment #43):** `modules/bookings/bookingEmails.js`. Every status change queues
its `booking_emails` rows in the same transaction (`queueBookingEmails`; the settle queues expired / completed in the
same SQL statement) and sends them after the commit (`deliverQuietly`; a failure never affects the booking). The 30 s
job also runs `retryBookingEmails`: unsent rows, backoff 2 min × attempts, at most 5 attempts. Delivery locks the row
(`FOR UPDATE SKIP LOCKED`) and skips sent ones, so an email is never sent twice. Templates in
`integrations/mailer.js` (`bookingEmail`, `sendBookingEmail`).

| Event | Customer | Owner |
|---|---|---|
| request created | receipt | new request to confirm or decline |
| owner confirms | confirmed: advance due, policy tiers | n/a (their action) |
| owner declines | declined: their reason | n/a (their action) |
| customer cancels | cancelled: recorded refund | cancelled: refund to return |
| request expires (job) | expired | expired |
| event completed (job) | completed | completed |

## Real-time (built 2026-12-04, srs-alignment #44)

`server/src/realtime/index.js`. Every slot change emits `slot:updated` to room `venue:<id>` **after COMMIT**: services
call `afterCommit(client, () => emitSlotChanges(rows))` inside the transaction (`db/withTransaction.js`; dropped on
rollback, run right away on the pool). Emitted by hold (and the customer's other released holds), release, book,
cancel, decline, the release job, block, unblock, offline booking and its cancel. Slot rebuilds (owner edit, approval)
emit `calendar:changed`. A customer's holds are released when their last socket has been gone 45 s (REQ-18). Client:
`client/src/lib/socket.js` (one connection for the visit) + `features/booking/useVenueLive.js`; the venue page and
the owner calendar re-read on events and poll only while disconnected.

## Tests that must exist

- Two customers hold the same slot concurrently → exactly one succeeds (`Promise.all` against a real Postgres).
- Customer books after hold expired → 409.
- Offline booking on a held slot → 409.
- Owner blocks a booked slot → 409.
- Payment larger than balance → 422.
- Cancel a completed booking → 409.
- Counter-offer by the same side that proposed → 403.

## Disputes on a booking (REQ-48, srs-alignment #41)

- Either party (the customer, or the owner of the booking's venue) can open a dispute on a `confirmed`, `completed`
  or `cancelled` booking; requests that were never confirmed are cancelled instead. One open dispute per booking per
  party (`disputes_one_open_per_party`).
- A dispute never changes the booking, its slot or its money. The admin's decision (outcome and any compensation) is
  recorded on the dispute only; the parties settle it between them (payments are tracked, never processed).
- Dispute states: `open -> under_review` (an admin takes it) `-> resolved`, and `open | under_review -> rejected`.
  Each step locks the dispute row (`SELECT ... FOR UPDATE`), is audited, and emails both parties after the commit.
