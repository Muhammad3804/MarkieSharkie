# Progress log

Read this at the start of every session. Update it at the end of every task (changelog entry, plus Current state,
Decisions and TODO if they changed) and commit it with the code.

Last updated: 2026-12-10

## Current state

### Server (`server/`, added 2026-11-21)

- **Venues (Phase 2, 2026-11-22, branch `feat/server-venues`):** public `GET /api/venues/landing`, `/api/venues`
  (Explore filters), `/api/venues/:id`, `/api/venues/:id/availability`, `/api/stats` (approved + active only);
  owner `/api/owner/draft`, `/api/owner/uploads`, `/api/owner/venues[/:id]` (submit, resubmit, my venues, retry
  image checks); admin `/api/admin/venues[...]` (queue, review, decisions, bulk), `/api/admin/images`, `/stats`,
  `/audit`. Photos go through the AI check (Sightengine; fake without keys). Files under `server/uploads/` served at
  `/uploads`. The home page, Explore, venue pages, Become a host and the admin approvals / venues / photos / overview /
  audit / users / disputes & reports pages, bookings, invitations and disputes use real data. No browser mock store
  is left (`api/mockStore.js` deleted 2026-11-23).

- Node 20, ES modules, Express 4.22, `pg` 8 (raw SQL, `$n` params only), node-pg-migrate 9 (SQL migrations), Zod 4,
  dotenv 18 (loads the repo-root `.env`; shell vars win), helmet, cors, cookie-parser, express-rate-limit 8, argon2
  0.44.0 (pinned), jsonwebtoken 9, pino 10 + pino-http 11. Dev: Vitest 4, Supertest 7, ESLint 10 (flat config with a
  `no-restricted-syntax` rule against interpolated / concatenated SQL in `.query()`), Prettier 3 (no semicolons,
  single quotes, 120 cols, same as the client), `yaml` (OpenAPI test). npm `overrides` pins node-pg-migrate's `glob` to
  ^14.0.6 (fixes 3 moderate advisories; `npm audit` = 0)
- Layout: `src/{app.js, server.js, config/, db/, lib/, middleware/, modules/auth, modules/users}`, `migrations/`,
  `scripts/`, `tests/`, `openapi.yaml`. `src/lib/` (AppError, logger, validators, pg error mapping) is the one folder
  not in the brief's list; architecture.md updated
- `config/env.js`: Zod-parsed env, exits with a list of problems. `JWT_ACCESS_SECRET` >= 32 chars and not a
  placeholder (`change-me`...). Vars: `NODE_ENV, PORT, CLIENT_ORIGIN, DATABASE_URL, TEST_DATABASE_URL,
  JWT_ACCESS_SECRET, ACCESS_TOKEN_TTL_MINUTES=15, REFRESH_TOKEN_TTL_DAYS=7, SESSION_INACTIVITY_MINUTES=30,
  LOGIN_MAX_ATTEMPTS=5, LOGIN_LOCK_MINUTES=15, SLOT_HOLD_MINUTES=10, TRUST_PROXY=false, LOG_LEVEL=info`.
  `NODE_ENV=test` switches the pool to `TEST_DATABASE_URL` and refuses if it is the same DB as `DATABASE_URL`
- `db/pool.js` (one Pool; `date` columns stay `YYYY-MM-DD` strings, numeric stays a string), `db/withTransaction.js`
- Middleware: `errorHandler` (AppError -> `{ error: { code, message, details? } }`; body-parser errors -> 400
  `INVALID_JSON` / 413; anything else -> 500 `INTERNAL_ERROR`, no stack or SQL), `notFound`, `validate({ body, params,
  query })` (strict schemas, per-field details), `authenticate`, `requireRole`, `rateLimit`
- Hardening: helmet, CORS only `CLIENT_ORIGIN` with credentials, JSON 1 MB, cookie-parser, `trust proxy` from env,
  rate limits register 10/h, login 20/15 min, refresh 300/15 min per IP (60 until 2026-12-08). Request logs: method, path (no query), status,
  request id; no headers, cookies or bodies; pino `redact` for password / token / phone keys; pg `detail` stripped
- Routes (all in `server/openapi.yaml`):

| Route | Who | SRS |
|---|---|---|
| `GET /api/health` | public | `SELECT 1` -> `{ status: 'ok', db: 'up' }` |
| `POST /api/auth/register` | public, rate limited | EUC-01, REQ-1 |
| `POST /api/auth/login` | public, rate limited | EUC-02 1-6, REQ-2, REQ-3 |
| `POST /api/auth/refresh` | refresh cookie, rate limited | REQ-2 |
| `POST /api/auth/logout` | refresh cookie (optional) | EUC-02 7, UC-03 |
| `GET /api/me` | any role | EUC-03 2, REQ-4 |
| `PATCH /api/me` | customer, venue_owner, decorator | EUC-03 3-7 |
| `GET /api/me/searches`, `GET /api/me/bookings` | customer | EUC-03 2, REQ-4 |
| `GET`, `POST .../merge`, `PUT` / `DELETE /api/me/saved-venues[/:venueId]` | customer, venue_owner, decorator | [Design] srs-alignment #51 |

- Sessions: access JWT HS256 15 min `{ sub, role }` + iss `markiesharkie-api` / aud `markiesharkie-client`; refresh
  token 32 random bytes base64url, SHA-256 in `refresh_tokens`, cookie `ms_refresh` (httpOnly, SameSite=Strict,
  Path=/api/auth, Secure in production). Login response `{ accessToken, user, homePath }`; refresh returns the same
- Phone: accepts `03XX-XXXXXXX`, `03XXXXXXXXX`, `+92 3XX XXXXXXX`, `+923XXXXXXXXX` (spaces / dashes anywhere),
  stores `+923XXXXXXXXX`. Field rules shared by register, PATCH /me and create-admin in `src/lib/validators.js`
- Scripts: `migrate`, `migrate:test`, `migrate:create`, `db:check`, `create-admin` (interactive, hidden password;
  also accepts piped input), `seed:admin` (from SEED_ADMIN_* in `.env`, idempotent, `-- --reset-password`)
- Tests: 14 files (209 tests on 2026-11-22) in `server/tests/` against `markiesharkie_test` (global setup guards + migrates; `TRUNCATE ...
  CASCADE` before each test; files run one at a time). Test names carry the SRS ids
- Windows notes: run npm from PowerShell or a normal terminal. Git Bash without `ComSpec` set can't run npm scripts
  or argon2's install script

### Stack (client only so far)

- Vite 8, React 19 (hoists `<title>`/`<meta>` from components), Tailwind CSS 4 (`@tailwindcss/vite`, CSS-first `@theme`)
- React Router 7 data router (`createBrowserRouter`), `motion` 14 (`motion/react`) for the chat morph
- Leaflet 1.9 + OpenStreetMap tiles (no API key) for the Explore map and the host pin, lazy-loaded
- three 0.187 + @react-three/fiber 9 for the hall 3D model (`features/venues/HallModel3D.jsx`), lazy-loaded. Uses three's
  own `OrbitControls`/`EdgesGeometry`. @react-three/drei 10.7.9 (added 2026-11-22) only in the uploaded-walkthrough viewer
  (`features/venues/walkthrough/WalkthroughViewer.jsx`: `useGLTF`, `OrbitControls`, `Bounds`, `useProgress`), a lazy chunk
- Zod 4 in the client for the host wizard's per-step validation (same library the server will use)
- qrcode (QR PNG data URLs), lz-string (invitation card in the link hash), html-to-image (card PNG, lazy-loaded)
- oxlint for linting. No test runner set up yet. playwright-cli used for manual browser checks
- No server, DB or PWA setup yet. All data is mock

### Routes (`client/src/app/router.jsx`, all under the root `AuthProvider` route)

| Path | Page | Notes |
|---|---|---|
| `/` | `pages/Landing.jsx` | eager |
| `/explore` | `pages/Explore.jsx` | lazy via `app/VenueDetailRoute.jsx` (`ExploreRoute`); all state in the query string |
| `/search` | `app/SearchRedirect.jsx` | redirects to `/explore` with the same query |
| `/about` | `pages/About.jsx` | lazy via `app/VenueDetailRoute.jsx` (`AboutRoute`); `#how-it-works`, `#features`, `#team`, `#faq` anchors |
| `/venues/:id` | `pages/VenueDetail.jsx` | lazy via `app/VenueDetailRoute.jsx`; tabs via `?tab=halls\|menu\|availability\|reviews` |
| `/venues/:id/photos` | `pages/VenuePhotos.jsx` | lazy; `?hall=` and `#photoId` select hall/photo |
| `/saved` | `pages/SavedVenues.jsx` | lazy, public; saved venues (wishlist) of this browser, linked from the account menu |
| `/host` | `pages/HostIntro.jsx` | lazy; "Become a host" landing, "Continue your listing" card when a draft exists |
| `/host/submitted` | `pages/HostSubmitted.jsx` | lazy; "Pending verification" success screen |
| `/me` | `pages/Profile.jsx` | lazy (`ProfileRoute`); EUC-03 profile for every role, edit via `PATCH /api/me` (admins read-only), customer past searches + bookings from `/api/me/searches`, `/api/me/bookings`; `RequireAuth`; linked from the avatar menu |
| `/bookings` | `pages/MyBookings.jsx` | lazy; My bookings with status badges, cancel, dev-only owner actions; `RequireAuth` |

Outside `PublicLayout` (own full-screen shell, no header/footer/chat):

| Path | Page | Notes |
|---|---|---|
| `/host/new` | `app/HostResumeRedirect.jsx` | redirects to the draft's `lastStep` or `about`; `RequireAuth` |
| `/host/new/:step` | `pages/HostWizard.jsx` | listing wizard; `RequireAuth` (`TODO(auth)` venue_owner role) |
| `/venues/:id/book/:step` | `pages/BookingFlow.jsx` | booking flow (`selection`, `details`, `add-ons`, `price`, `review`, `confirmation?ref=`); `RequireAuth` |
| `/bookings/:id/invite/:step?` | `pages/InvitationBuilder.jsx` | QR invitation builder (`template`, `details`, `review`); Confirmed bookings only; `RequireAuth` |
| `/invite/:id` | `pages/GuestInvitation.jsx` | public guest invitation + RSVP, no account, no chrome; card from the store or the `#c=` hash |
| `/admin/*` | `features/admin/AdminLayout.jsx` + `pages/admin/*` | admin dashboard, lazy (`app/adminRoutes.jsx`); `TODO(auth)` RequireRole('admin') |

- Login (dummy, see "Login" below): header "Log in" / avatar menu; `RequireAuth` shows a "Log in to continue" card
  on guarded routes when signed out
- Header nav links `/`, `/explore`, `/host` ("Become a host"), `/bookings` ("My bookings"), `/about`. Footer "List your space" and the About
  "List your venue" buttons also go to `/host`. `/owner` (dashboard) doesn't exist yet
- Footer has a "MarkieSharkie" column: About us, How it works (`/about#how-it-works`), FAQs (`/about#faq`). Below lg the
  footer is a grid (2 columns, 4 from sm); flex row from lg
- `PublicLayout`: `SiteHeader` (sticky, 116px), `<main class="@container">`, `SiteFooter`, `ChatWidget`, `<ScrollRestoration />` (default key)

### Key files

- `src/index.css`: theme tokens (maroon palette, fonts, shadows, glow keyframes), `page-container`, `page-inset-left`,
  `font-heading`, `scrollbar-none` utilities, `scroll-padding-top: 132px`, scroll lock while a modal `<dialog>` is open
- `src/lib/money.js`: `toPaisa`, `formatPaisa`, `formatAmount` (integer paisa, output like `Rs. 187,750`)
- `src/lib/format.js`: `formatTime` (h:mm AM/PM), `formatEventDate`, `timeAgo`, `formatPKR`, `todayKey()` (today in Pakistan time)
- `src/lib/days.js`: yyyy-mm-dd day-key maths (`addDays`, `daysBetween`, `addMonths`, `monthDiff`, ...)
- `src/lib/phone.js`: `normalizePkMobile` (03XX-XXXXXXX / +92 3XX XXXXXXX -> `+923XXXXXXXXX`), `formatPkMobile`
- `src/lib/booking.js`: `SLOT_HOLD_MINUTES = 10`, `MIN_GUESTS = 25`, `DEFAULT_GUESTS = '50'`, `guestCountError(value, hall)`, `SLOT_PRESETS` (Lunch / Evening with start/end), `billableGuests`, `SLOT_STATUS_LABELS`, `bookingStatusView` (status -> label), `bookingReference` (`MS-XXXXXX`)
- `src/lib/money.js` also has `paisaToAmount` (paisa -> `"187750.50"`)
- `src/api/bookings.js`: booking mock (see "Live availability and booking flow")
- `src/features/booking/`: flow steps, draft store, hold helpers, pricing/refund maths, calendar nav, live availability hook,
  .ics (`eventIcs` / `downloadIcsFile` are generic, the guest page uses them too)
- `src/api/invitations.js`: invitation / guest / RSVP mock (see "QR invitations")
- `src/features/invitations/`: `InvitationCard` (4 designs + `InviteFonts`), `QrShare`, `useQrCode`, `RsvpSummary`,
  `link.js` (hash encode/decode, guest URL, maps URL), `schema.js`, `draft.js`, `options.js`, `format.js`, `steps.js`
- `src/api/venues.js`: `getVenueById(id)`, `getLandingSections()` and `searchVenues(filters)`, backed by `mockVenues.js`
  plus approved listings from `api/listings.js`; suspended venues are filtered out. `listMockCatalog()` for admin.
  `getPlatformStats()` (venue/hall/city counts, average rating) for About. Swap the bodies for `GET /api/venues/:id`,
  `GET /api/venues/landing`, `GET /api/venues?<query>` and `GET /api/stats` later. The only
  file that imports `mockVenues.js`
- `src/api/chat.js`: `sendMessage({ message, history })` stub, returns `null`
- `src/features/admin/changes.js`: the admin "data changed" signal (pages refetch after a write, also across tabs)
  and a separate one for the sidebar badge numbers. (`src/api/mockStore.js` was deleted 2026-11-23.)
- `src/api/listings.js`: submitted listings (localStorage `markiesharkie:listings`, files in IndexedDB
  `markiesharkie-listings`), venue suspensions, `listingToVenue()` (payload → the same venue shape as `getMockVenue`),
  `getPublicListingVenues()` (approved + active + not suspended only). Seeds from `features/admin/seedListings.js`
- `src/api/admin.js`: admin API on `/api/admin/...`: approvals, flagged images, venues, users, disputes, listing
  reports, audit log, overview, notifications, global search. The server audits every write. `CURRENT_ADMIN` is the
  signed-in admin
- `src/api/disputes.js`: disputes for the booking's customer and venue owner (open with photos, list, read, reply,
  private evidence as blob URLs) and "Report this listing"
- `src/features/venues/mockVenues.js`: 48 landing cards (`landingSections`) and `getMockVenue(id)`, which builds full venue
  detail (halls, bridal suite, menus, reviews, rating counts, booked dates, lat/lng/address, gallery per hall)
