import { z } from 'zod'
import { EVENT_TYPES } from '../../config/constants.js'
import { moneySchema, nameSchema, phoneSchema } from '../../lib/validators.js'

// EUC-18 / REQ-24. The client's forms check the same rules; the service checks what needs the database.

export const requestParamsSchema = z.object({ id: z.uuid({ error: 'Unknown quotation.' }) }).strict()

const day = z
  .string({ error: 'Enter a date.' })
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-20.')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`)
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
  }, 'Use a real date.')

const guests = z
  .number({ error: 'Enter the number of guests as a whole number.' })
  .int('Enter the number of guests as a whole number.')
  .min(1, 'Enter at least 1 guest.')
  .max(20000)

// Steps 1-2: venue + date (the slot), event details, and anything the venue should know.
export const createRequestSchema = z
  .object({
    slotId: z.uuid({ error: 'Pick a date and time.' }),
    eventType: z.enum(EVENT_TYPES, { error: 'Pick the type of event.' }),
    guestCount: guests,
    menuPackageId: z.uuid().nullable().default(null),
    message: z.string().trim().max(1000, 'Keep your message under 1001 characters.').default(''),
  })
  .strict()

// Step 4 (owner: amount, terms, valid until) and step 6-7 (a counter-offer from either side). The owner must give a
// valid-until date; the customer's counter gets one from the server (checked in the service).
export const offerSchema = z
  .object({
    amount: moneySchema,
    terms: z.string().trim().max(2000, 'Keep this under 2001 characters.').default(''),
    validUntil: day.optional(),
  })
  .strict()

const reason = z.string().trim().max(500, 'Keep the reason under 501 characters.').default('')
export const rejectSchema = z.object({ reason }).strict()
export const withdrawSchema = z.object({ reason }).strict()
export const emptyBodySchema = z.object({}).strict().default({})

// Booking the agreed price: the details a booking needs that a quotation doesn't have.
export const bookQuotationSchema = z
  .object({
    eventName: z
      .string({ error: 'Give your event a name.' })
      .trim()
      .min(3, 'Give your event a name, like “Ali & Sara’s Walima”.')
      .max(80, 'Keep the event name under 81 characters.'),
    hostName: nameSchema.pipe(z.string().max(60, 'Keep the name under 61 characters.')),
    hostPhone: phoneSchema,
    specialRequests: z.string().trim().max(500, 'Keep special requests under 501 characters.').default(''),
  })
  .strict()

const page = {
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
}
export const myQuotationsQuerySchema = z
  .object({ status: z.enum(['open', 'closed', 'all']).default('all'), ...page })
  .strict()
export const ownerQuotationsQuerySchema = z
  .object({
    tab: z.enum(['needs_reply', 'waiting', 'closed', 'all']).default('needs_reply'),
    venueId: z.uuid().optional(),
    ...page,
  })
  .strict()
