// STUB. Owner: insight-writer (build contract §3). Facts SQL over the current step table; numbers come from DuckDB.
// Replace the body; keep the signature.
import type { WorkerParams, WorkerResult } from '../../contracts/worker.ts';
import { NotImplementedError } from '../errors.ts';
import type { MethodContext } from '../session.ts';

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- stub: the owner fills this in and uses ctx and params
export async function insightFacts(_ctx: MethodContext, _p: WorkerParams<'insightFacts'>): Promise<WorkerResult<'insightFacts'>> {
  throw new NotImplementedError('insightFacts', 'insight-writer');
}
