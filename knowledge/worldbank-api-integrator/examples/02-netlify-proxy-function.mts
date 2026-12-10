// Example 2: the /api/worldbank Netlify Function. Whitelisted samples only (not an open proxy),
// 24 h cache in Netlify Blobs + CDN, retry once, serve stale cache when the API is down.
// Run (self-test with an in-memory store and fake fetch):
//   knowledge/node_modules/.bin/tsx knowledge/worldbank-api-integrator/examples/02-netlify-proxy-function.mts
// Typecheck all TypeScript examples: (cd knowledge && node_modules/.bin/tsc -p .)
import type { Config, Context } from '@netlify/functions';
import { getStore } from '@netlify/blobs';
import { fetchIndicator, toCsv } from './01-fetch-all-pages-to-csv.mjs';

export const SAMPLES: Record<string, { countries: string[]; indicator: string; from: number; to: number }> = {
  'vietnam-population': { countries: ['vn'], indicator: 'SP.POP.TOTL', from: 2000, to: 2024 },
  'asean-gdp': { countries: ['vn', 'th', 'id', 'my', 'ph', 'sg', 'kh', 'la', 'mm', 'bn'], indicator: 'NY.GDP.MKTP.CD', from: 2000, to: 2024 },
};
const TTL_MS = 24 * 60 * 60 * 1000;

interface CacheStore {
  getWithMetadata(key: string): Promise<{ data: string; metadata: Record<string, unknown> } | null>;
  set(key: string, data: string, opts: { metadata: Record<string, unknown> }): Promise<unknown>;
}

export function makeHandler(deps: { store: () => CacheStore; fetchImpl: typeof fetch; now: () => number }) {
  return async (req: Request, _context?: Context): Promise<Response> => {
    const id = new URL(req.url).searchParams.get('sample') ?? '';
    const spec = Object.hasOwn(SAMPLES, id) ? SAMPLES[id] : undefined;
    if (!spec) return Response.json({ error: 'unknown sample' }, { status: 400 });

    const store = deps.store();
    const key = `wb-cache/${id}`;
    const cached = await store.getWithMetadata(key);
    const headers = { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'public, max-age=86400' };
    const fresh = cached && deps.now() - Number(cached.metadata.fetchedAt) < TTL_MS;
    if (cached && fresh) return new Response(cached.data, { headers: { ...headers, 'x-mise-cache': 'hit' } });

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const csv = toCsv(await fetchIndicator(spec, deps.fetchImpl));
        await store.set(key, csv, { metadata: { fetchedAt: deps.now() } });
        return new Response(csv, { headers: { ...headers, 'x-mise-cache': 'miss' } });
      } catch { /* retry once, then fall through */ }
    }
    if (cached) return new Response(cached.data, { headers: { ...headers, 'x-mise-cache': 'stale' } });
    return Response.json({ error: 'World Bank API unavailable, try again later' }, { status: 503 });
  };
}

// Production wiring: Netlify Blobs store + global fetch.
export default makeHandler({ store: () => getStore('wb-cache') as unknown as CacheStore, fetchImpl: fetch, now: Date.now });
export const config: Config = { path: '/api/worldbank', method: 'GET' };

// ---- self-test ----
if (import.meta.url === `file://${process.argv[1]}`) {
  const mem = new Map<string, { data: string; metadata: Record<string, unknown> }>();
  const store: CacheStore = {
    async getWithMetadata(k) { return mem.get(k) ?? null; },
    async set(k, data, { metadata }) { mem.set(k, { data, metadata }); },
  };
  let clock = 0, apiUp = true, apiCalls = 0;
  const page = { page: 1, pages: 1, per_page: 1000, total: 1, lastupdated: '2026-11-11' };
  const row = { indicator: { id: 'SP.POP.TOTL', value: 'Population, total' }, country: { id: 'VN', value: 'Viet Nam' },
                countryiso3code: 'VNM', date: '2022', value: 99680655, unit: '', obs_status: '', decimal: 0 };
  const fakeFetch = (async (url: string) => {
    apiCalls++;
    if (!apiUp) return new Response('down', { status: 503 });
    if (!String(url).startsWith('https://api.worldbank.org/v2/')) throw new Error('unexpected host');
    return Response.json([page, [row]]);
  }) as typeof fetch;
  const handler = makeHandler({ store: () => store, fetchImpl: fakeFetch, now: () => clock });
  const get = (s: string) => handler(new Request(`https://mise.example/api/worldbank?sample=${s}`));

  const r1 = await get('vietnam-population');            // miss -> API
  const r2 = await get('vietnam-population');            // hit  -> no API call
  clock += TTL_MS + 1; apiUp = false;
  const r3 = await get('vietnam-population');            // expired + API down -> stale
  const r4 = await get('https://evil.example');          // not whitelisted
  const r5 = await get('__proto__');                     // prototype key must not pass the whitelist
  const pass = r1.headers.get('x-mise-cache') === 'miss' && r2.headers.get('x-mise-cache') === 'hit'
    && r3.headers.get('x-mise-cache') === 'stale' && r4.status === 400 && r5.status === 400
    && (await r3.text()).includes('Viet Nam,VNM,SP.POP.TOTL,2022,99680655') && apiCalls === 3;
  console.log(JSON.stringify({ pass, statuses: [r1, r2, r3, r4, r5].map(r => [r.status, r.headers.get('x-mise-cache')]), apiCalls }));
  process.exit(pass ? 0 : 1);
}
