// npm run mail:check -> checks the sending email account without sending anything (Gmail API, Brevo or SMTP,
// whichever is configured) and says whether it works. Never prints a password, key or token.
import { verifyMailAccount } from '../src/integrations/mailer.js'
import { env } from '../src/config/env.js'

const r = await verifyMailAccount()
console.log(`[mail] sending via ${env.mail.provider}`)
console.log(`[mail] from ${r.user || '(not set)'}: ${r.ok ? 'OK, can send' : `NOT working: ${r.error}`}`)
console.log(`[mail] replies go to ${env.mail.replyTo}`)
process.exit(0)
