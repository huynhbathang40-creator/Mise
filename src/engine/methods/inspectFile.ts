import type { WorkerParams, WorkerResult } from '../../contracts/worker.ts';
import { inspect } from '../ingest/load.ts';
import type { MethodContext } from '../session.ts';

export async function inspectFile(ctx: MethodContext, p: WorkerParams<'inspectFile'>): Promise<WorkerResult<'inspectFile'>> {
  return inspect(ctx, p);
}
