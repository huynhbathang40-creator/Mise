// /api/agents/jobs, /api/agents/jobs/:id, /api/agents/jobs/:id/cancel (docs/08 §3, AC1.2). Owner: agent-console-engineer.
import type { Config, Context } from '@netlify/functions';
import { productionDeps } from './_lib/deps.ts';
import { errorResponse } from './_lib/http.ts';
import { handleJobs } from './_lib/routes/jobs.ts';

export default async (req: Request, context: Context): Promise<Response> => {
  try {
    return await handleJobs(req, productionDeps(context));
  } catch {
    return errorResponse(503, 'console_unavailable');
  }
};

export const config: Config = { path: ['/api/agents/jobs', '/api/agents/jobs/:id', '/api/agents/jobs/:id/cancel'] };
