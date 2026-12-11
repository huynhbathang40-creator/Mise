import { z } from 'zod';
export const InsightPayload = z.object({ v: z.literal(1), facts: z.array(z.string()) }).strict();
