import type { WorkerParams, WorkerResult } from '../../contracts/worker.ts';
import { ensureStep, requireLoaded, trimTables } from '../recipe/tables.ts';
import { EngineError } from '../errors.ts';
import type { MethodContext } from '../session.ts';

/** Undo and redo: switch the current step. Tables older than the previous step are rebuilt from the recipe on demand. */
export async function goToStep(ctx: MethodContext, p: WorkerParams<'goToStep'>): Promise<WorkerResult<'goToStep'>> {
  requireLoaded(ctx);
  if (p.step >= ctx.session.steps.length) throw new EngineError('BAD_PARAMS', `No step ${p.step}.`, { step: p.step });
  const meta = await ensureStep(ctx, p.step);
  ctx.session.current = p.step;
  await trimTables(ctx, p.step);
  return { step: p.step, rows: meta.rows };
}
