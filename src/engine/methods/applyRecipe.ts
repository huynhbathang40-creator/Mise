import type { WorkerParams, WorkerResult } from '../../contracts/worker.ts';
import { applyRecipe as run } from '../recipe/run.ts';
import type { MethodContext } from '../session.ts';

export async function applyRecipe(ctx: MethodContext, p: WorkerParams<'applyRecipe'>): Promise<WorkerResult<'applyRecipe'>> {
  return run(ctx, p.recipe);
}
