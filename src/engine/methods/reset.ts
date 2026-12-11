import type { WorkerResult } from '../../contracts/worker.ts';
import { dropAllTables } from '../ingest/load.ts';
import type { MethodContext } from '../session.ts';

/** Forget the loaded file and every step table; keep DuckDB and its macros. */
export async function reset(ctx: MethodContext): Promise<WorkerResult<'reset'>> {
  await dropAllTables(ctx);
  return {};
}
