// TLS for the database connection. DATABASE_SSL:
//   '' / 'off'  plain connection: local Docker, and Render's *internal* database URL (the API on Render)
//   'require'   encrypted, the server's certificate not checked: Render's *external* URL (seeding from a laptop)
//   'verify'    encrypted and the certificate checked against the system's CAs
// Left empty, an external Render host (*.render.com) is treated as 'require', so `npm run seed` / `migrate` from a
// laptop work against the hosted database without extra settings.
export function sslOption(url, mode = process.env.DATABASE_SSL ?? '') {
  const m = String(mode).trim().toLowerCase()
  if (m === 'verify') return { rejectUnauthorized: true }
  if (m === 'require') return { rejectUnauthorized: false }
  if (m === 'off' || m === 'false') return false
  try {
    return /\.render\.com$/i.test(new URL(url).hostname) ? { rejectUnauthorized: false } : false
  } catch {
    return false
  }
}
