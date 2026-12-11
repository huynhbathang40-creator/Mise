// A Netlify Function written to the Functions API reference (docs.netlify.com/build/functions/api,
// retrieved 2026-12-10), type-checked against @netlify/functions 7 and run in-process.
// Shows: custom path + method + code-based rateLimit in `config` (rate limits CANNOT go in
// netlify.toml), secrets read only on the server, and security headers set BY THE FUNCTION,
// because netlify.toml/_headers custom headers are NOT applied to function responses.
// Run: (cd knowledge && node_modules/.bin/tsc -p . && node_modules/.bin/tsx netlify-engineer/examples/02-function-config-and-headers.mts)
import type { Config, Context } from '@netlify/functions';

const SECURITY_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
} as const;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: SECURITY_HEADERS });

// Netlify exposes env vars to functions via Netlify.env.get (runtime global) and process.env.
declare const Netlify: { env: { get(name: string): string | undefined } } | undefined;
const env = (k: string) => (typeof Netlify !== 'undefined' ? Netlify.env.get(k) : undefined) ?? process.env[k];

export function makeHandler(deps: { callModel: (key: string, body: unknown) => Promise<string> }) {
  return async (req: Request, context: Context): Promise<Response> => {
    if (req.headers.get('content-type')?.split(';')[0] !== 'application/json') return json(415, { error: 'json only' });
    const len = Number(req.headers.get('content-length') ?? '0');
    if (len > 64 * 1024) return json(413, { error: 'aggregates only; payload too large' }); // 6 MB is the platform cap
    const key = env('ANTHROPIC_INSIGHTS_KEY');                                // D15: never ANTHROPIC_API_KEY
    if (!key) return json(500, { error: 'server not configured' });          // never echo env names/values
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') return json(400, { error: 'bad json' });
    const text = await deps.callModel(key, body);
    return json(200, { text, requestId: context.requestId });
  };
}

export default makeHandler({ callModel: async () => { throw new Error('wire the Claude client here'); } });

export const config: Config = {
  path: '/api/insights',
  method: 'POST',
  // Free plan: only 2 code-based rate-limit rules per project, aggregated per domain & IP.
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};

// ---- run it in-process -------------------------------------------------------------------
const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  process.env.ANTHROPIC_INSIGHTS_KEY = 'sk-test-not-real';
  let seenKey = '';
  const handler = makeHandler({ callModel: async (k) => { seenKey = k; return 'Revenue rose {pct_change} in {period}.'; } });
  const ctx = { requestId: 'req_test' } as unknown as Context;
  const post = (body: string, type = 'application/json') =>
    handler(new Request('http://x/api/insights', { method: 'POST', body, headers: { 'content-type': type, 'content-length': String(body.length) } }), ctx);

  const ok = await post(JSON.stringify({ schema: [], aggregates: {} }));
  const okBody = await ok.json();
  const wrongType = await post('a=1', 'application/x-www-form-urlencoded');
  const big = await post(JSON.stringify({ rows: 'x'.repeat(70_000) }));
  const bad = await post('{nope');
  const out = {
    ok: ok.status, okBody, headers: Object.fromEntries(ok.headers),
    wrongType: wrongType.status, big: big.status, bad: bad.status,
    keyReachedServerOnly: seenKey === 'sk-test-not-real' && !JSON.stringify(okBody).includes('sk-'),
    config,
  };
  const pass = out.ok === 200 && out.wrongType === 415 && out.big === 413 && out.bad === 400
    && out.headers['cache-control'] === 'no-store' && out.headers['x-content-type-options'] === 'nosniff'
    && out.keyReachedServerOnly && config.path === '/api/insights';
  console.log(JSON.stringify({ ...out, pass }, null, 2));
  if (!pass) process.exit(1);
}
