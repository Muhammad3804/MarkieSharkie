// npm run mail:check -> logs in to the sending email account (SMTP) without sending anything, and says whether it
// works. Never prints the password. Gmail needs an App Password (Google Account -> Security -> App passwords).
import { verifyMailAccount } from '../src/integrations/mailer.js'
import { env } from '../src/config/env.js'

const r = await verifyMailAccount()
console.log(`[mail] sending from ${r.user || '(no SMTP_USER)'}: ${r.ok ? 'OK, can send' : `NOT working: ${r.error}`}`)
console.log(`[mail] replies go to ${env.mail.replyTo}`)
process.exit(0)
