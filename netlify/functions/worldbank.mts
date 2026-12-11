// GET /api/worldbank?sample=<id>: the curated World Bank samples as CSV (D7, D16, D19, docs/10).
// Owner: worldbank-api-integrator. Anonymous by design (D19): a per-IP Blobs counter, and a 24 h cache in the
// Blobs store `wb-cache` (key = sample id). The only input is a whitelisted sample id; no URL is ever forwarded.
import { getStore } from '@netlify/blobs';
import type { Config, Context } from '@netlify/functions';
import { checkRateLimit, clientIp } from './_lib/ratelimit.ts';
import type { RateLimitResult } from './_lib/ratelimit.ts';
import { errorResponse, methodNotAllowed, rateLimited, securityHeaders } from './_lib/http.ts';
import {
  WorldBankError,
  SAMPLE_SPECS,
  fetchSampleRows,
  isSampleId,
  toCsv,
} from './_lib/worldbank.ts';
import type { FetchLike, SampleId } from './_lib/worldbank.ts';

export const CACHE_STORE = 'wb-cache';
export const FRESH_MS = 24 * 60 * 60 * 1000;
const PUBLIC_CACHE = 'public, max-age=86400';
const STALE_CACHE = 'public, max-age=300';
const RETRY_BACKOFF_MS = [300, 900] as const;

export interface CacheEntry {
  csv: string;
  fetchedAt: number;
}

export interface CacheStore {
  get(key: string): Promise<CacheEntry | null>;
  set(key: string, entry: CacheEntry): Promise<void>;
}

export interface WorldBankDeps {
  cache: CacheStore;
  fetchImpl: FetchLike;
  now: () => number;
  rateLimit: (ip: string) => Promise<RateLimitResult>;
  sleep: (ms: number) => Promise<void>;
  timeoutMs: number;
  log: (line: Record<string, string | number>) => void;
}

function csvResponse(csv: string, state: 'hit' | 'miss' | 'stale', cacheControl: string): Response {
  return new Response(csv, {
    status: 200,
    headers: securityHeaders({
      cacheControl,
      headers: { 'content-type': 'text/csv; charset=utf-8', 'x-mise-cache': state },
    }),
  });
}

/** The handler, with every side effect injected so the tests can run it without Netlify. */
export function makeWorldBankHandler(deps: WorldBankDeps) {
  return async (req: Request, context?: Pick<Context, 'ip'>): Promise<Response> => {
    if (req.method !== 'GET') return methodNotAllowed(['GET']);

    // Exactly one `sample` parameter; any other parameter is ignored and never used.
    const values = new URL(req.url).searchParams.getAll('sample');
    const id = values.length === 1 ? values[0] : undefined;
    if (!isSampleId(id)) return errorResponse(400, 'unknown_sample');

    const limit = await deps.rateLimit(clientIp(req, context));
    if (!limit.allowed) {
      return limit.reason === 'limited'
        ? rateLimited(limit.retryAfterSeconds)
        : errorResponse(503, 'unavailable');
    }

    const cached = await readCache(deps, id);
    if (cached !== null && deps.now() - cached.fetchedAt < FRESH_MS) {
      return csvResponse(cached.csv, 'hit', PUBLIC_CACHE);
    }

    let csv: string;
    try {
      csv = await fetchCsv(id, deps);
    } catch (e) {
      const code = e instanceof WorldBankError ? e.code : 'unexpected';
      deps.log({ event: 'worldbank_upstream_failed', sample: id, code });
      if (cached !== null) return csvResponse(cached.csv, 'stale', STALE_CACHE);
      return errorResponse(503, 'upstream_unavailable');
    }

    try {
      await deps.cache.set(id, { csv, fetchedAt: deps.now() });
    } catch {
      deps.log({ event: 'worldbank_cache_write_failed', sample: id });
    }
    return csvResponse(csv, 'miss', PUBLIC_CACHE);
  };
}

async function readCache(deps: WorldBankDeps, id: SampleId): Promise<CacheEntry | null> {
  try {
    return await deps.cache.get(id);
  } catch {
    deps.log({ event: 'worldbank_cache_read_failed', sample: id });
    return null; // a cache read error is a miss: the upstream is tried
  }
}

async function fetchCsv(id: SampleId, deps: WorldBankDeps): Promise<string> {
  const spec = SAMPLE_SPECS[id];
  const rows = await fetchSampleRows(spec, {
    fetchImpl: deps.fetchImpl,
    timeoutMs: deps.timeoutMs,
    retries: RETRY_BACKOFF_MS.length,
    backoffMs: RETRY_BACKOFF_MS,
    sleep: deps.sleep,
  });
  return toCsv(rows, spec);
}

/** Production wiring. Built per request: nothing touches Netlify until a request arrives. */
function productionDeps(): WorldBankDeps {
  const store = getStore(CACHE_STORE);
  return {
    cache: {
      async get(key) {
        const hit = await store.getWithMetadata(key, { type: 'text' });
        if (hit === null) return null;
        const fetchedAt = Number(hit.metadata?.fetchedAt);
        return { csv: hit.data, fetchedAt: Number.isFinite(fetchedAt) ? fetchedAt : 0 };
      },
      async set(key, entry) {
        await store.set(key, entry.csv, { metadata: { fetchedAt: entry.fetchedAt } });
      },
    },
    fetchImpl: (url, init) => fetch(url, init),
    now: () => Date.now(),
    rateLimit: (ip) =>
      checkRateLimit({ scope: 'wb', subject: ip, limit: 60, windowSeconds: 60, strict: false }),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    timeoutMs: 10_000,
    log: (line) => console.warn(JSON.stringify(line)),
  };
}

export default async (req: Request, context: Context): Promise<Response> =>
  makeWorldBankHandler(productionDeps())(req, context);

export const config: Config = { path: '/api/worldbank', method: 'GET' };
