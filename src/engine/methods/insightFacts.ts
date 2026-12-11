// `insightFacts` (ADR 0002, docs/05 steps 1 and 2): facts SQL over the current step table. Numbers come from DuckDB; every
// fact keeps the SQL that produced it. Local only: the result holds raw labels and never leaves the device.
import type { WorkerParams, WorkerResult } from '../../contracts/worker.ts';
import { generateFacts } from '../facts/index.ts';
import { ensureStep, requireLoaded } from '../recipe/tables.ts';
import type { MethodContext } from '../session.ts';

export async function insightFacts(
  ctx: MethodContext,
  p: WorkerParams<'insightFacts'>,
): Promise<WorkerResult<'insightFacts'>> {
  requireLoaded(ctx);
  const meta = await ensureStep(ctx, ctx.session.current);
  ctx.progress('insights', 0, null);
  const facts = await generateFacts(ctx, meta.table as string, meta.columns, p.spec);
  return { facts };
}
