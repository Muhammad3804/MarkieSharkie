# Deployment: the API on Render

The API and its database run on Render's free plan. Photos and files are stored on Cloudinary (free plan, no card).
Teammates then only run the frontend on their own machine: no Docker, no database, no root `.env`.

```
teammate's laptop                        Render (free)                          other services
client: npm run dev  ── HTTPS + socket ─▶ markiesharkie-api (Node) ──────────▶ markiesharkie-db (Postgres 16)
http://localhost:5173                     secrets in Render's dashboard ──────▶ Cloudinary (photos, files)
                                                                         ──────▶ Gmail SMTP, OpenWeather, Sightengine
```

## One-time setup (the repo owner)

1. **Cloudinary.** Sign up at cloudinary.com (free). Dashboard → *API Keys* → copy the **API environment variable**
   (`cloudinary://<key>:<secret>@<cloud_name>`). Keep it private.
2. **Push the repo** to GitHub with `render.yaml` in the root.
3. **Render.** Sign up at render.com with GitHub → *New* → *Blueprint* → choose the repo. Render reads
   `render.yaml` and shows the database `markiesharkie-db` and the web service `markiesharkie-api`. Fill in:
   | Variable | Value |
   |---|---|
   | `CLOUDINARY_URL` | the value from step 1 |
   | `SMTP_PASS` | the **App Password** of markiesharkie.admin@gmail.com (Google Account → Security → App passwords) |
   | `BREVO_API_KEY` | **needed for email on the free plan** (it blocks SMTP ports 25 / 465 / 587, so Gmail SMTP times out). brevo.com → SMTP & API → API keys; verify markiesharkie.admin@gmail.com under Senders. Wins over SMTP when set |
   | `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` | **or** email through the Gmail API instead of Brevo (free, sends from the admin Gmail itself): see "Email on Render" below. Used ahead of Brevo and SMTP when all three are set |
   | `SIGHTENGINE_API_USER`, `SIGHTENGINE_API_SECRET`, `OPENWEATHER_API_KEY` | optional; empty = built-in fakes |
   Everything else (database URL, JWT secret, cookie, email sender) is set by the Blueprint.
4. **Wait for the first deploy** (a few minutes; migrations run on start). Check
   `https://markiesharkie-api.onrender.com/api/health` → `{"status":"ok","db":"up"}`. If Render gave the service
   another URL, put it in `PUBLIC_API_ORIGIN` (Environment tab) and in `client/.env.example`.
5. **Fill the hosted database once**, from your laptop (needs your root `.env` with `SEED_ADMIN_*` and
   `SEED_DEMO_PASSWORD`). Render → `markiesharkie-db` → *Connect* → copy the **External Database URL**, then in
   `server/`:
   - PowerShell: `$env:DATABASE_URL="<external url>"; npm run seed -- --allow-remote`
   - macOS / Linux: `DATABASE_URL="<external url>" npm run seed -- --allow-remote`

   The connection uses TLS automatically for `*.render.com` (`DATABASE_SSL`). Seed photos are served by the API
   from `client/src/assets`, so nothing has to be uploaded. Run it once; running it again changes nothing.
6. **More frontend addresses** (e.g. a deployed frontend later): add them to `CLIENT_ORIGIN`, comma-separated.

## Email on Render (Gmail API)

Render's free web services block outgoing SMTP (ports 25, 465, 587) since September 2025, so Gmail SMTP times out
there. Two HTTPS options are built in: **Brevo** (`BREVO_API_KEY`) or the **Gmail API**
(`server/src/integrations/gmailApi.js`), which sends from the admin Gmail itself (no third-party sender, so no spam
folder). Order: Gmail API (all three `GMAIL_*` set) → Brevo → SMTP. Gmail API setup, once, signed in to Google as the
**sending account** (the address in Render's `MAIL_FROM`, markiesharkie.admin@gmail.com):

1. **console.cloud.google.com** → project picker → *New project* → name `MarkieSharkie` → *Create*, and select it.
2. **APIs & Services → Library** → search **Gmail API** → **Enable**.
3. **Google Auth Platform** (left menu; also "OAuth consent screen") → *Get started*: app name `MarkieSharkie`, user
   support email = the sending account → audience **External** → contact email → agree → *Create*.
4. **Audience** → *Test users* → *Add users* → the sending account. Then **Publish app** → *Confirm* (status
   "In production"). Left in "Testing", Google expires the refresh token after 7 days and email stops. Google's
   verification review is not needed: only your own account uses it.
5. **Clients** → *Create client* → application type **Desktop app** → name `MarkieSharkie API` → *Create*. Copy the
   **Client ID** and **Client secret** into the root `.env` as `GMAIL_CLIENT_ID=` and `GMAIL_CLIENT_SECRET=`.
6. In `server/`: **`npm run gmail:token`**. Google opens in the browser: pick the sending account → "Google hasn't
   verified this app" → *Advanced* → *Go to MarkieSharkie (unsafe)* → tick **Send email on your behalf** →
   *Continue*. The page says "Done"; the refresh token is saved to `.env` as `GMAIL_REFRESH_TOKEN` (not printed).
7. **`npm run mail:check`** → `sending via gmail`, `... (Gmail API): OK, can send`. (Locally, with `GMAIL_*` in
   `.env`, your own server now sends this way too.)
8. **Render** → `markiesharkie-api` → *Environment* → *Add environment variable* × 3: `GMAIL_CLIENT_ID`,
   `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` with the values from `.env` → *Save, rebuild, and deploy*.
   Check `MAIL_FROM` there is the same Gmail account you authorised.
9. Test: on the live site, sign up (or use) an account with a real inbox → *Forgot password*. Render's *Logs* should
   show no `could not be sent` line, and the code arrives within a minute.

The token can only **send** mail (scope `gmail.send`), not read the mailbox. A personal Gmail account can send about
500 emails a day. If email stops with `token refused: invalid_grant`, run `npm run gmail:token` again and update
`GMAIL_REFRESH_TOKEN` on Render.

## Every teammate

```bash
cd client
cp .env.example .env.local     # points VITE_API_URL at the Render API (PowerShell: copy .env.example .env.local)
npm install
npm run dev                    # http://localhost:5173
```

Log in with the demo accounts. Use **Chrome or Edge**: the login cookie is a third-party (cross-site, Partitioned)
cookie, which Safari blocks, so on Safari you'd be logged out on every reload.

To work on the server itself, run it locally as before (Docker + root `.env`) and switch `VITE_API_URL` in
`client/.env.local` to `http://localhost:4000/api`.

## Free plan: what to expect

| | |
|---|---|
| **Sleeps after ~15 min without requests** | The first request after that takes ~1 minute. Before a demo, open the site a few minutes early. Background jobs (expiring holds, weather, email retries) pause while it sleeps and catch up when it wakes. |
| **The free database expires after 30 days** | Render emails before it does. Create a new one (or upgrade), update `DATABASE_URL`, and seed again. |
| **The database is 1 GB** | Plenty for the demo data; photos are on Cloudinary, not in the database. |
| **Extensions** | Migrations create `postgis`, `vector`, `btree_gist`, `citext`, `pgcrypto`. If the first deploy fails on one, check Render's list of supported extensions. |
