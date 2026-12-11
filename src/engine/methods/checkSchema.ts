import type { WorkerParams, WorkerResult } from '../../contracts/worker.ts';
import { schemaCheck } from '../recipe/schema-check.ts';
import type { MethodContext } from '../session.ts';

export async function checkSchema(ctx: MethodContext, p: WorkerParams<'checkSchema'>): Promise<WorkerResult<'checkSchema'>> {
  return schemaCheck(ctx, p.recipe);
}
