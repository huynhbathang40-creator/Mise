// GET /api/agents/list (docs/08 AC1.2). Owner: agent-console-engineer. Logic: _lib/routes/list.ts.
import type { Config, Context } from '@netlify/functions';
import { productionDeps } from './_lib/deps.ts';
import { errorResponse } from './_lib/http.ts';
import { handleList } from './_lib/routes/list.ts';

export default async (req: Request, context: Context): Promise<Response> => {
  try {
    return await handleList(req, productionDeps(context));
  } catch {
    return errorResponse(503, 'console_unavailable');
  }
};

export const config: Config = { path: '/api/agents/list' };
