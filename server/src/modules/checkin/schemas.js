import { z } from 'zod'

// EUC-28 / REQ-40, REQ-41. Codes are checked (format, lookup) in the service; here only their size.
export const invitationParamsSchema = z.object({ id: z.uuid({ error: 'Unknown invitation.' }) }).strict()
export const attendantParamsSchema = z
  .object({ id: z.uuid({ error: 'Unknown invitation.' }), attendantId: z.uuid({ error: 'Unknown attendant.' }) })
  .strict()
export const qrToggleSchema = z.object({ enabled: z.boolean({ error: 'Say whether QR check-in is on.' }) }).strict()
export const attendantBodySchema = z
  .object({
    name: z
      .string({ error: 'Enter the attendant’s name.' })
      .trim()
      .min(1, 'Enter the attendant’s name.')
      .max(60, 'Keep the name under 61 characters.'),
  })
  .strict()
export const sessionBodySchema = z
  .object({ code: z.string({ error: 'Enter your access code.' }).trim().min(1, 'Enter your access code.').max(40) })
  .strict()
export const scanBodySchema = z
  .object({
    code: z.string({ error: 'Scan or type a ticket code.' }).trim().min(1, 'Scan or type a ticket code.').max(500),
  })
  .strict()
export const emptyBodySchema = z.object({}).strict().default({})
