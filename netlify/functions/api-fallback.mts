// Unknown /api/* paths answer with a JSON 404, never the app shell or an HTML page (docs/07 "Routes").
// Why a Function and not a `[[redirects]]` rule: a forced `/api/*` redirect in netlify.toml matched before the Functions' own
// `config.path` routes in production and answered 404 for every real endpoint (has_function_invocation=false). Netlify's docs do
// not state how redirects rank against Function paths, so nothing here overlaps: `excludedPath` (documented, "carve exceptions
// out of a path pattern") lists every other Function's path, and tests/build/function-paths.test.ts keeps that list equal to them.
// Function responses get no netlify.toml headers, so nosniff, no-store and JSON are set here (via _lib/http.ts).
import type { Config } from '@netlify/functions';
import { errorResponse } from './_lib/http.ts';

export default async (): Promise<Response> => errorResponse(404, 'not_found');

export const config: Config = {
  path: '/api/*',
  // One entry per path of every other Function (a path array in a Function = one entry each). Keep in step with their `config.path`.
  excludedPath: [
    '/api/insights',
    '/api/worldbank',
    '/api/agents/list',
    '/api/agents/chat',
    '/api/agents/approve',
    '/api/agents/jobs',
    '/api/agents/jobs/:id',
    '/api/agents/jobs/:id/cancel',
    '/api/agents/proposals',
    '/api/agents/proposals/:id',
    '/api/agents/proposals/:id/reject',
  ],
};
