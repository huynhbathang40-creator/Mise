import { z } from 'zod';
export const StepSchema = z.object({ id: z.string(), op: z.string(), column: z.string() }).strict();
export type Step = z.infer<typeof StepSchema>;
