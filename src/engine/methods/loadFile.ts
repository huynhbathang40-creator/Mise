import type { WorkerParams, WorkerResult } from '../../contracts/worker.ts';
import { load } from '../ingest/load.ts';
import type { MethodContext } from '../session.ts';

export async function loadFile(ctx: MethodContext, p: WorkerParams<'loadFile'>): Promise<WorkerResult<'loadFile'>> {
  return load(ctx, p);
}
