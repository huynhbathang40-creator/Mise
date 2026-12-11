// STUB. Owner: dataviz-designer (build contract §3). `DashboardSpec` in, chart-ready aggregates out, from
// `ctx.session.steps[ctx.session.current].table`. Replace the body; keep the signature.
import type { WorkerParams, WorkerResult } from '../../contracts/worker.ts';
import { NotImplementedError } from '../errors.ts';
import type { MethodContext } from '../session.ts';

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- stub: the owner fills this in and uses ctx and params
export async function aggregate(_ctx: MethodContext, _p: WorkerParams<'aggregate'>): Promise<WorkerResult<'aggregate'>> {
  throw new NotImplementedError('aggregate', 'dataviz-designer');
}
