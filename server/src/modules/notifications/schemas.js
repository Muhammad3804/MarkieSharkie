import { z } from 'zod'

// REQ-45 / EUC-31 steps 4-5.
export const listQuerySchema = z
  .object({
    status: z.enum(['all', 'unread']).default('all'),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict()

export const notificationParamsSchema = z.object({ id: z.uuid({ error: 'Unknown notification.' }) }).strict()

export const emptyBodySchema = z.object({}).strict().default({})
