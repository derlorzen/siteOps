import * as z from 'zod/v4';

export const mailFiltersSchema = z.object({
  query: z.string().max(200).optional(),
  status: z.enum(['', 'sending', 'accepted', 'failed', 'partial']).optional(),
  source: z.string().max(32).optional(),
  referenceId: z.string().max(191).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).max(1000000).optional()
});
