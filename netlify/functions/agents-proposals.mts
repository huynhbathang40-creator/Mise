// /api/agents/proposals, /api/agents/proposals/:id, /api/agents/proposals/:id/reject (docs/08 AC1.2).
// Owner: agent-console-engineer. Logic: _lib/routes/proposals.ts.
import type { Config, Context } from '@netlify/functions';
import { productionDeps } from './_lib/deps.ts';
import { errorResponse } from './_lib/http.ts';
import { handleProposals } from './_lib/routes/proposals.ts';

export default async (req: Request, context: Context): Promise<Response> => {
  try {
    return await handleProposals(req, productionDeps(context));
  } catch {
    return errorResponse(503, 'console_unavailable');
  }
};

export const config: Config = {
  path: ['/api/agents/proposals', '/api/agents/proposals/:id', '/api/agents/proposals/:id/reject'],
};
