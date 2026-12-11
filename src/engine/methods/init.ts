import type { WorkerResult } from '../../contracts/worker.ts';
import { WORKER_API_VERSION } from '../../contracts/worker.ts';
import type { MethodContext } from '../session.ts';

/** The handler opens DuckDB and installs the macros before any method runs; `init` reports the versions. */
export async function init(ctx: MethodContext): Promise<WorkerResult<'init'>> {
  return { api_version: WORKER_API_VERSION, duckdb_version: await ctx.db.version() };
}
