import type { WorkerResult } from '../../contracts/worker.ts';

/** The handler closes DuckDB after this returns; nothing else to release here. */
export async function dispose(): Promise<WorkerResult<'dispose'>> {
  return {};
}
