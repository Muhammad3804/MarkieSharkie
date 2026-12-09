import { z } from 'zod'

export const SAVE_ROLES = Object.freeze(['customer', 'venue_owner', 'decorator'])
export const MERGE_MAX = 200

export const savedVenueParamsSchema = z.object({ venueId: z.uuid({ error: 'Unknown venue.' }) }).strict()

export const mergeBodySchema = z
  .object({
    venueIds: z.array(z.uuid({ error: 'Unknown venue.' })).max(MERGE_MAX, `Send up to ${MERGE_MAX} venues at a time.`),
  })
  .strict()