- `src/features/venues/constants.js`: `VENUE_TABS`, `AMENITIES`, `EVENT_LABELS`, `GALLERY_SECTIONS`
- `src/features/venues/useVenue.js`: `{ status: loading|ready|not-found|error, venue, reload }`
- `src/features/venues/useLandingSections.js`: `{ status: loading|ready|error, sections, reload }`
- `src/features/venues/useCenteredSticky.js`: sets inline `top` on the sticky booking panel (lg+ only)
- `src/features/chatbot/`: `ChatWidget` (state + route-based `compact`), `AskAiButton`, `ChatPanel`, `morph.js` (timings)
- `src/features/explore/`: `filters.js` (URL params <-> filters, option lists, `PAGE_SIZE = 12`), `useVenueSearch`,
  `FiltersPanel`, `FilterSheet` (mobile `<dialog>` bottom sheet), `Pagination`, `VenueMap` (Leaflet)
- `src/features/about/`: `content.js` (customer/owner steps, features, team, FAQs; each line tagged with the REQ it
  describes), `icons.jsx` (inline Lucide-shape SVGs, `currentColor`), `usePlatformStats`
- `src/features/wishlist/`: `wishlist.js` (`useIsWishlisted`, `useWishlistIds`, `useWishlistMode`, `toggleWishlist`,
  `removeFromWishlist`; the account via `api/savedVenues.js` when signed in, else localStorage
  `markiesharkie:wishlist`), `WishlistButton`. The venue page's
  Save button uses the same store
