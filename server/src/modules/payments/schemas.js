import { z } from 'zod'
import { moneySchema } from '../../lib/validators.js'

// EUC-19 / REQ-25: amount, payment type, method, reference and date. The client's form checks the same rules.

export const PAYMENT_TYPES = ['advance', 'balance']
export const PAYMENT_METHODS = ['cash', 'bank_transfer', 'jazzcash', 'easypaisa', 'sadapay', 'cheque', 'other']

// 'YYYY-MM-DD' that exists (Date.parse would roll 2026-02-30 over to 2 March).
function isRealDay(v) {
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

export const bookingParamsSchema = z.object({ id: z.uuid({ error: 'Unknown booking.' }) }).strict()
export const paymentParamsSchema = z
  .object({ id: z.uuid({ error: 'Unknown booking.' }), paymentId: z.uuid({ error: 'Unknown payment.' }) })
  .strict()

export const recordPaymentSchema = z
  .object({
    amount: moneySchema,
    type: z.enum(PAYMENT_TYPES, { error: 'Choose advance or balance.' }),
    method: z.enum(PAYMENT_METHODS, { error: 'Choose how it was paid.' }),
    // Transaction ID, receipt or cheque number. Required unless it was cash (checked in the service).
    reference: z.string().trim().max(60, 'Keep the reference under 61 characters.').default(''),
    paidOn: z
      .string({ error: 'Enter the date it was paid.' })
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-20.')
      .refine(isRealDay, 'Use a real date.'),
  })
  .strict()

export const voidPaymentSchema = z
  .object({
    reason: z
      .string({ error: 'Say why this entry is wrong.' })
      .trim()
      .min(5, 'Say why this entry is wrong (at least 5 characters).')
      .max(300, 'Keep the reason under 301 characters.'),
  })
  .strict()
