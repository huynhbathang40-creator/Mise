import type { WorkerParams, WorkerResult } from '../../contracts/worker.ts';
import { buildProfile } from '../profile/profile.ts';
import type { MethodContext } from '../session.ts';
import { dropStepTable, ensureStep, requireLoaded } from '../recipe/tables.ts';

export async function profile(ctx: MethodContext, p: WorkerParams<'profile'>): Promise<WorkerResult<'profile'>> {
  requireLoaded(ctx);
  const k = p.step ?? ctx.session.current;
  const cached = ctx.session.profiles.get(k);
  if (cached) return cached;
  const wasThere = Boolean(ctx.session.steps[k]?.table);
  await ensureStep(ctx, k);
  try {
    const result = await buildProfile(ctx, k);
    ctx.session.profiles.set(k, result);
    return result;
  } finally {
    if (!wasThere && k !== ctx.session.current) await dropStepTable(ctx, k);
  }
}