- `src/features/explore/lastSearch.js`: last Explore URL in sessionStorage (the venue page's back arrow)
- `src/features/profile/ChangePassword.jsx`: Profile password change by emailed code, stays logged in
- `src/features/search/SearchBar.jsx` (field `city`, prefill via `initial`, submits to `/explore` or `onSearch`), `src/features/venues/VenueCard.jsx`, `VenueRow.jsx` (landing)
- `src/components/ui/`: `Button` (primary/outline, `to` renders a Link), `Logo`
- `src/components/venue/`: `Gallery`, `SectionTabs`, `ListingSummary`, `HostRow`, `TrustDetails`, `AboutSection`,
  `AmenityList`, `AvailabilityCalendar`, `ReviewsSection`/`ReviewCard`/`StarRow`/`Avatar`, `LocationSection`,
  `EventNotes`, `HallCard`, `MenuCard`, `BookingSidebar`, `Lightbox`, `VenueDetailSkeleton`
- Assets: `src/assets/venues/` (landing WebP), `assets/gallery/` (29 WebP), `assets/venue-detail/`, `assets/icons/`, `assets/brand/`

### Login (real server auth since 2026-11-22)

- `src/api/http.js`: the one fetch wrapper. Base `VITE_API_URL` (default `http://localhost:4000/api`; Vite reads
  `.env` from `client/`, so the root `.env` value is not used), JSON, `credentials: 'include'`, `Authorization: Bearer`
  from an **in-memory** access token, errors normalised to `ApiError { status, code, message, fieldErrors }`, one
  refresh-and-retry on 401, then the auth layer's unauthorized handler
- `src/api/auth.js`: `logInWithPassword` (`POST /auth/login`), `signUp` (`POST /auth/register` then login, so the
  trigger still resumes; `REGISTERED_LOGIN_FAILED` sends the person to the login step), `signOut` (`POST /auth/logout`),
  `restoreSession` (page load: `POST /auth/refresh` with the httpOnly cookie, then `GET /me`), `getSessionUser` (sync;
  `userId` mirrors `id` for `api/bookings.js`), `subscribeAuth` / `getAuthSnapshot` (`{ ready, user }`),
  `onUnauthorized`. Refresh runs once at a time (one promise per tab, Web Lock across tabs) because refresh tokens are
  single-use (srs-alignment #26). Login / logout in one tab reach the others (BroadcastChannel)
  - "Keep me logged in" off: the server always sets a 7-day cookie, so the client stores a session-only flag plus a
    browser-session cookie `ms_session_alive`; on the next browser start the session is ended instead of restored
  - Google / Apple buttons hidden
  - Password reset: `requestPasswordReset`, `verifyResetCode`, `resetPassword` (REQ-2, emailed 6-digit code). Modal
    steps forgot (email) -> code (OtpInput, resend timer, server check) -> newPassword -> login with "Password changed"
  - `WelcomeToast` after a modal login (`firstLogin` from the server); `RequireRole role="admin"` guards `/admin`
- Modal: start (phone or email -> Continue, always to the password step: no account lookup, srs-alignment #23) ->
  "Welcome back" (password, Keep me logged in, Forgot password?, "New to MarkieSharkie? Create an account") or signup
  (account type: Book venues = `customer`, List my venue = `venue_owner` (+ business name, business contact number),
  Offer decor = `decorator` (+ business name, short description); the host trigger preselects venue owner). Server
  errors show under the matching field (400 / 409 `details`); wrong password and unknown account get the same message;
  423 lock, 403 suspended, 429 rate limit and network errors show as an alert
- `RequireAuth` waits for the restore (`ready`) so a refresh doesn't flash the login card
- Triggers (`useRequireAuth()(intent, action)`, resumed after login or signup, dropped if the modal closes): "Check
  availability" (`BookingSidebar`), "Let’s get started" on `/host`, header "My bookings"
- `src/lib/accountRules.js`: client field rules (plus `businessNameError`, `bioError`); the server's Zod rules decide

### Landing page (`/`)

- Figma "fyp" frame 1:3. Navbar centered, sticky. Shared container `page-container` = `max-w-screen-2xl` + `px-4 md:px-6 lg:px-8`
- Centered search bar (UI only). Venue rows (Highly Rated, Popular in Islamabad / Lahore / Faisalabad) bleed to the right edge
  using `page-inset-left`
- Rows load via `useLandingSections` → `getLandingSections()`. Skeleton rows while loading, error + Try again on failure
- All photos WebP, lazy below the fold, explicit width/height
- Card price format: `Rs. 3,755` per guest

### Explore (`/explore`)

- No Figma frame; built from the landing tokens and `VenueCard` (`fluid` variant in a CSS auto-fill grid)
- URL params: `city` (`location` still accepted), `date`, `guests`, `eventType`, `priceMin`, `priceMax` (rupees per guest),
  `capacity` (`up-to-500|500-750|750-plus`), `rating` (`4.6|4.8|4.9`), `setting` (venue_type list), `amenities` (list),
  `catering=1`, `section` (landing row id, from "See All"), `sort` (`recommended|price-asc|price-desc|rating|capacity`),
  `page`, `map=1`. Invalid values are dropped
- Search: full bar from lg; below lg a one-line summary that opens it. Submitting pushes a history entry
- Filters: sidebar at lg+ (xl+ when the map is open), bottom sheet below that. Changes apply live with `replace`
  (no history per checkbox) and reset to page 1. Price commits on blur/Enter. Removable chips + "Clear all"
- Date filter hides venues booked that day (REQ-12 "only venues free on that date"); guests = capacity >= guests
- Sort: recommended = rating + log10(reviews)/4 (the no-history fallback for REQ-15). Price sorts use integer paisa
- Results: 12 per page, numbered pagination links, skeleton on first load, previous results dimmed while refetching,
  empty state with "Clear filters" / "Start a new search", error + Try again, sr-only status with the count
- Map (`map=1`): split view at lg+ (sticky), replaces the list below lg. Price pills for the current page;
  hovering/focusing a card highlights its pill; clicking a pill opens a popup linking to the venue. Wheel zoom only
  after clicking the map
- Wishlist hearts on every `VenueCard` (landing too). `VenueCard` is now an `<article>` with the link and the heart as
  siblings (a button can't sit inside a link)
- Mock data: the six headline amenities (incl. catering) now drop out for some venues (separate seed, so other
  mock details didn't change); `getAllMockVenues()` added

### About (`/about`)

- No Figma frame; built from the landing tokens. ui-ux-pro-max used for structure (Swiss grid, subtle motion,
  spacious density); its navy/Playfair palette was ignored in favour of the maroon theme
- Sections: hero (mission, Explore / List your venue CTAs, photo collage with a "Slot held for 10 minutes" chip),
  stats strip (`<dl>`, live from `getPlatformStats()`, skeleton while loading, hidden on error), how it works (customer 4
  steps, owner 3 steps, numbered `<ol>` with connectors), 4 key features, team (Shayaan, Sadaf, Muhammad; initial +
  "Photo coming soon" placeholder, role shown only when set), FAQ (7 native `<details>`), maroon "List your venue" band
- FAQ copy follows the SRS: payments tracked not processed, 10-min hold, one booking per slot, cancel before event
  date, guests need no account, admin + AI photo checks, decor separate from venue booking
- Lazy page, so About scrolls to `location.hash` itself after mounting (lands below the sticky header)
- Tested with playwright-cli at 375, 768, 1024 (footer) and 1512: no horizontal scroll, no targets under 24px, FAQ by
  keyboard, footer hash links from `/`, mobile menu link. Reviewed with web-design-guidelines

### Become a host wizard (`/host`, `/host/new/:step`)

- No Figma; Airbnb host onboarding as the UX reference (one question per screen, big type), maroon tokens, ui-ux-pro-max
  for UX rules. Frontend only: `api/host.js` has `loadDraft`/`saveDraft`/`clearDraft` (localStorage
  `markiesharkie:host-draft`) and `submitListing` (creates a `pending` listing in `api/listings.js`, see Admin)
- Steps (`features/host/steps.js`, 21 screens): `about` (intro) → `venue-type`, `name` (+ hosting since), `location`,
  `pin`, `directions` (landmark + minutes + getting there), `halls` (+ length × width × ceiling ft, live area,
  description), `bridal-suite`, `events` → `stand-out` (intro) → `amenities` (+ parking spaces), `photos`, `layout`
  (floor plan image/PDF + stage/entrance/seating on a 3 × 3 grid), `walkthrough` (generate / upload / link / skip),
  `title` → `finish` (intro) → `menus` (dish sections), `custom`, `rules` (+ Custom policy builder), `house-rules`,
  `review`
- Gap audit (2026-11-17): every field the venue page shows is now collected or derived. Derived: tagline/kind (from
  category), highlights, capacity, price from, event timing (lunch start / dinner end). Not host data: reviews, rating
  categories, reply time, top host, booked/available dates, approval/verification status
- Layout: floor plan JPEG/PNG/PDF ≤ 10 MB (IndexedDB like photos). Zones are radio grids (cells "Back left" …
  "Front right"), drawn as badges over the plan; two zones can't share a cell
- 3D: `HallModel3D` builds the room from L × W × ceiling: floor, three translucent walls, outline box, stage (maroon,
  flush to the wall when at the back/front), doorway (gold) on the wall nearest the entrance cell, round tables in
  the seating band (or across the floor). `frameloop="demand"`, drag/scroll/pinch plus Turn left/right, Zoom, Reset
  buttons, `role="img"` summary, WebGL error fallback. Camera pulls back on narrow canvases. Upload accepts
  .glb/.gltf ≤ 50 MB or 360° JPEG ≤ 20 MB (api-and-security.md); link must be https
- Menu sections: each package starts with Appetizers, Main course, Rice / Biryani, BBQ, Breads, Desserts / Sweets,
  Drinks (+ template extras like "Salads & raita"); each is a tag input; ↑/↓ reorder (focus kept), rename/remove
  custom ones, add your own; ≥ 1 dish per package, ≤ 60. Saved as `menu_items.category` = section name
- Custom cancellation: rows of from-days / to-days (empty = or more) / refund %, add/remove, note; rows can't overlap
  (`[from, to)` ranges), ≤ 6 rows. Review lists them as "30 or more days before: 100% back"
- Draft v2 (`DRAFT_VERSION = 2`): v1 drafts are migrated (flat dishes → Main course, "lobby" photos → "hallway")
- Shell: logo, "Questions?" (native `<dialog>` drawer with per-step tips), "Save & exit" (to `/`), "Draft saved"
  indicator. Fixed bottom bar: 3-segment progress (one per phase, `role="progressbar"`), Back, Next. Next uses
  `aria-disabled` (not `disabled`) so pressing it shows every error and focuses the first invalid field. Enter = Next
  (form submit from inputs, window listener when focus isn't on a control). Step slide via `AnimatePresence`
  (direction-aware, crossfade only with reduced motion). Focus moves to the new step's `h1`
- URL guard: opening a later step while an earlier one is invalid redirects to the first invalid step
- Review: summary card per section with "Edit" → `/host/new/:step?from=review`; Next then reads "Back to review"
- Draft (`features/host/draft.js`) is shaped like the tables (`venue`, `halls`, `venueImages`, `menuPackages` with
  `sections[].items` → `menu_items`, `addOns`, upload walkthroughs → `walkthrough_assets`) plus UI-only fields. `toListingPayload()` builds the submit body and derives `venue_type`,
  `capacity` (largest hall), `base_price` (cheapest package per head, integer paisa maths)
- State: `features/host/draftStore.js` (`useSyncExternalStore`), every edit saved immediately. Photo files in IndexedDB
  (`features/host/photoStore.js`, db `markiesharkie-host`), metadata in the draft, so refresh and resume keep photos
  (memory fallback if IndexedDB is blocked)
- Validation: `features/host/schema.js`, one Zod schema per step + plain cross-field checks (unique hall names, photo
  per hall + cover, lunch before dinner, menu min guests ≤ largest hall). Errors show on blur or after Next
- Photos: zones per hall (Main hall, Stage, Seating, Bridal room, Washrooms) + venue-wide (Entrance, Exterior,
  Parking, Lobby / hallways = `hallway`, the venue page's Hallway section). Upload button or drag and drop, JPEG/PNG ≤ 5 MB (REQ-8), ≥ 5 total, ≥ 1 per hall, ≤ 60. Reorder
  by drag or ←/→ buttons, star = cover (first photo by default), remove with confirm
- Map pin: Leaflet draggable marker, click map to move, arrow keys on the focused pin, "Use my location" (rejects
  points outside Pakistan), optional Google Maps link (https maps.app.goo.gl / google.com/maps only)
- Tested with playwright-cli at 375×812 and 1512×900: full flow to submit, refresh mid-flow, Back, Save & exit +
  resume, URL skip guard, edit-from-review, photo upload/drop/reject/reorder/cover/remove + refresh, help drawer +
  Esc, reduced motion, no horizontal scroll on any step. `.playwright-cli/host-flow2.js` replays the full 21-screen
  flow incl. the error cases (landmark pair, empty bridal suite, zone clash, bad tour link, tier overlap)

### Live availability and booking flow (`/venues/:id`, `/venues/:id/book/:step`, `/bookings`)

- No Figma; host wizard step pattern and components (`StepHeading`, `TextField`, `ChoiceCard`, `Counter`,
  `HelpDrawer`, `WizardContext`), maroon tokens, ui-ux-pro-max for UX rules (soft layered card shadows, roomy cards)
- Mock API `api/bookings.js` (localStorage `markiesharkie:bookings`): rows shaped like `time_slots` and `bookings`
  (+ `booking_add_ons` as `addOns`) in camelCase. Each export names the endpoint that replaces it: `getVenueSlots`,
  `checkSlot`, `holdSlot`, `getHold`, `releaseHold`, `requestBooking`, `listMyBookings`, `getBooking`,
  `cancelBooking`, `devOwnerAction` (dev only), `resetBookings` (admin "Reset demo data" calls it)
- Slots are **per hall** x Lunch / Evening (srs-alignment #19). Untouched slots derive from `venue.bookedDates` (some
  days fully booked, some partly). Expired holds read as available (lazy check). Writes run inside
  `navigator.locks` (the browser stand-in for `SELECT ... FOR UPDATE` across tabs). A hold on a held or booked slot
  is refused with `SLOT_UNAVAILABLE` + nearest free dates (same hall/slot) and other free halls
- `holdToken` per tab (sessionStorage) stands in for the customer session, so two tabs act as two customers
- Calendar (`components/venue/CalendarMonth.jsx` + `features/booking/calendarNav.js`): today from `todayKey()` (PKT),
  back button disabled on the current month, up to 12 months ahead, past days `aria-disabled` and greyed, today
  ringed (`aria-current="date"`). WAI-ARIA grid, roving tabindex, arrows / Home / End / PageUp / PageDown
  (+ Shift = year). Two dots per day (Lunch, Evening: green free, amber partly, red taken), struck-through number
  when fully booked, legend. The aria-label carries the same info. Two months from md, one below
- `useSlotAvailability(venue)`: refetches on any mock store change (incl. other tabs via `storage`) and when the
  next hold expires; per-day states precomputed. The venue page shows a per-hall x per-slot panel for the picked day
  (free slots fill the booking panel)
- Booking panel: date field opens a one-month picker popover (same rules), slot and hall options say "On hold" /
  "Booked", live total = menu x billable guests + hall hire. Check availability: free -> hold + flow; taken ->
  inline message with date / hall chips. Panel state is prefilled from the booking draft (flow "Edit" comes back
  filled)
- Flow (`pages/BookingFlow.jsx`): own shell like the host wizard (logo, hold timer pill, Questions?, Save & exit;
  5-segment progress bar, Back / Next, Enter = Next, slide + focus to h1, URL per step, `?from=review`, URL guard to
  the first invalid step). Draft autosaved per venue in localStorage `markiesharkie:booking-drafts`
  (`features/booking/draft.js`); the hold ref is per tab in sessionStorage. Refresh keeps hold and answers. Leaving
  the flow (Save & exit, Edit date/time/hall, Back from step 1) releases the hold. `main` clips horizontal overflow
  so the step slide never causes a sideways scroll
- Hold: 10 min (`SLOT_HOLD_MINUTES`), countdown pill on every step (amber under 2 min; only the pill re-renders each
  second), screen-reader announcements at 5 / 2 / 1 min and 30 s. On expiry the slot is released and a modal offers
  Try again (re-hold if still free, otherwise the reason + alternatives) or Choose another slot
- Steps: Your selection (summary + Edit; guests and menu edit inline), Event details (event type, event name, host
  name, Pakistani mobile, special requests <= 500), Add-ons (venue's Sound system / DJ and SMD screen, 0-4 each,
  empty state), Price breakdown (menu x billable guests + hall hire + add-ons, advance % from the venue, balance,
  cancellation policy incl. custom tiers and what cancelling today returns, house rules), Review & request (summary
  with Edit links, agree checkbox), Confirmation ("Pending owner approval", `MS-` reference, what happens next, Add
  to calendar .ics, View my bookings)
- Money: integer paisa throughout (`features/booking/pricing.js`). A menu whose `min_guests` is above the guest count
  is charged for its minimum (REQ-35), shown in the panel and the breakdown
- `/bookings`: Upcoming / Past and cancelled, status badges (Pending owner approval, Accepted · pay advance,
  Confirmed, Completed, Cancelled, Expired), Add to calendar, Cancel (dialog with required reason and the refund the
  policy gives on the advance paid). Dev builds show "Owner (dev only)" Accept / Reject / Record advance. Loading,
  empty and error states; refreshes live
- Lazy job on read: `requested` / `held` past the event date -> cancelled "Expired..."; `confirmed` -> `completed`
- Venue data added: mock venues get `addOns`, `bookingTerms` (advance %, policy, custom tiers, house rules = event
  notes) and `halls[].hallCharge` (own seed, nothing else shifted); approved listings map the wizard's booking
  rules, add-ons (with ids) and `hallCharge: '0.00'`
- Tested with playwright-cli at 375x812 and 1512x900 (`client/.playwright-cli/booking-calendar.js`,
  `booking-flow.js`): past dates unpickable and month back disabled, keyboard grid, picker Esc + focus return, tab A
  holds -> tab B sees "On hold" live and is refused with suggestions, refresh mid-flow keeps hold + answers, errors
  focus the first invalid field, full flow -> Pending owner approval, .ics download, tab B sees "Booked" without a
  reload, hold expiry with a fake clock in its own context (modal, slot released, Try again re-holds, Save & exit
  releases), dev accept -> advance -> cancel with refund preview -> slot available again, no horizontal scroll, no
  console errors. Note: `page.clock.install()` is context-wide and breaks motion animations for the rest of that
  context, so run clock tests in a separate context

### QR invitations (`/bookings/:id/invite/:step`, `/invite/:id`)

- REQ-36 to 39, SSD4/SSD5. Frontend only, on the mock `api/invitations.js` (localStorage `markiesharkie:invitations`:
  `invitations`, `guests`, `rsvps` rows in camelCase). Decisions in srs-alignment #21: RSVP is yes / no + party size,
  one open link, guests register themselves when they reply, proposed `[Design]` columns (template, event type, host
  names, reply-by, contact phone, `rsvps.party_size`)
- Entry: `/bookings` shows "Generate QR invitation" on **Confirmed** bookings only (then "Invitation & QR"). The builder
  shows "Invitations open once the booking is confirmed" for any other status, and `saveInvitation` refuses too
- Builder: booking-flow shell (logo, Draft saved, Questions?, Save & exit; 3-segment progress, Back / Next, URL per
  step, guard to the first invalid step, slide + focus to h1). Draft per booking in localStorage
  `markiesharkie:invitation-drafts`, prefilled from the saved invitation, else the booking (event name, type, host
  name, phone; reply-by = a week before the event)
  - Choose a design: 4 large radio cards, each a full preview with the host's own details: Classic maroon & gold,
    Floral pastel, Modern minimal, Mehndi festive (Urdu Bismillah + event type in Noto Nastaliq Urdu)
  - Event details: read-only "From your booking" (venue, hall, date, time, address, Google Maps link); event name,
    event type chips (Wedding, Walima, Mehndi, Barat, Engagement, Birthday, Corporate, Other), host family names,
    message (optional, 300), reply-by (from today, before the event day), contact phone (PK mobile). Zod per step.
    Live preview sticky beside the form at lg+, behind a "Show card preview" toggle below lg; updates per keystroke
  - Review & share: card + "Generate invitation" -> QR, download QR PNG, download card with QR (html-to-image, lazy
    loaded), copy link, WhatsApp (`wa.me` share link), Web Share (when supported). Editing later shows "Update
    invitation" (same id, new QR). Dev-only note on localhost explains `npm run dev -- --host`
- Card (`InvitationCard`): sized in container units (`cqi`), so thumbnails, preview, download and guest page share one
  component; small lines never go under 11px. Every font stack falls back to Noto Nastaliq Urdu and typed text has
  `dir="auto"`, so Urdu names and messages work in every design. Fonts (Cormorant Garamond, Great Vibes, Noto
  Nastaliq Urdu) load only on invitation pages with `crossOrigin` (html-to-image needs readable CSS; the site font
  `<link>` in `index.html` got `crossorigin` for the same reason)
- Link: `/invite/:id#c=<lz-string card>` (~540 chars, QR level M), so it opens on any device without our
  localStorage. The hash is untrusted: known keys only, typed and capped, maps URL rebuilt from numbers. The stored
  copy wins when this browser has one. `TODO(server)` short link, `TODO(lan)` uses `window.location.origin`
- Guest page: full-screen card in the chosen design with an open animation (rise + unfold; opacity only with reduced
  motion), Open in Google Maps, Add to calendar (.ics), Call the host, reply-by date. RSVP: Attending (people coming,
  1 to 20) or Can't make it, name, mobile. This device keeps the guest's `invite_token`, so the reply shows after a
  reload and can be changed until the reply-by day. "RSVP closed" after the deadline (or on/after the event day).
  Broken link -> "We couldn't open this invitation"
- Host view on `/bookings`: Attending replies, guests coming (of hall capacity), Can't make it, all replies (name,
  phone, response, people, when) in a disclosure; red warning when guests coming exceed the hall capacity, amber note
  when they exceed the booked guest count
- Tested with playwright-cli at 375x812 and 1512x900 (`client/.playwright-cli/invitation-flow.js`): button only on
  the Confirmed booking, template and details validation (focus to the first invalid field, reply-by on the event
  day refused), prefill, per-keystroke preview (incl. Urdu), mobile preview toggle, generate, QR + card PNG
  downloads, copy link (clipboard), WhatsApp href, guest link in a **fresh browser context** (empty storage, no site
  header), maps link, .ics, RSVP validation, attending x3, reload keeps it, change to no, reduced motion (no
  transform), RSVP closed via a past deadline, broken link, host counts + list + capacity warning (601 of 350), no
  horizontal scroll on any page, no console errors

### Admin dashboard (`/admin`)

- No Figma; ui-ux-pro-max "data-dense dashboard" style (Stripe/Linear-like) on the maroon tokens, Inter + DM Sans.
  Own shell outside `PublicLayout`. Frontend only, all data from `api/admin.js` + `api/listings.js`
- Shell (`features/admin/AdminLayout.jsx`): collapsible sidebar (240 / 68 px, remembered in localStorage
  `markiesharkie:admin-sidebar`) with count badges (pending listings, flagged images, open disputes + reports);
  native `<dialog>` drawer below lg; sticky top bar with global search (combobox over listings, venues, users),
  notifications popover (mark all read) and admin menu; breadcrumb (pages set the last crumb via `crumbs.js`);
  skip link; focus moves to the page `h1` on section change; toasts (`aria-live`, 5 s, pause on hover/focus)
- Every section, tab, filter, sort, page and open user is in the URL (`useUrlState`: filters replace, tabs/pages push)
- `useAdminData(load, key)`: loading / ready / error + reload; refetches after any admin write (this tab or
  another), keeping old rows on screen (dimmed) while it does
- Pages: Overview (5 KPI cards, weekly submitted vs approved chart with tooltip + table view, "Needs your
  attention", recent activity), Venue approvals (status tabs, search, city/type/date filters, sort via select +
  `aria-sort` headers, 10 per page, bulk approve; table at md+, cards below), review page `/admin/approvals/:id`
  (every wizard answer grouped by the 3 phases, HallCard with floor plan + zones + "View in 3D", photos per hall in
  the Lightbox with a mock AI score, map, MenuCard, policies; checklist photos / details / location with automatic
  hints, Approve needs all three ticked; Reject needs a reason ≥ 10 chars; Request changes needs a note; history;
  sticky action bar below xl), Flagged images (grid, AI score meter, Keep / Remove), All venues (Live / Suspended,
  suspend with optional reason, unsuspend), Users (server since 2026-11-23: role tabs incl. admins, status filter,
  search, side panel `?user=` with activity and admin history, suspend / reactivate / change role / delete, each with a
  required reason and an active-bookings warning), Disputes & reports (server since 2026-11-23: booking disputes with
  status / category / search, a `?dispute=` panel with the booking, its status history, both parties, private evidence,
  messages and internal notes, Start review → Resolve (outcome, recorded compensation) or Reject; listing reports with
  Start review → Resolve), Audit log (search, action type), Settings (platform facts, rules, your account)
- Every action has a confirm `<dialog>` (`ConfirmDialog`: Esc / backdrop cancel, focus on Cancel for destructive
  ones, errors stay in the dialog) and a toast. Empty, loading (skeleton) and error (Try again) states on every page
- The loop: wizard Submit → `submitListing` copies the photo/plan/3D files out of the wizard's IndexedDB and creates a
  `pending` listing → shows under Pending → Approve → `api/venues.js` merges it into the landing page (new first row
  "New on MarkieSharkie", `See All` = `/explore?section=new`), Explore and `/venues/:id`. Pending, rejected and
  changes-requested listings and suspended venues return "Venue not found" publicly
- `/host/submitted` reads the status live: Pending / Approved (link to the venue) / Rejected (reason) / Changes
  requested (note + "Edit and resubmit", which puts the draft and its files back into the wizard; submitting again
  updates the same listing back to `pending`)
- "Report this listing" on the venue page (signed in) opens `ReportListingDialog` (reason + details ≥ 10 chars) and
  saves to `venue_reports` (POST /api/venues/:id/reports)
- Venues with no reviews show "New" instead of "0.00 (0)" (VenueCard, ListingSummary, map pins); TrustDetails and
  HostRow handle missing rating categories / reply time
- Chart colours `chart-submitted` #b0405c and `chart-approved` #b8862e, checked with the dataviz palette validator
  (lightness, CVD separation, 3:1 on white). New tokens `success-bg`, `danger-bg`, `info`, `info-bg`, `app`
- Seed data: 8 listings (5 pending, 1 changes requested, 1 rejected, 1 approved = Nishat Banquet Hall, Rawalpindi),
  37 users, 6 disputes, 3 reports, 10 flagged images, audit entries for the seeded decisions
- Tested with playwright-cli at 375×812 and 1512×900: full loop (wizard submit → not public while pending → Pending
  tab → Approve blocked until the checklist is ticked → approve → home row, Explore, venue page, halls tab → host
  screen says Approved → audit log), reject (empty reason blocked), request changes → host edit & resubmit → pending,
  keep/remove flagged images, suspend hides from venue page + Explore, report from the venue page reaches the admin,
  Back after a tab change, no horizontal scroll on any admin page. Scripts: `client/.playwright-cli/admin-loop.js`,
  `admin-actions.js` (run after `host-flow2.js`)

### Ask AI chat

- Floating launcher (`AskAiButton`) morphs into the panel (`ChatPanel`) via a shared `layoutId` in one `LayoutGroup`
  (no `AnimatePresence`: it caused a crossfade instead of a morph)
- Timing: open 0.5s, close 0.4s tween, ease `[0.32, 0.72, 0, 1]`. Content fades in after 0.2s delay, fades out 0.15s
  before the close morph. Launcher label fades back in (0.2s, delay 0.25s)
- Glow pulse on the launcher until first opened. Esc / X close. Focus goes back to the launcher if it was in the panel
- `MotionConfig reducedMotion="user"`: no morph for reduced motion, fades only
- Messages show `h:mm AM/PM` timestamps. Consecutive user messages are grouped with 4px gaps
- Input sends to the `sendMessage` stub. No assistant replies yet
- Compact mode: on non-main pages (anything not `/`, `/explore`, `/owner`, `/about`) the launcher is a 64px icon circle at
  `right-4`. It expands left into the full pill on hover or keyboard focus (CSS, 250ms ease-out). Touch keeps the circle.
  `aria-label="Ask AI for help"`. Main pages keep the 200px pill at `lg:right-[89px]`

### Venue detail (`/venues/:id`)

- One generic page for all 48 venues (Figma frames 44:992, 65:692, 71:2, 73:2, 69:63)
- Loading skeleton, not-found and error (with retry) states. Per-venue `<title>` and meta description
- Hero gallery: hero image eager with `fetchPriority="high"`. Photos link to `/venues/:id/photos#photoId`
- 5 tabs (Overview, Halls, Menu, Availability, Reviews) in `?tab=`, switched with `preventScrollReset`
- "Select a date" in the panel scrolls to the calendar (switching to the Availability tab if needed)
- Booking panel (`BookingSidebar`):
  - Sticky at lg+ inside a full-height aside column. Vertically centered below the header when it fits, else pinned
    16px under the header. Releases at the end of the column (above the footer). No max-height, no internal scroll
  - Sized to fit 1280×720 (565px total incl. help card and report link)
  - Fields: Event date, Start time, Hall select, Guest count (number input), Menu select
  - Halls: 1–4 per venue, each with its own name and capacity. Guest range is 25 to the selected hall's capacity,
    default 50. Revalidates on hall change. Hint shows the range, e.g. "25 to 350 guests in Grand Ballroom"
  - Default package is Menu 1. Single live total near the button: guests × package price per head (integer paisa)
  - "Your slot is held for 10 minutes while you confirm", "Marketplace services included" (text-xs, under the button),
    "No payment is required to send an inquiry"
  - "Check availability" only explains that the booking service isn't connected yet
- Halls tab: halls plus a separate bridal suite card (not bookable)
- Location: static Google Maps embed (`maps?q=LAT,LNG&z=15&output=embed`, pointer-events off) with a link overlay that
  opens Google Maps in a new tab. Mock lat/lng/address per area in `mockVenues.js` (`AREA_COORDS`)

### Gallery (`/venues/:id/photos`)

- Figma frame 90:1063. Back button, hall tabs, sections per hall with alternating grids, lazy images
- Opens scrolled to `#photoId` from the hero gallery
- Lightbox (`Lightbox.jsx`, native `<dialog>` + `showModal()`, no library):
  - Prev/next buttons, ←/→ keys, swipe (pointer events), wraps around
  - Thumbnail strip, current highlighted and auto-scrolled into view, click to jump
  - Counter (`3 / 29`), close with X, Esc or backdrop click
  - Preloads neighbours, locks body scroll, focus stays inside, focus returns to the opened photo
  - Shows the current hall's photos

## Decisions (don't change without asking)

- SRS wins over Figma. Slot hold is 10 minutes (REQ-18), not Figma's "48 hours"
- Stack per CLAUDE.md: no Next.js, Supabase, ORM. Raw SQL via `pg` with `$1` params when the server is built
- Colours: Figma maroon palette in `index.css` `@theme` only (primary `#7a1731`). Chat meta text darkened to
  `#737373` for 4.5:1 contrast
- One container (`page-container`) for navbar, sections and footer
- Money: integer paisa in the client, never float math. Display `Rs. 187,750`. PKR only
- Data goes through `src/api/*`. Pages and hooks never import `mockVenues.js` directly
- DB `halls` table (`[Design]`, srs-alignment #17): `hall_id, venue_id, name, capacity, created_at`, nullable
  `bookings.hall_id` with composite FK to the same venue. Slots stay per venue (one active booking per venue slot)
- Migrations (2026-11-21): `server/migrations/001_initial-schema.sql` is a byte-identical copy of `db/schema.sql` and
  is applied. Every schema change from now on = new numbered SQL migration + `schema.sql` + `docs/database.md`.
  Forward-only, no down migrations
- Server auth (asked 2026-11-21):
  - No `/auth/lookup`; one generic 401 `INVALID_CREDENTIALS` for unknown user / deleted user / wrong password, with a
    dummy argon2 verify for unknown users (srs-alignment #23, supersedes #22(d) on the server)
  - `GET /me` for all roles, `PATCH /me` only for customer / venue_owner / decorator (srs-alignment #24)
  - Login by email or PK mobile (REQ-2 over EUC-02 step 3, srs-alignment #25)
  - Refresh tokens rotate on every refresh and keep the session's original 7-day expiry; strict reuse detection
    (a rotated token revokes all of the user's sessions); the client must single-flight refreshes across tabs
    (srs-alignment #26)
  - Login order: find user -> lock check (423) -> verify password -> suspended check (403)
  - argon2id via `argon2` **pinned to 0.44.0**: 0.45.2's Windows prebuilt binary crashes on load (access violation)
  - Registration does not log in (EUC-01 step 7, `next: '/login'`)
  - Role tables updated in the same transaction as `users`; the role for `req.user` is read from the DB on every
    request, never from the token or body
  - Tests use TRUNCATE ... CASCADE between tests (Part A brief); seed script out of scope; no CI, no coverage threshold
  - OpenAPI 3.1 in `server/openapi.yaml`, no Swagger UI; a test fails if a mounted route or an error code is missing
- Photos: WebP only, lazy below the fold, width/height set
- Booking panel: no internal scroll, no price breakdown, one live total. Sticky behaviour is final (the breakdown
  lives in the booking flow's Price step)
- Slots are per hall (asked 2026-11-17, srs-alignment #19); the schema change waits for the server work
- Booking statuses stay the REQ-21 enum; UI labels only (asked 2026-11-17, srs-alignment #20)
- Invitations (asked 2026-11-17, srs-alignment #21): RSVP yes / no + party size (no Maybe); one open link per
  invitation, guests register themselves on reply; the invitation QR is only the link (check-in QR is separate)
- Booking flow hold: a refresh keeps it, leaving the flow releases it, closing the tab lets it expire (10 min)
- Today is bookable; "past" means before today in Pakistan time
- Guests: min 25, default 50, max = selected hall capacity
- Chat: morph via shared `layoutId`, no `AnimatePresence`. Timings in `morph.js`
- Lightbox: native `<dialog>`, no library
- Maps: venue detail uses the Google embed + link only, no Maps JS API key in the client (NFR-4). Explore uses Leaflet +
  OSM tiles (no key)
- Explore state lives in the URL only; filter changes `replace`, search submit and pagination `push`
- Wishlist is localStorage until accounts exist
- Admin approval (asked 2026-11-17): `changes_requested` added to `approval_status` + `venues.changes_note`
  (srs-alignment #18). "Report this listing" is `venue_reports` and disputes stay booking-linked (REQ-48, #41)
- Only `approved` + `is_active` + not suspended venues are public. Approve requires the 3-item checklist; bulk approve
  skips it (confirm dialog says to use it only for listings already checked)
- Admin data comes from `api/admin.js` only; pages never touch localStorage (except per-browser conveniences: the
  sidebar state and when the notifications were last read)
- Host wizard SRS alignment (asked 2026-11-16):
  - Venue type cards (Marquee, Banquet hall, Lawn, Farmhouse, Hotel ballroom, Rooftop) are a UI-only category.
    `venues.venue_type` (REQ-5) is derived from the per-hall Indoor / Outdoor / Semi-outdoor setting (mixed → semi_outdoor)
  - Add-ons are SRS types only: Sound system / DJ (`sound_system`), SMD screen (`smd`). No decor (decorators, REQ-30),
    no lighting
  - Photo category and hall stay in the draft only; no `venue_images` columns yet (proposed, see TODO)
  - Booking rules (days, lunch/dinner times, advance %, Flexible/Moderate/Strict policy) are UI-only. The policy is
    information only: it never blocks REQ-22 cancellations and nothing is refunded through the platform
  - "Accept custom menu requests" + per-package tick = `menu_packages.is_customizable`; the note is UI-only
- Host wizard photos: JPEG/PNG ≤ 5 MB per docs/api-and-security.md (not "any image type")
- 3D walkthrough per hall (asked 2026-11-17): four options. Generate from dimensions (real three.js preview, UI-only),
  Upload .glb/360° JPEG (REQ-11, `walkthrough_assets`), paste a 360°/Matterport link (UI-only, opened in a new tab,
  never embedded), Skip. Default is Generate
- Hall sizes are in feet (mock data converted from metres; same RNG calls so other mock details didn't change)
- User preferences:
  - Casual, concise replies, tables over prose
  - Commit or push only when asked
  - Never create a real `.env` (only `.env.example`)
  - Verify UI with playwright-cli at 375 and 1512 (plus other sizes when asked), then build
  - Run react-reviewer on bigger React changes
- Login (asked 2026-11-18): fully dummy Google / Apple modal for now (srs-alignment #22); pages only talk to
  `useAuth` / `useRequireAuth` so the real auth can replace `api/auth.js`

## Changelog (newest first)

- 2026-12-10: **Seeded reviews vary per venue (bug: every venue showed 5.0 / 6 reviews).** Cause: the seed. The mock
  catalogue gave every venue exactly six reviews, each 4 or 5 stars; the API, SQL and cards were already correct.
  `mockReviews` in `mockVenues.js` now gives each venue 3-40 reviews (Sapphire Hall: none, "No reviews yet") with
  1-5 stars around a per-venue level, 46 reviewers, 30 comment texts by star rating, fixed dates before 1 Nov 2026
  (own seeded RNG, same data for everyone). `db/seeds/seed.js`: deletes the old six seed reviews per venue (and their
  past bookings / slots) so a reseed fixes older DBs, recomputes `avg_rating` from the reviews every run, new
  reviewers get phones `+9230000003NN` (02NN belong to the old ones). New seed test for the spread. Local result:
  averages 3.32-4.90, counts 0-40, 336 reviews. Checked with playwright-cli on the landing page, Explore and two venue
  pages. The hosted DB (Render) still shows 5.0 / 6 until it is reseeded.

- 2026-12-10: **About page team photos.** Shayaan and Muhammad now show the images they sent
  (`assets/team/shayaan.webp`, `assets/team/muhammad.webp`); Sadaf keeps the "Photo coming soon" card. `TEAM`
  entries take `fit: 'contain'` to show an illustration whole on the rose tint instead of cropping it.

- 2026-12-10: **New logo (maroon wordmark).** `assets/brand/logo-full.webp` (cropped from the supplied transparent PNG,
  723×206 for 3× screens, 48 KB) replaces the teal sprite crop in `components/ui/Logo.jsx`. Same 241px width, so the
  site header, footer and the other places that render `<Logo>` (booking / host wizard headers, sign-in gate) keep
  their layout. The login modal's tent mark (`LogoMark`) still uses the old sprite.

- 2026-12-10: **Booking flow add-on cards fit their card.** Step 3 ("Add sound or a screen"): the quantity control's
  wrapper was a fixed 180px, narrower than the Quantity label plus − / + buttons, so the + button spilled past the
  card's right edge. The text column now flexes and wraps, the control keeps its natural width beside it from `sm`,
  and below `sm` it sits on its own full-width row under a divider. Quantity logic and pricing unchanged.

- 2026-12-10: **One Select and one DatePicker.** New `components/ui/Select.jsx` (select-only combobox) and
  `components/ui/DatePicker.jsx` (month grid), sharing `popover.js` (top-layer panel, placement, motion) and
  `fieldParts.jsx`. They replace every native `<select>`, `<input type="date">` and the Location datalist:
  landing / Explore search bar, Explore sort and event-type filter, venue booking panel (Hall, Start time, Menu),
  booking flow menu, host wizard / listing editor city, auth + profile city fields, admin filters (Approvals,
  Venues, Users, Reports, Audit log) and the change-role dialog, owner bookings / calendar venue pickers, offline
  booking, record payment (method + date), request quote, quotation "Valid until", invitation "Reply by". Same
  value / onChange contract (onChange gets `{ target: { value, name } }`), so no handler changed. The venue page
  Event date keeps its availability calendar (now with the same open animation). Location is now a pick list of
  our cities ("Any city" first) instead of free text with suggestions. Docs: ui-and-dashboards.md conventions.

- 2026-12-10: **Search placeholder.** The Location field of the search bar (`SearchBar.jsx`) now says
  "Select city" instead of "Where are you celebrating?". Text only; search behaviour unchanged.

- 2026-12-09: **Ponytail skills installed.** Copied the six skill folders (`ponytail`, `ponytail-audit`,
  `ponytail-debt`, `ponytail-gain`, `ponytail-help`, `ponytail-review`) from github.com/DietrichGebert/ponytail
  `skills/` into `.claude/skills/`. CLAUDE.md now says to use the ponytail skill when writing or changing code.
  The CLAUDE.md precedence rule still applies: where a skill conflicts with CLAUDE.md or `docs/`, those win.

- 2026-12-09: **Email through the Gmail API (HTTPS).** Render's free plan blocks outbound SMTP; next to the Brevo
  option added by the team, the mailer can now send through the Gmail API as the Gmail account in `MAIL_FROM`
  (`src/integrations/gmailApi.js`: refresh token -> cached access token, message built by nodemailer,
  `users/me/messages/send`, scope gmail.send only). Order: Gmail API (all three `GMAIL_CLIENT_ID` /
  `GMAIL_CLIENT_SECRET` / `GMAIL_REFRESH_TOKEN`) -> Brevo -> SMTP. `npm run gmail:token` (one-time OAuth with a
  loopback redirect, saves the refresh token to `.env` without printing it), `mail:check` shows which way it sends;
  `render.yaml`, `.env.example`, `docs/deployment.md` ("Email on Render", step by step). Tests: `gmail-api.test.js` (7).

- 2026-12-09: **Email over HTTPS (Brevo) for Render; venue page tweaks** (same branch). Render's free plan blocks
  outbound SMTP (ports 25 / 465 / 587, since 2025-09), so the deployed API's Gmail SMTP timed out and no email arrived
  (the reset endpoint still answered "sent": sending is in the background). `integrations/mailer.js` now sends through
  Brevo's transactional API (port 443, 15 s timeout) when `BREVO_API_KEY` is set, else SMTP as before; `npm run
  mail:check` checks the key and that MAIL_FROM is a verified Brevo sender. `BREVO_API_KEY` added to `.env.example`,
  `render.yaml` (sync: false) and `docs/deployment.md`; env test for the provider choice. Venue page: "Back to
  results" is now a bold burgundy back arrow (aria-label kept); Save no longer shows a status line, the button
  highlights. The navbar Explore link is plain `/explore` again (always page 1); only the back arrow restores the
  last search and page.

- 2026-12-09: **Saved venues sync to the account** (same branch). Migration 022 `saved_venues` (`[Design]`,
  srs-alignment #51; schema.sql + database.md updated). New server module `modules/savedVenues/`:
  `GET /api/me/saved-venues` (venue cards + savedAt, newest first, public venues only), `PUT` / `DELETE
  /api/me/saved-venues/:venueId` (idempotent, 404 for a venue that isn't public), `POST /api/me/saved-venues/merge`
  (≤200 ids). Customer, venue owner, decorator; admins 403. OpenAPI updated; 8 tests in `tests/saved-venues.test.js`.
  Client: `api/savedVenues.js`; `features/wishlist/wishlist.js` now uses the account when signed in (login merges the
  browser list into it and clears it locally; optimistic writes queued in click order, re-read on failure; other
  tabs told over a BroadcastChannel) and localStorage when signed out or if the account can't be reached (e.g. an API
  without the route yet). `/saved` loads the account list in one request. **The deployed API needs a redeploy** (Render
  runs the migration on start) before accounts sync; until then the client quietly keeps the browser list.

- 2026-12-09: **Saved venues, password change in Profile, Explore position, UI fixes** (branch
  `feat/profile-saved-venues-ux`). `/saved` page (`pages/SavedVenues.jsx`) lists the wishlist with VenueCards (each from
  `GET /api/venues/:id`; venues no longer listed can be removed), linked as "Saved venues" (with a count) in the account
  menu under Notifications. The venue page's Save button was local state only; it now uses the wishlist store (heart
  fills, "Saved"). Profile "Password" section: send a code to the account email, enter code + new password; uses the
  existing forgot/reset endpoints, then `changePassword()` in `api/auth.js` logs straight back in with the new password
  (other devices stay logged out). No server change. Hamburger menu hidden at `xl` and up, where the nav links show (it
  stays below `xl`, where it is the only nav). Reviews rating breakdown: half the review grid wide, full-width tracks
  with star label and count. Explore remembers its last URL per tab (`features/explore/lastSearch.js`): the navbar
  Explore link (from other pages) and a new "Back to results" link on the venue page return to the same search and
  page. Client lint (oxlint) and build pass; not checked in a browser.

- 2026-12-09: **Render deployment (free plan).** `render.yaml` Blueprint (free web service + free Postgres 16 in
  Singapore; build `npm ci --omit=dev`, start `npm run migrate && npm start`, health `/api/health`; secrets
  `sync: false`), `docs/deployment.md` (one-time setup, seeding the hosted DB from a laptop, teammates run only the
  client). Builds on the in-progress deploy work (Cloudinary storage, several `CLIENT_ORIGIN`s, `COOKIE_SAMESITE=none`
  with Partitioned cookies + Origin check, seed photos served from client assets, `client/.env.example`). Fixed:
  `cloudinary` was in package-lock.json but missing from package.json (`npm ci` would fail on Render). Added
  `src/db/ssl.js` (`DATABASE_SSL`; automatic TLS for Render's external `*.render.com` URL) used by the pool, migrate and
  db:check; `.env.example` lists `CLOUDINARY_URL`, `COOKIE_SAMESITE`, `DATABASE_SSL`.

- 2026-12-09: **One owner account for every venue.** All 29 venues in the dev database moved to
  demo.owner@markiesharkie.pk (22 moved: 18 from the no-login catalogue account, 4 test listings), its password set
  from a new `SEED_DEMO_PASSWORD` in `.env` (demo customer / decorator use it too). The seed now gives every venue to
  the demo owner when `SEED_DEMO_PASSWORD` is set (else the catalogue account), so teammates' fresh databases match.

- 2026-12-09: **Email accounts.** Every automatic email (password reset codes, bookings, invitations, venue and
  dispute emails) is sent from the admin account (`SMTP_*` / `MAIL_FROM` = markiesharkie.admin@gmail.com); the
  support inbox (`SUPPORT_EMAIL`, default markiesharkie.support@gmail.com) is only shown to users for help and set as
  Reply-To on every email; it never sends. `npm run mail:check` logs in to the sending account without sending.

- 2026-12-08: **Front-end sweep (team report: search button, filters clearing).** Root cause of the report: the
  teammate's database had no venues (seed hadn't landed), so every search showed 0. Fixed / added on the way:
  search bar: "Any event" instead of the misleading "Wedding, Reception" placeholder, city suggestions, date can't
  be in the past, guests validated with a message, Search with unchanged values reloads and focuses the results
  (Explore already kept sidebar filters; verified). 8 footer pages that were dead links now exist
  (`pages/InfoPage.jsx`: help, contact, trust, privacy, terms, guide, partners, hosts) and a 404 / error page
  (`pages/NotFound.jsx`, also the router's errorElement). Header: the no-op Language button removed; the menu closes
  on Escape, outside click and navigation. Admin: Sign out works (was disabled "no accounts yet"), "demo account"
  label removed, tables scroll inside their card (All venues overflowed 26 px at 1366). Auth (approved by Shayaan):
  a localStorage session hint so signed-out visitors don't call `/auth/refresh` on every load, and the refresh
  limit raised 60 → 300 / 15 min per IP (demo rooms share an IP). Checks: crawl of 107 internal links and all pages
  for 4 roles × 2 widths (no dead links, overflow, page errors), 51 click checks, 8 auth-hint checks.

- 2026-12-05: **EUC-32 View Weather Advisory (REQ-46).** srs-alignment #50; migration **021** (advisory details /
  updated / cleared, `weather_checks`). Server: `integrations/weather.js` (OpenWeatherMap free 5-day forecast, key
  from `OPENWEATHER_API_KEY`, never logged; fake forecaster without a key: `WEATHER_FAKE_FORECAST` clear / rain /
  storm; new env `WEATHER_FAKE_FORECAST`, `WEATHER_TIMEOUT_MS`, both empty in `.env.example`), `modules/weather/`
  (`assess.js` pure rules, `runWeatherChecks` one call per venue, per-booking advisory lock, notify on new / returning
  advisory and on clearing, retry backoff; `checkBookingNow`; `GET /bookings/:id/weather`; job every 30 min in
  `server.js`; `npm run weather:check`), bookings carry `outdoor`, `weather`, `venuePhone` (customer, confirmed).
  Client: `features/weather/WeatherAdvisory.jsx` on My bookings (banner + "Call the venue", or "forecast looks
  fine") and the owner's confirmed cards; notification icons for weather, payment and quotation. Tests:
  `weather.test.js` (9). Browser check 13/13 (1512 / 375, storm then clear, test forecast for that booking only).

- 2026-12-05: **EUC-28 QR check-in (REQ-40, REQ-41, SYS-03) + copyable invite links.** srs-alignment #49; migration
  **020** (sealed guest link / attendant code columns, unique access-code hash, `check_ins.booking_id`). Server:
  `lib/sealed.js` (AES-256-GCM + HMAC with HKDF keys), `modules/checkin/` (`codes.js` tickets / access codes in
  Crockford base32; host QR switch, attendants add / reset / remove, overview with attendance + recent scans;
  attendant session JWT with its own audience, status, scan: valid / duplicate / invalid with reasons, QR row
  locked, every attempt recorded, `checkin:updated` to the host after a valid scan; rate limits `checkinHostWrite`,
  `checkinSession`, `checkinScan`), invitations: links copyable any time, QR tickets on the guest page, arrival times
  and a "checked in" filter on the guest list. Client: `/checkin` attendant page (`features/checkin/QrScanner.jsx`:
  BarcodeDetector or jsQR, **new dependency `jsqr` 1.4**), `features/invitations/CheckInPanel.jsx` (switch, live
  counts, attendants with copy link / code / WhatsApp), `GuestTicket.jsx` (QR + code, save as image), copy link on
  every guest row, `checkin:updated` socket event (and the notification store now ignores other user events).
  Tests: `checkin.test.js` (9, incl. concurrent scans). Browser check 15/15 three runs in a row (host 1512, guest and
  attendant 375 with a fake camera playing the guest's real QR).

- 2026-12-05: **EUC-18 Negotiate Quotation (REQ-24).** srs-alignment #48; migration **019** (`quotation_requests`,
  `quotations.request_id`, one-live-round / unique-round / one-open-per-slot guards). Server: `modules/quotations/`
  (request, offer = quote or counter, accept, reject, withdraw, book at the agreed price via the shared
  `insertRequestedBooking()` extracted from `createBookingTx`; whose turn 403 `NOT_YOUR_TURN`; 409
  `ALREADY_REQUESTED`, `QUOTATION_CLOSED`, `QUOTATION_EXPIRED`, `TOO_MANY_ROUNDS`, `NOT_ACCEPTED`, `SLOT_TAKEN`;
  expiry before reads and in the 30 s job; rate limit `quotationWrite`), `notifications/quotationNotices.js`
  (UC-18), the admin dispute view carries `quotations`. Client: `api/quotations.js`, `features/quotations/`
  (`RequestQuoteDialog` from the venue page's "Request a quotation", `QuotationThread` with send / counter /
  accept / reject / withdraw / book, `QuotationCard`), pages `/quotations`, `/quotations/:id`, `/owner/quotations`,
  `/owner/quotations/:id` (live on quotation notifications), account-menu links, `useRefreshOnNotice`. Tests:
  `quotations.test.js` (15, incl. concurrent answers). Browser check 12/12 (customer and owner at 1512 updating each
  other live, 375 thread and list).

- 2026-12-05: **EUC-19 Track Payments (REQ-25, REQ-26).** srs-alignment #47; migration **018** (`payments`:
  `recorded_by`, `created_at`, void fields, method list / reference / void checks; no ERD column changed). Records
  only, no gateway. Server: `modules/payments/` (`POST /owner/bookings/:id/payments`, `POST
  /owner/bookings/:id/payments/:paymentId/void`, `GET /bookings/:id/payments`; booking row `FOR UPDATE`; > balance is
  422 `AMOUNT_EXCEEDS_BALANCE`; 409 `NOT_PAYABLE` / `NO_AGREED_AMOUNT` / `ALREADY_VOID`; reference unless cash;
  `advance_amount` kept = non-void advances; rate limit `paymentWrite`), `notifications/paymentNotices.js`
  (`payment.recorded` / `payment.voided` to the customer, none for offline), bookings carry `amountPaid` /
  `balanceDue`, the admin dispute view carries `payments`. Client: `api/payments.js`, `features/payments/`
  (`PaymentsPanel` with totals, progress and history; `RecordPaymentDialog` with advance / full-balance shortcuts),
  on the owner inbox (record, void with a reason) and My bookings (read-only, re-reads live on a payment
  notification). Tests: `payments.test.js` (11, incl. 3 concurrent payments → one saved). Browser check 14/14 (owner
  1512, customer 375 updating live).

- 2026-12-05: **EUC-31 Receive Notifications (REQ-45).** srs-alignment #46; migration **017** (`notifications.kind`,
  `link`, `read_at`, checks, list index). Server: `modules/notifications/` (`notify()` in the change's transaction +
  `notification:new` after COMMIT to `user:<id>`; `GET /notifications`, `/unread-count`, `POST /:id/read`, `/read-all`
  with `notifications:count` to the user's other tabs; rate limit `notificationWrite`), `bookingNotices.js` (request,
  confirm, decline, cancel; expired / completed in the settle SQL), `venueNotices.js` (all admin venue / revision
  decisions and the AI auto-rejection), `emitToUser` in realtime. Client: `api/notifications.js`,
  `features/notifications/` (store, `NotificationBell`, `NotificationItem`), `/notifications` page, bell in the header
  (account-menu item + avatar dot below 400 px). Tests: `notifications.test.js` (10, incl. live sockets). Browser
  check 11/11 (1512 / 375): the owner's badge rose live while a customer booked; header measured 320–640 px.
  Fixed on the way: an admin's reason without a full stop ran into the next sentence.

- 2026-12-04: **EUC-29 Submit Review (REQ-42).** srs-alignment #45; no migration (the ERD `reviews` table and
  `recomputeRating` already existed). Server: `POST /api/bookings/:id/review` (reviews module, rate limit
  `reviewWrite`), settle + lock the booking, own + Completed + once (`NOT_COMPLETED`, `ALREADY_REVIEWED`), save and
  recompute `venues.avg_rating` in one transaction; bookings now carry `review` (hidden ones only to their author).
  Client: `features/reviews/WriteReviewDialog.jsx` (radio-button stars, optional comment), "Write a review" on
  completed bookings and "Your review" on the card in My bookings; `submitReview` in `api/reviews.js`. Tests:
  `review-submit.test.js` (9, incl. a 3-way double-submit race and admin hide). Browser check at 1512 / 375 px (13/13);
  it caught a stale hover showing 1 star after a keyboard change, fixed.

- 2026-12-04: **EUC-13 Manage Availability Calendar + Socket.io live updates, EUC-17 Log Offline Booking (REQ-16,
  REQ-17, REQ-18, REQ-20, REQ-23).** srs-alignment #44; no migration. Server: `socket.io` 4.8; `realtime/index.js`
  (rooms, `venue:watch` access check, `slot:updated` / `calendar:changed`, holds released 45 s after a customer's last
  socket goes); `afterCommit` in `db/withTransaction.js`; every slot change in the booking engine now returns its row
  and emits after COMMIT; `bookings/ownerCalendar.js` with `GET /owner/venues/:id/calendar`,
  `POST /owner/slots/:slotId/block|unblock`, `POST /owner/bookings/offline`, `POST /owner/bookings/:id/cancel`
  (offline only); disputes refuse offline bookings; holding a blocked slot says so. Client: `socket.io-client`;
  `lib/socket.js`, `useVenueLive`; the venue calendar re-reads on events (polls only while disconnected); new
  `/owner/calendar` page (month grid, day panel: block / unblock / log offline booking / cancel it, Live badge) and
  `OfflineBookingDialog` (EUC-17 6.1 alternatives); Offline badge + cancel in the owner inbox; Calendar in the user
  menu. Tests: `owner-calendar.test.js` (13), `realtime.test.js` (8, real sockets), `after-commit.test.js` (4).
  Browser check at 1512 and 375 px: a visitor's page updated 0.4 s after the owner blocked a slot.

- 2026-12-04: **Fix: pg "client is already executing a query" deprecation (throws in pg 9).** `Promise.all` of
  several queries on one transaction client (owner edits via `loadVenueBundle`, `loadBooking`, `alternatives`,
  dispute `details`). New `src/db/queryAll.js`: parallel on the pool, one at a time on a client; used by those four.
  `tests/query-all.test.js`; full suite passes with `NODE_OPTIONS=--throw-deprecation`.
- 2026-12-04: **Fix: admin deadlock when two admins act on each other at once (REQ-47).** `usersService.guard()`
  locked the target before the active admins, so mutual suspend / demote / delete could deadlock (40P01 -> 500
  instead of 409 LAST_ADMIN); seen as a flaky `admin-users` test under full-suite load. Now every action that can
  remove an admin locks all active admins first (ordered by id), then the target. New regression test repeats six
  mutual-action pairs; verified it fails on the old code.
- 2026-12-04: **Booking emails for every booking event, to both sides (REQ-19, REQ-21, REQ-22).** Migration **016**
  (`booking_emails`, at most one per booking, event and recipient); srs-alignment #43. Customer: receipt, confirmed,
  declined, cancelled (with the recorded refund), expired, completed. Owner: new request, cancelled, expired,
  completed. Queued in the status change's transaction (the nightly settle in the same statement), sent after the
  commit, retried by the 30 s booking job (backoff, max 5), never sent twice; deleted accounts skipped; only error
  codes stored. New `bookings/bookingEmails.js`, `bookings/format.js`; mailer `bookingEmail` / `sendBookingEmail`
  replace `sendBookingRequestEmail` (test outbox kind `booking_requested` + `audience`). 10 new tests in
  `bookings.test.js`. No API or client changes. REQ-45 in-app notifications still not built.

- 2026-11-23: **AI-image threshold gate and automatic owner emails (EUC-05, EUC-08, EUC-34, SYS-02).** Migration
  **015** (platform_settings threshold, AI check columns on media_uploads / venue_images with backfill and an insert
  trigger, venue_emails); srs-alignment #42 (deviation, supersedes #28). Server: `modules/settings/`
  (`GET/PUT /api/admin/settings/ai-threshold`, audited old → new), `venues/imageVerification.js` rewritten (score vs
  threshold, quarantine, detection errors never reject, venue rule, approval blockers, retries),
  `venues/venueEmails.js` (queue in the decision's transaction, deliver after commit under a row lock, retry job,
  Resend), `venues/jobs.js` (60 s), `venues/quarantineFiles.js` + `lib/quarantineUrl.js` (signed links for
  quarantined photos), `POST /api/owner/uploads/:id/check`, photos scored during the upload, resubmission rescores
  old photos, approval 409 `IMAGES_NOT_READY`, image overrides need a reason and can reopen a venue,
  `POST /api/admin/venues/:id/emails/:emailId/resend`. Mailer: onboarded and AI-rejected templates. **Bug fixed (with
  approval): tests called the real Sightengine API when keys were in `.env`; tests now always use the fake detector.**
  `IMAGE_DETECTION_FLAG/GENUINE_THRESHOLD` replaced by `AI_IMAGE_REJECT_THRESHOLD` (fallback only). The fake detector
  scores files containing `MARKIE-AI-TEST` at 95 % for local demos. Tests: `tests/ai-image-gate.test.js` (11) and
  three rewritten in admin-venues / owner-venues. Client: Settings threshold card (slider + number, confirm, toast),
  review page "Photo check and emails" card (blockers, email status, Resend) and per-photo decision, score and
  keep / remove with a reason, "AI-checked images" queue (review / accepted / removed), the AI test panel on the
  threshold, wizard photos uploaded and checked as they're added (result + score per photo, Retry, warning),
  review-step summary, My listings photo results per photo, AI-rejection note and resubmit for pending listings with
  rejected photos, `apiFetch` unchanged.

- 2026-11-23: **Disputes and listing reports on the server (EUC-35, REQ-48), Part D.** Migrations **013** (dispute
  status `rejected`, alone) and **014** (dispute category, raised_by_role, outcome, recorded compensation, updated_at,
  one open dispute per booking per party, `dispute_files`, `dispute_notes`, `venue_reports`); srs-alignment #41. Server
  `modules/disputes/`: `POST /api/disputes/uploads` (JPEG / PNG ≤ 5 MB from the bytes, 20 a day, stored under
  `disputes/`, which `/uploads` now refuses), `POST /api/bookings/:id/disputes` (customer or venue owner of a confirmed,
  completed or cancelled booking), `GET /api/disputes[/:id]`, `POST /api/disputes/:id/notes`,
  `GET /api/disputes/:id/files/:fileId` (parties and admins only, private no-store), `POST /api/venues/:id/reports`;
  admin `GET /api/admin/disputes[/:id]` (with the booking, its status history and both parties),
  `POST .../take|resolve|reject|notes`, `GET /api/admin/venue-reports`, `POST .../take|resolve`. Non-parties get 404.
  Every admin step is audited; resolve / reject email both parties after the commit (a failed email is logged only).
  `/admin/stats` counts open disputes and reports; the audit log labels them with the venue. Tests:
  `tests/disputes.test.js` (10). Client: "Report a problem" on My bookings and the owner inbox
  (`ReportProblemDialog`, photos upload as picked), `/disputes` and `/disputes/:id` (both sides, messages, decision),
  "Reported problems" in the user menu, admin Disputes & reports rewritten on the API, "Report this listing" saved on
  the server (sign-in first), `apiFetch(..., { as: 'blob' })`. The admin mock store is gone: `api/mockStore.js` deleted,
  seeds removed, overview / notifications / badges / audit from the server, Settings "Demo data" card removed.

- 2026-11-23: **Admin user management on the server (EUC-33, REQ-47), Part C.** Migration **012**
  (`users.suspension_reason`, `suspended_at`; the mobile-format CHECK skips deleted rows so anonymised accounts free
  their number); srs-alignment #40. Server `admin/usersRepository.js` + `usersService.js`: `GET /api/admin/users`
  (search name / email / mobile with literal wildcards, role, status active / suspended / deleted / all, pages,
  counts), `GET /api/admin/users/:id` (role details, activity: active and total bookings, venues, live venues, active
  bookings on their venues; admin history), `POST .../suspend|reactivate|role`, `DELETE /api/admin/users/:id`. Every
  action needs a reason, locks the user and is audited. Suspend revokes every refresh token (login refused with
  ACCOUNT_SUSPENDED; the auth middleware already re-reads status and role per request); a suspended or deleted
  owner's venues drop out of search, landing stats, the venue page, availability and reviews; bookings are kept.
  Role change only between customer / venue owner / decorator (refused HAS_VENUES / HAS_ACTIVE_BOOKINGS), signs the
  user out. Delete = anonymise (name, email, mobile, password, role details, search history). Nobody acts on
  themselves (SELF_ACTION); the last active admin can't be removed (LAST_ADMIN, all active admins locked, so two
  admins removing each other at once can't both win). Audit log rows for users show the user's name.
  Tests: `tests/admin-users.test.js` (11). Client: `api/admin.js` users on the API (seeded demo users removed, store
  version 3), Users page rewritten (Admins tab, reason on every action, Change role dialog, server messages for
  refusals, your own row has no actions), global search finds real users, `ConfirmDialog` shows a 409 / 400 message
  from the server, Settings "Reset demo data" copy now says it only resets disputes and reports.

- 2026-11-23: **Invitations, guests and replies on the server (EUC-25, 26, 27), Part B.** Migration **011**
  (invitation card fields + dress code + notes, one per booking; guests with email and / or mobile, hashed link
  token with expiry and revoke; RSVP party size and note); srs-alignment #39. Server `modules/invitations/`:
  `GET/PUT /api/bookings/:id/invitation`, `GET /api/invitations`, guest list / add / remove, send (email after the
  commit, failed = "not delivered" with retry, links shown once), resend, new link, revoke, and the public
  `GET /api/i/:token`, `PUT /api/i/:token/rsvp` (rate limited, generic 404, only the guest's own data). "Send to
  everyone not sent yet" never replaces a link already shared with a mobile-only guest. `mailer.js`: invitation
  email and (team request) a **booking receipt email** to the customer after `POST /bookings` commits.
  Tests: `tests/invitations.test.js` (10), 2 more in `tests/bookings.test.js`, shared `tests/helpers/bookings.js`.
  Client: `api/invitations.js` rewritten on the API; the builder saves to the server and gains dress code and notes
  (the card-in-the-URL link, the open-link QR and `link.js` / `QrShare.jsx` / `useQrCode.js` are deleted); new host
  event page `/bookings/:id/guests` (totals vs hall capacity, add, send, copy / new link, resend, revoke, remove,
  filters, search); the guest page moved to `/i/:token` (event, dress code, notes, reply with party size and note);
  "My bookings" shows server RSVP totals. The invitation draft (unsent form) still autosaves locally on purpose.

- 2026-11-22: **Booking engine on the server (EUC-14, 15, 16, 24, SYS-01), Part A of "make 9 mock use cases
  real".** Migrations **009** (price + policy snapshot, `closed_as`, refund columns, `booking_events`) and **010**
  (event name, host name, host phone); srs-alignment #38. Server `modules/bookings/` (routes, controller, service,
  repository, schemas, pricing in paisa, jobs): `POST/DELETE /api/slots/:slotId/hold`, `POST/GET /api/bookings`,
  `GET /api/bookings/:id`, `POST /api/bookings/:id/cancel`, `GET /api/owner/bookings`,
  `POST /api/owner/bookings/:id/confirm|reject`; availability reads expired holds as free and marks the caller's own
  hold (`heldByMe`), halls in display order; a 30 s job in `server.js` releases holds and settles past bookings
  (also done lazily). Tests: `tests/bookings.test.js` (15: race for a slot, DB last line of defence, hold expiry +
  job, own-hold swap, price snapshot after menu / add-on edits, validation, confirm / reject / cancel with refund
  from the snapshot, illegal transitions, expiry, ownership). Client: `api/bookings.js` rewritten on the API (the
  localStorage store, the per-tab hold tokens and the dev-only owner buttons are gone), `features/booking/hold.js`
  keeps only a reference to the server hold, the calendar polls every 20 s and shows days without slots as "not open
  for booking yet", "My bookings" shows declined / expired reasons and the recorded refund, new owner inbox
  `/owner/bookings` (tabs, venue filter, confirm and decline with a reason). Owners going to /bookings land in their
  inbox. The booking draft (unsent form) still autosaves to localStorage on purpose.

- 2026-11-22: **Google reviews as a Maps link-out (EUC-30, REQ-43), Part E.** No Google API, key, billing or stored
  Google data (srs-alignment #37, a deviation from REQ-43). Migration **008** (`''` -> NULL and
  `venues_google_maps_url_check`; the column existed since 004; `google_place_id` / `google_reviews` untouched and
  unused). Server: stricter `googleMapsUrlSchema` (https, exact Google host list, no credentials, ≤ 500, `''` -> null)
  for create, resubmit and live edit; `googleMapsUrl` (null when unset) in the venue detail, search / landing cards
  and the owner listing; new `GET /api/venues/:id/reviews` (platform reviews + rating, pages, hidden ones excluded).
  Seed: every 4th live venue (5 of 20) gets a `https://www.google.com/maps/search/?api=1&query=<name city>` link,
  only when empty (idempotent). Tests: `tests/google-maps-link.test.js` (22) and a seed test. Client:
  `lib/googleMaps.js` (same rules), wizard / editor field with the help text "On Google Maps, open your venue, tap
  Share, then Copy link." and server field errors shown inline (the wizard now keeps the server's field errors until
  the next edit), `GoogleReviewsLink.jsx` (an `<a target="_blank" rel="noopener noreferrer">` plus "Opens Google
  Maps in a new tab."; nothing when there is no link), and the reviews tab loads more pages from the new endpoint
  (the "once it's connected" placeholder is gone). `.env.example` unchanged.

- 2026-11-22: **Review moderation (EUC-34, REQ-44), Part D.** Migration **007** (`review_reports`,
  `reviews.removal_reason`), srs-alignment #36. Server module `modules/reviews/` (routes, controller, service,
  repository, schemas): `POST /api/venues/:id/reviews/:reviewId/report` (logged in, not admin, not your own review,
  once per user, 30 an hour per IP) and admin `GET /api/admin/reviews` (reported / hidden / all, search, pages,
  counts), `POST /api/admin/reviews/:id/hide|restore|dismiss`, `DELETE /api/admin/reviews/:id` (reason required,
  audited, open reports closed, `venues.avg_rating` recomputed from visible reviews). `/admin/stats` has
  `reportedReviews`; the audit filter has "Reviews". `app.js` route list now reports a router's `/` at its prefix.
  Tests: `tests/review-moderation.test.js` (8). Client: "Report" on every review card (asks a signed-out visitor to
  log in first; hidden for admins) with a reason dialog (`ReportReviewDialog.jsx`, `api/reviews.js`); admin
  "Reviews" page (`pages/admin/Reviews.jsx`) with tabs, search, pages, Hide / Keep / Restore / Delete with a required
  reason in a confirm dialog, and toasts. Checked with playwright-cli at 375 and 1512 px on the seeded reviews (the
  hidden review left the venue page and came back on restore).

- 2026-11-22: **Owners edit live venues, menus and add-ons; deactivate (EUC-04, EUC-07, REQ-5, REQ-6), Part C.**
  Migration **006** (`venue_revisions`, `owner_activity_log`, `archived_at` on `menu_packages` / `add_ons`,
  `bookings.menu_price_per_head`). Policy in srs-alignment #35: REQ-5 fields wait in a pending revision while the live
  version stays public; headline, directions, house rules, Maps link, photos, menus and add-ons go live at once;
  packages / add-ons a booking uses are archived and replaced, never changed. Server: `owner/editService.js`,
  `editRepository.js`, `revisionModel.js` (one comparable shape for body and live rows, old-vs-new diff, overlay of a
  pending edit for the editor), `money.js`; owner routes `PUT /owner/venues/:id/edit`, `GET/DELETE .../revision`,
  `POST .../deactivate|reactivate`, menu and add-on CRUD; admin `GET /admin/revisions[/:id]`,
  `POST /admin/revisions/:id/approve|reject` (audited, halls updated in place, new halls get slots, new slot times
  rebuild free future slots); `/admin/stats` has `pendingEdits`; archived rows hidden everywhere. Tests:
  `tests/owner-edits.test.js` (16). Client: `/owner/listings` (My listings: status badges, edit, withdraw waiting
  edits, deactivate / reactivate with a confirm dialog, edit and resubmit), `/owner/listings/:id/edit/:section`
  (the wizard's steps grouped in 7 sections, each marked "goes live at once" / "needs approval", one Save, footer
  says what went live and what was sent for approval), admin "Live venue edits" list and old-vs-new review with
  approve / reject, "My listings" in the owner's avatar menu. `StepHeading` renders h2 inside the editor
  (`HeadingLevelContext`); `RequireRole`'s 403 text now names the right account type.
  **Environment:** iCloud evicted the client `node_modules` that `npm install` created in the synced folder; it was
  reinstalled outside iCloud (scratchpad) and copied into `client/node_modules.nosync/node_modules`. The broken copies
  are in `client/node_modules.broken2.nosync/` and `client/node_modules.old.nosync/` (safe to delete).

- 2026-11-22: **3D and 360° walkthrough viewers (EUC-06, REQ-11), Part B.** Uploaded walkthroughs now open in the
  browser. `features/venues/walkthrough/Walkthrough.jsx` (small, no three.js) checks WebGL and HEADs the file (refuses
  > 50 MB .glb / > 20 MB JPEG or a wrong type before downloading), then lazy-loads `WalkthroughViewer.jsx`: a .glb
  viewer (drei `useGLTF` without Draco/Meshopt so nothing comes from a CDN, `Bounds` fits any model, `OrbitControls`,
  `useProgress` percentage) and a 360° viewer (equirectangular JPEG on the inside of a sphere, starts at the middle of
  the photo, drag / touch to look, zoom = field of view). Buttons turn, zoom and reset for people who can't drag;
  `frameloop="demand"`, no auto-rotate and no damping, so nothing moves on its own (reduced motion); closing disposes
  geometries, materials, textures and the loader caches. Friendly messages for no WebGL, too large, missing and
  damaged files. Venue page hall cards: "View in 3D" (.glb) or "360 view" (panorama); halls without an upload keep the
  dimension-based `HallModel3D`. Admin review: "no viewer yet" replaced by a "Preview the 3D model / 360° view" toggle.
  **Server fix:** the public venue detail didn't include the uploaded file per hall; `halls[].walkthrough.file`
  (`{ url, assetType }`, null without an upload) added in `venues/mappers.js`, and `/uploads` serves `.glb` as
  `model/gltf-binary`. Tests: `tests/walkthrough-viewer.test.js` (5). New client dependency `@react-three/drei`
  (teammates run `npm install` in `client/`). Demo venue "Walkthrough Demo Banquet" (Faisalabad) in the dev DB.

- 2026-11-22: **Profile page (EUC-03, REQ-4), Part A of the "finish partly-done use cases" brief.** New `/me`
  (`pages/Profile.jsx`, `api/profile.js`, `features/profile/rules.js`), linked as "Profile" in the avatar menu.
  Customers, venue owners and decorators edit name, mobile (+92), city and their role fields (owner: business name +
  contact number; decorator: business name, service city, bio with a counter; customer: preferred city, event types,
  usual guests, budget). Only changed fields are sent; inline errors use the same limits as the server; server field
  errors (and `PHONE_TAKEN`) show under the field; success toast. Admins get a read-only card (srs-alignment #24).
  Customers also see "Past searches" (with "Search again") and "My bookings" from the server, paginated, with empty
  states. `api/auth.js` gained `updateSessionUser` so the header shows a new name at once. No server change; no
  change-password section because the server has no endpoint for it (noted in TODO). Checked with playwright-cli at
  375 and 1512 px for all four roles.

- 2026-11-22: **Favicon.** Vite's default lightning-bolt `favicon.svg` replaced by the MarkieSharkie snow-globe tent
  (cropped from `src/assets/brand/logo.png`): `public/favicon-32.png`, `favicon-48.png`, `apple-touch-icon.png`
  (180, white background) and `icon-192.png` / `icon-512.png` ready for the PWA manifest.

- 2026-11-22: **Admin entry points.** Footer link "Admin login" (-> `/admin`, which asks an admin to log in and then
  shows the dashboard). An admin who logs in from the header (nothing to resume) is taken to `/admin`; a resumed
  action still wins, and other roles stay on their page. The account menu keeps "Admin dashboard" for admins.

- 2026-11-22: **"Test the AI image check" panel (REQ-9 demo).** Admin > Flagged images has a card that shows which
  detector runs (live Sightengine or the fake one) and runs one photo through it with the real rules: score,
  verdict, high-confidence flag, response time. `GET /api/admin/image-detection`, `POST /api/admin/image-detection/test`
  (stores nothing but an audit row `image.detection_test`; 502 `DETECTOR_UNAVAILABLE` when the provider is down;
  30 tests an hour). Verified live: Sightengine answered in 2.3 s and scored the mock's `gallery-hall-1` photo 99%
  AI-generated, so the seeded gallery photos are most likely AI-made. The E2E test venue's canvas photos were swapped
  for real venue photos (data only).

- 2026-11-22: **Venues API, owner listings, admin approval and AI image check (Phase 2, Part 3).** Server:
  `modules/venues` (public landing / search / page / availability / stats), `modules/owner` (drafts, multipart
  uploads checked by content, submit / resubmit in one transaction, my venues, retry image checks), `modules/admin`
  (queue, review, approve / reject / request changes / suspend / unsuspend, bulk approve, flagged photos, stats,
  audit log), `integrations/storage.js`, `integrations/imageDetection.js` (Sightengine, fake without keys),
  `/uploads` static files, rate limits, 26 routes in `openapi.yaml`; new dependency `multer`. Client: `api/venues.js`,
  `api/host.js`, `api/admin.js`, `api/listings.js` call the API (same function names / shapes); the wizard uploads its
  IndexedDB files then submits; `/host/submitted` shows the live status. srs-alignment #28, #32, #33. Tests: 4 new
  files (`venues-public`, `owner-venues`, `admin-venues`, `per-hall-slots`), 19 files / 257 tests. E2E with
  playwright at 1512 and 375: owner submit -> hidden while pending -> admin approves -> on home, Explore and the
  venue page; pending and rejected venues stay hidden.

- 2026-11-22: **Seed + venue schema (branch `feat/server-venues`, Part 2).** Migrations 002 (per-hall slots, #19),
  003 (`suspended`, #29), 004 (wizard fields, #30), 005 (drafts + uploads, #31), mirrored in `db/schema.sql`
  (verified: a fresh load of schema.sql matches the migrated test DB) and `docs/database.md`; migration 001 frozen by
  checksum. `npm run seed` (`db/seeds/`, `server/scripts/seed.js`): 25 venues from the mock catalogue, 60 days of
  per-hall slots, past bookings + reviews, admin / demo accounts from `.env`; idempotent, local DB only. Tests:
  `seed.test.js` (runs it twice, counts equal), `per-hall-slots.test.js`; 16 files, 222 tests.

- 2026-11-22: **Auth close-out audit (branch `feat/server-venues`, Part 1).** No code change. Lint, Prettier, 209/209
  tests, client lint + build all pass. `.env.example` covers every variable the code reads (reset-code limits are
  constants, not env); noted that `VITE_*` belong in `client/.env`. Stale TODOs fixed here and in `instructions.md`;
  `seed:admin` added to the command lists; srs-alignment #27 (reset by email only, SMS later).

- 2026-11-22: **Admin seed, welcome toast, password reset by emailed code (REQ-1, REQ-2, REQ-3).** No migration
  needed: `users.last_login_at` and `password_reset_codes` (code_hash, expires_at, used_at, attempts) were already in
  001. Server: `npm run seed:admin` (`scripts/seedAdmin.js`, `ensureAdmin`), login returns `firstLogin`,
  `POST /auth/forgot-password`, `/auth/verify-reset-code`, `/auth/reset-password`, per-email + per-IP rate limits,
  `integrations/mailer.js` (nodemailer; dev console fallback), env `SMTP_*`, `MAIL_FROM`; `nodemailer` dependency;
  OpenAPI + 27 new tests (209 total). Client: `WelcomeToast` ("Welcome to MarkieSharkie" / "Welcome back", Admin tag,
  aria-live, 4 s, reduced motion), `RequireRole` on `/admin` (403 page for other roles), "Admin dashboard" in the
  account menu for admins, 3-step reset (email -> 6-box code with resend timer -> new password) replacing the
  "not available" note.

- 2026-11-22: **Login and signup use the real server auth.** New `client/src/api/http.js`; `api/auth.js` mock replaced
  (register + login + refresh + logout + `/me`, access token in memory, refresh cookie httpOnly); signup has an
  account-type picker with the venue owner / decorator fields; session restore on load, 401 -> login modal,
  cross-tab login / logout. Google / Apple hidden, password reset "not available yet". Verified with curl (all 5
  endpoints), playwright at 375 and 1512 (signup of all 3 roles, DB rows + argon2id hashes, reload, logout, wrong
  password / unknown email, duplicate, validation, the 3 triggers, keep-me-logged-in off, forced 401, cross-tab
  logout), client lint + build, server tests 182/182. No server changes.
  Polish: "Forgot password?" shows the not-available note in place (no dead reset form), the 423 lock message
  has no reset link, the business contact number has its own empty-field message.
- 2026-11-22: node_modules (and client/dist) moved into `*.nosync/` folders with symlinks, so iCloud Drive doesn't sync
  them: `client/node_modules -> node_modules.nosync/node_modules` (the real path must contain `/node_modules/` or Vite
  skips pre-bundling and the dev app is blank). `.gitignore` covers the symlinks and `*.nosync`

- 2026-11-21: **Server Phase 0 + Phase 1 (UC-01 to UC-04, EUC-01 to 03, REQ-1 to 4, NFR-4).** New `server/`:
  Zod env validation (refuses `change-me` / short JWT secrets), pg pool + `withTransaction`, AppError + error handler,
  validate / authenticate / requireRole / rate limits, helmet + strict CORS, redacting logs, `GET /api/health`.
  Migration 001 = byte-identical `db/schema.sql`, applied to the dev and test DBs (first real run of the schema;
  42 tables incl. `pgmigrations`, `spatial_ref_sys`). Auth: register (3 roles, discriminated union, users + role
  row in one transaction, 409 EMAIL_TAKEN / PHONE_TAKEN incl. 23505 mapping), login by email or PK mobile (generic
  401 + dummy argon2 verify, atomic 5-strikes / 15-min lockout, suspended 403 only after the password), refresh
  rotation with reuse detection + 30-min inactivity, idempotent logout. Profile: `GET/PATCH /api/me` per role,
  `/me/searches`, `/me/bookings` (paginated). `npm run create-admin` CLI (hidden password, piped input works).
  `server/openapi.yaml` (3.1) + a test that every route / error code is documented. Decisions asked and logged as
  srs-alignment #23 to #26 (no `/auth/lookup`, PATCH /me not for admins, email-or-phone login, strict reuse
  detection). argon2 pinned to 0.44.0 (0.45.2 crashes on Windows); `glob` override for node-pg-migrate (`npm audit`
  0). Ran: `npm test` 12 files / 182 tests passed (323 s), `npm run lint` 0 problems, `npm run format:check` clean,
  `npm run migrate` twice (second run "already up to date"), `npm run db:check`, a manual smoke test of every route on
  the real server and the create-admin CLI (valid, bad phone, mismatch, duplicate); smoke rows deleted afterwards.
  Docs: CLAUDE.md / README Commands, `.env.example`, `.gitignore`, build-plan, database, api-and-security,
  architecture, project-map, srs-alignment, plus `instructions.md` (what was built, what's left, how to run)

- 2026-11-18: Login modal restyled to the team's reference layout: 560px card / full-screen on phones, logo mark,
  "Log in or sign up" + per-trigger prompt, floating-label phone or email field, gradient Continue, "or", square
  Google / Apple icon buttons, "New to MarkieSharkie? Sign up"; tabs removed, back arrow + close on later steps.
  Fixed: an empty password's blur error pushed "Keep me logged in" down mid-click (empty password / city now
  only error on submit). Tests updated (`auth-email-flow.js` 62 checks, `auth-flow.js` 38) and pass at 375 and 1512
- 2026-11-18: Email / mobile + password login and signup in the same modal (mock `api/auth.js`). Google / Apple on
  top, "or", email or mobile -> password step (known) or signup (unknown); Log in / Sign up tabs. Signup: name, email,
  PK mobile, city, password with strength meter + show / hide, confirm, terms. Login: show / hide, Keep me logged in,
  Forgot password -> 6-digit code (paste, resend timer) -> new password. Lockout 5 tries / 15 min. SHA-256 + salt in
  the mock. Seeded `demo@markiesharkie.pk` / `Demo@1234`. Asked and decided (srs-alignment #22): OTP code reset (not a
  link), friendly messages (deviation), city added + role customer, email or mobile login. Forms lazy-loaded
  (`AuthFlow` chunk ~26 kB). Test script `client/.playwright-cli/auth-email-flow.js` (59 checks at 375 and 1512).
  react-reviewer fixes: a failed form chunk shows Try again / Reload inside the modal (no app crash); lockout and
  code-attempt counters update inside one store write (no undercount from parallel guesses); this tab's session wins
  and a not-remembered login leaves the shared one alone; Google / Apple won't take over a password account with the
  same email and check suspension; the API returns a public user (no hash / salt); 30 s server-side resend cooldown;
  tabs / Change / Forgot locked while a request runs; field errors in an always-mounted live region; backdrop close
  needs the press to start on the backdrop; OTP paste fills from box 1, typing over a digit keeps the new one;
  LOCKED alert has a Reset your password button; email field focused on open
- 2026-11-18: Dummy login modal (Google / Apple, no real OAuth), frontend only. `api/auth.js` mock session,
  `features/auth/` (AuthProvider at the router root, `useAuth` / `useRequireAuth`, `LoginDialog` bottom sheet /
  centred modal, `RequireAuth`, `UserMenu`). Triggers resume after login: Check availability -> booking flow with the
  selection kept, Become a host -> `/host/new/about`, My bookings -> `/bookings`. Header "Log in" / avatar menu.
  `RequireAuth` on `/bookings`, booking flow, invitation builder, `/host/new/*`. `DEMO_CUSTOMER` replaced by the
  signed-in user. srs-alignment #22 (REQ-1/REQ-2 email + password still needed). react-reviewer fixes: abandoned
  sign-in on back / forward, focus after login, cross-tab login closes the modal, modified clicks on My bookings,
  stable context value. Mobile header gap tightened (Log in pill is wider than the avatar). Test script
  `client/.playwright-cli/auth-flow.js` (38 checks at 375 and 1512); `invitation-flow.js` now logs in before seeding
- 2026-11-17: QR invitations, frontend only (REQ-36 to 39, SSD4/SSD5). "Generate QR invitation" on Confirmed bookings,
  3-step builder `/bookings/:id/invite/:step` (4 designs with live previews, details prefilled from the booking with
  a sticky / toggled live preview, review & generate), QR + card PNG + copy + WhatsApp + Web Share, public guest page
  `/invite/:id` (card from the `#c=` hash, open animation, maps, .ics, yes / no RSVP with party size, RSVP closed),
  host RSVP summary with capacity warning on `/bookings`. Mock `api/invitations.js` shaped like `invitations` /
  `guests` / `rsvps`. New deps: qrcode, lz-string, html-to-image. Asked and decided: RSVP stays yes / no + party size,
  one open link with self-registering guests (srs-alignment #21). `features/booking/ics.js` split into a generic
  `eventIcs`; admin "Reset demo data" also clears invitations. react-reviewer fixes: hash ids must be UUIDs, control
  characters stripped, real dates and slot times required, huge hashes refused, .ics escapes CR and the UID (no
  property injection from a crafted link); "too long for a QR code" message instead of an endless skeleton; Enter in
  the read-only link field no longer submits the builder; focus moves to the saved reply / "Change my reply"
- 2026-11-17: Live availability + booking flow, frontend only, on a mock `api/bookings.js` shaped like `time_slots` /
  `bookings`. Calendar rewrite (PKT today, no past months, past days disabled, legend, per-slot dots, per-hall day
  panel, ARIA grid + arrow keys) shared by the page and a new booking-panel date picker; live updates across tabs.
  Check availability checks the exact hall slot, holds it (10 min) or suggests nearest dates / other halls. Flow
  `/venues/:id/book/:step` (selection, details, add-ons, price, review, confirmation) on the host wizard's pattern
  with hold countdown + expiry modal, autosaved draft, .ics. `/bookings` with status badges, cancel + refund preview,
  dev-only owner actions. Asked first about per-hall slots and status names (srs-alignment #19, #20). Tested with
  playwright-cli at 375 and 1512; lint 0 warnings; build OK. Reviewed with react-reviewer (fixed: Home / End keys
  threw (missing import), focus lost on month change, a hold from another tab's slot trusted after the shared draft
  changed, draft cleared before the confirmation route landed (redirected to the venue page; cleanup now runs on the
  confirmation screen), stale first countdown value, focus lost after cancel, calendar days re-rendering on every
  keystroke, old hold released before the new one was secured, retry without loading state, agreement kept across
  a new slot). Not committed

- 2026-11-17: Admin dashboard `/admin` (frontend only): shell with collapsible sidebar / drawer, search, notifications,
  breadcrumb; Overview, Venue approvals + full review page, Flagged images, All venues, Users, Disputes & reports,
  Audit log, Settings. Mock stores `api/listings.js` + `api/admin.js` (localStorage + IndexedDB) with seeds. The
  approval loop works end to end: wizard submit → Pending → approve → home / Explore / venue page; reject and request
  changes reach `/host/submitted`, which can reopen the listing for changes. "Report this listing" is a real form.
  Schema: `changes_requested` + `venues.changes_note` (asked first; srs-alignment #18, database.md). Tested with
  playwright-cli at 375 and 1512; lint 0 warnings; build OK. Reviewed with react-reviewer (fixed: popover closing
  before clicks, invalid URL values crashing pages (allowlists in `useUrlState`), search box dropping keystrokes,
  toasts not announced while the modal was open, focus lost after actions / on lazy pages, double decisions on
  images, listings and reports (API guards), drawer left inert on resize, object URL leak, bulk-approve dialog
  emptying, null dates, toast timers restarting, missing listing on `/host/submitted`). Not committed

- 2026-11-17: Added `docs/project-map.md` (folder map, file guide by feature, progress table vs build plan and REQs,
  list of mocks, next 5 steps). No code changes. Found that the root `.gitignore` doesn't ignore `.env`

- 2026-11-17: Audited the venue page against the wizard and filled every gap: hosting since, getting there, hall size
  (ft + ceiling, auto area) and description, bridal suite, parking spaces, floor plan + zones, 3D walkthrough
  (generate / upload / link / skip), menu sections, custom cancellation rule builder, house rules, Lobby → Lobby /
  hallways. New `HallModel3D` (react-three-fiber) on the wizard and on venue hall cards ("View in 3D"). HallCard
  shows ft, area, ceiling and zone badges on the plan; MenuCard groups dishes by section; bridal suite optional on the
  venue page. Mock data: halls in ft with zones/walkthrough, one menu item per dish with sections. Draft v2 with v1
  migration. Asked about REQ-11 vs the brief first. Tested with playwright-cli at 375 and 1512; reviewed with
  react-reviewer. Not committed
- 2026-11-16: "Become a host" listing wizard, frontend only: `/host` intro with resume card, `/host/new/:step`
  wizard (3 phases, 16 screens), autosaved draft shaped like the schema, IndexedDB photo store, Zod step validation,
  Leaflet pin, photo zones per hall, menu templates, add-ons, booking rules, review with Edit links, "Pending
  verification" success screen. `api/host.js` stubs. Header/footer/About host links now go to `/host`. Added
  `danger`, `success`, `pending` colour tokens. Asked about 4 SRS conflicts first (see Decisions). Tested with
  playwright-cli at 375 and 1512; reviewed with react-reviewer (fixed: focus lost to
  `<body>` after removals/moves, Zod union hiding the standing-capacity message, cover lost when a hall is removed,
  missing photo files now block Next, pin arrow keys also panning the map, IndexedDB load race, re-announced errors,
  stray file drops navigating away) and web-design-guidelines (placeholder ellipses, scroll padding under the fixed
  bars, confirms before removing photos/packages). Not committed

- 2026-11-16: About page `/about` (hero + mission, stats strip, how it works for customers and owners, key features,
  team placeholders, FAQ accordion, List your venue CTA). `getPlatformStats()` mock. Footer "MarkieSharkie" column
  with About / How it works / FAQs links, footer grid below lg (fixes cramped 768 layout). Tested with playwright-cli
  at 375, 768, 1512; web-design-guidelines review (fixed malformed-hash crash, reduced-motion chevron). Not committed

- 2026-11-15: Explore page `/explore` (also the landing search target; `/search` redirects): prefilled search bar,
  URL-synced filters (sidebar / mobile bottom sheet), sort, paginated `VenueCard` grid with skeleton/empty/error,
  Leaflet split map with card-hover highlight, localStorage wishlist hearts, `searchVenues()` mock. Tested with
  playwright-cli at 375, 768 and 1512. Reviewed with react-reviewer and web-design-guidelines
- 2026-11-15: Landing rows now load through `getLandingSections()` in `api/venues.js` (new `useLandingSections` hook,
  skeleton and error states). Added `halls` table + `bookings.hall_id` to `db/schema.sql`, logged as deviation #17
  in `docs/srs-alignment.md`, documented in `docs/database.md`. Not load-tested (no local Postgres)
- 2026-11-15: Added this progress log and the CLAUDE.md rule to read and update it
- 2026-11-15: Ask AI compact mode on detail pages: icon circle at `right-4`, expands to the pill on hover/focus (250ms),
  `aria-label`. Morph works from both sizes
- 2026-11-15: Shrunk the booking panel to 565px: removed the price breakdown and internal scroll, one live total above
  the button, "Marketplace services included" note. Centered at 1512×800 and 1280×720
- 2026-11-15: Sticky fix (cause: own `position: static` fallback on short screens). Guests min 25. Halls 1–4 per venue
  with a hall select driving the guest max. Gallery lightbox. (commit `c6a35cc`)
- 2026-11-14: Sticky centered booking panel, Google Maps embed, guest number input, live price, gallery page
  `/venues/:id/photos` (Figma 90:1063)
- 2026-11-14: Venue detail page `/venues/:id` with 5 tabs, skeleton/not-found/error states, `getVenueById` (commit `4ce6268`)
- 2026-11-14: Ask AI morph (layoutId tween), timestamps, grouped user messages (commit `166827f`)
- 2026-11-13: Ask AI launcher and chat panel from Figma, `sendMessage` stub. All venue photos to WebP, lazy loading fixes
  (commit `469ad1e`)
- 2026-11-13: Landing page from Figma 1:3, client scaffold, maroon theme, layout/container fixes, card photos (commit `f621508`)
- 2026-11-11: Project docs, SRS and schema at repo root, CLAUDE.md rules merged (commit `398e776`)
- 2026-11-11: Claude Code skills/agents installed, `.playwright-cli/` ignored (commits `3470d94`, `cf0e28b`)

## Open items / TODO

### Gaps and stubs

- Socket.io runs in one API process (fine for the FYP); more instances would need the Redis adapter and sticky
  sessions. Slots exist ~60 days ahead (generated at approval / edits); nothing extends the window daily yet.
- Quotations (UC-18) and payments (UC-17) notify in-app only since 2026-12-05 (no emails). Disputes and listing
  reports still notify by email only.
- Weather (#50): `OPENWEATHER_API_KEY` is empty in `.env`, so the fake forecast (clear) is used until a key is
  pasted there; the dev server's job writes `weather_checks` rows for upcoming outdoor bookings (normal behaviour).
  Advisories are in-app only (no email).
- QR check-in (#49): scans only count on the event day (Pakistan time), so a demo needs a booking for today; the
  guest's page has no offline cache yet (PWA task), so guests should "Save ticket" as an image; signed-out pages log
  a 401 from the session check on load (pre-existing, harmless).
- Quotations (#48): nothing holds the slot while negotiating; a booking from an agreed quotation still needs the
  owner's confirm; no venue filter on the owner's quotation inbox yet.
- Payments (#47): the cancellation refund is still a % of the snapshot `advance_due`, not of the advance actually
  recorded; booking `held` (accepted, awaiting advance) stays unused; an offline booking without an agreed amount
  can't take payments (no way to set the amount afterwards).
- Signed out at 360 px the header's Log in button overflows by 5 px (pre-existing, not fixed).
- Server auth gaps: `/auth/login` has no `remember` (client workaround above); no OAuth (srs-alignment #22 is
  client-only now). The /admin pages still use mock data and have no /api/admin routes yet (server must check role)

- Server has auth + profile + password reset (2026-11-22). Login / signup / reset use it; every other page still
  uses the browser mocks in `client/src/api/*`
- Change password while logged in: no server endpoint (`POST /api/me/password` with the current password would be
  needed); the profile page tells people to use "Forgot password?" for now
- Explore saves the same search twice in development (React StrictMode runs the search effect twice), so
  "Past searches" shows pairs locally; production builds save once
- Auth server, not built yet: reset code by SMS (REQ-2 "email or mobile"; only email is built), change password,
  change email, self-service account deletion (NFR-8; admin delete = anonymise is built, REQ-47), creating admins
  from the dashboard (CLI only, REQ-1)
- Auth client leftovers (not built): one-step "phone or email + password" form (today: identifier, then password);
  role-based redirect to `homePath` after login (`/app`, `/owner`, `/decorator` don't exist yet); `RequireRole` on `/host/new` (venue_owner) and the future role dashboards; refresh while the user
  is active (inactivity counts from the last refresh, REQ-2). Done: in-memory token, single-flight refresh across tabs
  (Web Lock, srs-alignment #26), role picker at signup, `RequireRole` on `/admin`
- Deployment: the refresh cookie is SameSite=Strict, so the PWA and the API must be on the same site in production
  (e.g. `app.<domain>` + `api.<domain>`, or the API behind a rewrite on the PWA's domain). Set `TRUST_PROXY=1` behind
  one proxy so rate limits see real client IPs
- Test suite is slow locally (~6 min): `TRUNCATE ... CASCADE` over the whole schema costs ~2.4 s per test on Docker
  Desktop for Windows (a DELETE-based reset measured ~45 ms). Kept TRUNCATE per the Phase 0 brief; revisit if it hurts
- Seed script (build-plan Phase 0) not written (only `seed:admin`)
- Login uses the server since 2026-11-22. Still open: Google / Apple are hidden (no OAuth); Terms / Privacy are plain
  text (no pages); log out doesn't clear this browser's booking drafts or release a live hold (bookings are still a
  mock). Real OAuth would need the resume action persisted across the redirect (`{ intent, returnTo }`) and nullable
  `users.password_hash` / `users.phone` (srs-alignment #22(e))
- Auth server hardening done: argon2id, atomic `failed_login_attempts` UPDATE, rate limits on login / register /
  refresh / forgot-password (per IP and per email) / reset code checks, `FOR UPDATE` on the reset code row;
  `/auth/lookup` dropped (srs-alignment #23). Android Backspace in an empty code box may not move back (needs
  `beforeinput`). The saved password-manager username is whatever was typed (email or mobile)
- Bookings made before login existed (customer `demo-customer`) no longer show on `/bookings`; Reset demo data or
  clear `markiesharkie:bookings`
- `sendMessage` is a stub (no RAG backend, no assistant replies)
- Booking engine is a browser mock (`api/bookings.js`): holds, requests, cancels and owner decisions live in this
  browser's localStorage. `navigator.locks` only serialises tabs of one browser; the real guard is the server
  transaction + `FOR UPDATE` + DB constraints (docs/booking-engine.md)
- Mocked in the booking flow: seeded booked slots (from `venue.bookedDates`), demo customer (`DEMO_CUSTOMER`,
  `TODO(auth)`), per-tab `holdToken`, owner accept / reject / record advance (dev-only buttons on `/bookings`), owner
  notifications (REQ-19), Socket.io `slot:updated` (replaced by the `storage` event), add-on date availability
  (REQ-34: always available unless `isAvailable` is false), the nightly expire / complete jobs (lazy on read), the
  payments table (recording the advance only sets `advanceAmount`)
- Per-hall slots need `time_slots.hall_id` + a per-hall overlap constraint + migration (srs-alignment #19)
- Booking UI-only data with no column: `eventName`, `hostName`, `hostPhone`, `specialRequests`, `advanceDue`, and
  `halls.hallCharge` (hall hire; the host wizard doesn't ask for it, so listings show "Included")
- Slot times are the Lunch / Evening presets for every venue; a listing's own slot times, working days and disabled
  slots (wizard booking rules) aren't applied yet. Today's slots stay bookable after their start time
- Explore's date filter still uses `venue.bookedDates`, not the per-hall slot store
- Booking drafts are shared by every tab of one venue (holds are per tab): if two tabs book the same venue, the tab
  that sends its request first clears the other's draft, and that tab returns to the venue page
- Invitations (srs-alignment #21): the mock store is per browser, so a guest's reply only reaches the host when both use
  the same browser (the demo). Needs `POST /i/:token/rsvp`. Proposed columns (`invitations.template`, `event_type`,
  `host_names`, `rsvp_by`, `contact_phone`, `rsvps.party_size`) aren't in `db/schema.sql` yet. Not built: host-added
  guest list with per-guest `/i/:token` links + WhatsApp Business delivery status and "No reply" count (REQ-37),
  per-guest check-in QR + attendant scanning (REQ-40/41, SSD6), offline caching of the guest page (PWA), notifying
  the host on a new reply. Anyone with the link who knows a guest's phone number can change that guest's reply
  (per-guest tokens fix this). Changing the invitation changes the QR (the card is in the hash)
- Oxlint doesn't flag undeclared identifiers in this config (a missing import only showed up in review); consider
  enabling `no-undef`
- Disputes (#41): the admin reviews the booking's price snapshot, the quotations it was agreed through and its
  recorded payments (both since 2026-12-05), and the refund. Decision emails go to both parties; no in-app notifications centre
- Dispute evidence photos uploaded but never attached to a dispute stay on disk (no clean-up job yet)
- `/owner`: not built. Owners only see their last submission's status on `/host/submitted` (one per browser)
- Admin: no auth (`TODO(auth)` RequireRole('admin') in `app/adminRoutes.jsx` / `app/router.jsx`); `CURRENT_ADMIN` is
  a demo account; "Sign out" and "create admin" aren't built. Notifications to owners (REQ-7/10/45) aren't sent
- Admin mocks: bookings-this-month KPI, AI image scores, flagged images (seeded from gallery
  photos), catalogue "listed" dates for the chart. Uploaded listing photos get a mock AI score on the review page but
  never enter the flagged queue. Flagged-image decisions don't change any venue's gallery
- Listings submitted from this browser live in this browser only (localStorage + IndexedDB); "Reset demo data" in
  admin Settings restores the seeds
- Host wizard: no auth guard yet (`TODO(auth)` in `pages/HostWizard.jsx` and `app/router.jsx`); submit goes to the
  mock listings store (not a server). Drafts are per browser (localStorage + IndexedDB)
- Host wizard UI-only data needing columns or a decision: venue category, listing headline, Google Maps link, hosting
  since, landmark + minutes + directions, parking spaces, house rules; hall standing capacity / setting / AC /
  length / width / ceiling / description / floor plan file / zones / walkthrough mode + link; bridal suite; photo
  `category` + `hall_id` on `venue_images`; `walkthrough_assets` has no `hall_id`; menu section order (no sort column
  on `menu_items`); custom-menu note; booking rules (days, slot times, advance %, cancellation policy incl. custom
  tiers + note)
- Floor plan PDFs and walkthrough uploads aren't covered by the SRS file rules beyond REQ-11 (3D/360); the 10 MB
  plan limit is our own choice
- `HallModel3D` chunk is ~950 KB (three.js itself; react-three-fiber imports the whole library). It only loads when a
  3D view opens. A generated model is a simple box room, not a real scan
- Venue page doesn't show add-ons, the cancellation policy, or Exterior/Seating photo categories yet (wizard collects
  them)
- Host wizard drafts: no cross-tab sync (two tabs overwrite each other). v1 drafts migrate to v2; any other unknown
  version is still dropped
- Playwright can't click the wizard's Next while it's `aria-disabled`; e2e tests must click via the DOM or fill the
  step first
- About team: photos and roles are placeholders (`TEAM` in `features/about/content.js`)
- Search history (REQ-12 "each search saved") and personalised recommendations (REQ-15) need the server
- Saved venues sync to the account when signed in (`saved_venues`, srs-alignment #51); signed out they stay in the
  browser and merge into the account at the next login
- OSM tile servers have a usage policy; heavy production traffic would need a tile provider or self-hosted tiles
- Map pins overlap when venues are close (no clustering)
- Halls: `halls` is in `db/schema.sql` but deviates from the ERD (Figure 6). Explain it to the panel (srs-alignment #17)
- Halls are not independently bookable: slots are per venue, so two halls of one venue can't host overlapping events.
  Fixing that needs `time_slots.hall_id` + per-hall overlap / one-active-booking constraints (decision needed)
- Mock hall fields `standingCapacity, lengthFt, widthFt, ceilingFt, description, floorPlanUrl, zones, walkthrough` are
  UI-only, not in the table
- `db/schema.sql` changes are not load-tested (no Postgres/Docker on this machine)
- UI-only data not in the ERD: rating categories, host info, parking, event notes, gallery categories, bridal suite
- Google reviews, weather, WhatsApp invites, QR check-in, AI image check: not started. 3D: generated model done;
  viewers for uploaded .glb / 360° files not built yet
- PWA (manifest, service worker) not set up
- No tests (Vitest/Supertest/Playwright suites) yet

### Known UI caveats

- Booking panel only has ~19px to spare at 1280×720. On shorter screens it pins under the header and the bottom can be
  cut off (by design, no internal scroll)
- Ask AI launcher can overlap the help card / report link under the booking panel on short screens
- After closing the chat with Esc, the compact launcher stays expanded (keyboard focus) until focus moves
- Google Maps embed renders blank in headless screenshots. Its `src` is verified, not the visual
- Lightbox backdrop is 95% opaque
- At 320px the landing search bar overflows by ~16px (it did before the login work; the header fits)

### Next steps (suggested)

- ~~Scaffold `server/`~~ done 2026-11-21 (Phase 0 + Phase 1 auth/profile API); OTP password reset done 2026-11-22.
  Next on the server (branch `feat/server-venues`): seed script, then the venues module (Phase 2) with ownership
  checks and image detection
- Decide whether halls should be independently bookable (per-hall slots)
- Venue search API (`GET /api/venues`) matching `searchVenues()` filters, plus search history
- Booking engine on the server (slots per hall, holds with `SELECT ... FOR UPDATE`, quotations) with Vitest tests;
  then swap the bodies in `api/bookings.js`
- Owner dashboard: booking requests (accept / reject) and payments; then remove the dev-only buttons on `/bookings`
- Auth (JWT + refresh) and role dashboards (`/app`, `/owner`, `/decorator`); then put `/admin` behind RequireRole and
  swap `api/admin.js` / `api/listings.js` bodies for `/api/admin/*` and `/api/owner/venues` calls
