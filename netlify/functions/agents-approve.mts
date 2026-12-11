// POST /api/agents/approve: one atomic commit straight to main (D2, D3, ADR 0005). Owner: agent-console-engineer.
// Logic: _lib/routes/approve.ts.
import type { Config, Context } from '@netlify/functions';
import { productionDeps } from './_lib/deps.ts';
import { errorResponse } from './_lib/http.ts';
import { handleApprove } from './_lib/routes/approve.ts';

export default async (req: Request, context: Context): Promise<Response> => {
  try {
    return await handleApprove(req, productionDeps(context));
  } catch {
    return errorResponse(503, 'console_unavailable');
  }
};

export const config: Config = { path: '/api/agents/approve' };
