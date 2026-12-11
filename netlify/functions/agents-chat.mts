// POST /api/agents/chat (streaming, docs/08 §2 and AC1.2). Owner: agent-console-engineer. Logic: _lib/routes/chat.ts.
// config.rateLimit: Free-plan rule 2 of 2 (rule 1 is /api/insights), per domain + IP.
import type { Config, Context } from '@netlify/functions';
import { productionDeps } from './_lib/deps.ts';
import { errorResponse } from './_lib/http.ts';
import { handleChat } from './_lib/routes/chat.ts';

export default async (req: Request, context: Context): Promise<Response> => {
  try {
    return await handleChat(req, productionDeps(context));
  } catch {
    return errorResponse(503, 'console_unavailable');
  }
};

export const config: Config = {
  path: '/api/agents/chat',
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
