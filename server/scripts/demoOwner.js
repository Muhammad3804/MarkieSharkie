// npm run demo:owner                    -> the dev database (DATABASE_URL)
// npm run demo:owner -- --allow-remote  -> also a database that isn't on this machine (e.g. Render's, be careful)
//
// One login for the whole demo: makes sure the venue owner account VENUE_OWNER_EMAIL exists (default
// demo.owner@markiesharkie.pk; created if missing), sets its password to VENUE_OWNER_PASSWORD (from .env), and moves
// EVERY venue to it, so that one account can confirm / decline any booking request and manage every listing.
// Run it after `npm run seed` on a new database. Safe to run again. Never prints the password.
import { loadDotenv } from '../src/config/dotenv.js'

loadDotenv()

const { pool } = await import('../src/db/pool.js')
const { withTransaction } = await import('../src/db/withTransaction.js')
const { hashPassword } = await import('../src/modules/auth/service.js')
const { describeDb } = await import('./migrate.js')
// Same rule as scripts/seed.js (not imported: importing it would run the seed).
const isLocalDatabase = (u) => {
  try {
    return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(u).hostname)
  } catch {
    return false
  }
}

const email = (process.env.VENUE_OWNER_EMAIL || 'demo.owner@markiesharkie.pk').trim().toLowerCase()
const password = process.env.VENUE_OWNER_PASSWORD ?? ''
const url = process.env.DATABASE_URL

try {
  if (!url) throw new Error('DATABASE_URL is not set')
  if (!password) throw new Error('set VENUE_OWNER_PASSWORD in .env (the owner login password)')
  if (!isLocalDatabase(url) && !process.argv.includes('--allow-remote'))
    throw new Error(`refusing: ${describeDb(url)} is not a local database. Add -- --allow-remote if you mean it.`)
  console.log(`[demo:owner] ${describeDb(url)}`)

  const result = await withTransaction(async (client) => {
    const hash = await hashPassword(password)
    let owner = (await client.query(`SELECT user_id, role FROM users WHERE email = $1`, [email])).rows[0]
    let created = false
    if (owner && owner.role !== 'venue_owner')
      throw new Error(`${email} exists but is a ${owner.role}, not a venue owner`)
    if (!owner) {
      // The seed's demo owner details (db/seeds/seed.js); the phone is unique, so it's only used when free.
      const phoneTaken = (await client.query(`SELECT 1 FROM users WHERE phone = '+923000000102'`)).rowCount > 0
      owner = (
        await client.query(
          `INSERT INTO users (name, email, phone, password_hash, role, city)
           VALUES ('Demo Venue Owner', $1, $2, $3, 'venue_owner', 'Lahore') RETURNING user_id`,
          [
            email,
            phoneTaken ? `+92300${String(Math.floor(1_000_000 + Math.random() * 8_999_999))}` : '+923000000102',
            hash,
          ],
        )
      ).rows[0]
      await client.query(
        `INSERT INTO venue_owners (user_id, business_name, contact_number) VALUES ($1, 'Demo Marquees & Banquets', '+923000000102')
         ON CONFLICT DO NOTHING`,
        [owner.user_id],
      )
      created = true
    } else {
      await client.query(
        `UPDATE users SET password_hash = $2, failed_login_attempts = 0, locked_until = NULL, is_active = true
          WHERE user_id = $1`,
        [owner.user_id, hash],
      )
    }
    const moved = await client.query(`UPDATE venues SET owner_id = $1 WHERE owner_id <> $1`, [owner.user_id])
    const total = (await client.query(`SELECT count(*)::int AS n FROM venues WHERE owner_id = $1`, [owner.user_id]))
      .rows[0].n
    return { created, moved: moved.rowCount, total }
  })
  console.log(
    `[demo:owner] ${email}: ${result.created ? 'created' : 'password updated'}; ${result.moved} venues moved, it now owns ${result.total}`,
  )
} catch (err) {
  console.error(`[demo:owner] failed: ${err.message}`)
  process.exitCode = 1
} finally {
  await pool.end()
}
