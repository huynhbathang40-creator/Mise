import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';
import {
  makeWorldBankHandler,
} from '../../../netlify/functions/worldbank.mts';
import type { CacheEntry, WorldBankDeps } from '../../../netlify/functions/worldbank.mts';
import { pageUrl, SAMPLE_SPECS, toCsv } from '../../../netlify/functions/_lib/worldbank.ts';

const T0 = Date.parse('2026-12-11T10:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const VN_URL = 'https://api.worldbank.org/v2/*';
const HEADER = 'country,iso3,indicator,year,value\n';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const meta = (page: number, pages: number) => ({
  page,
  pages,
  per_page: 1000,
  total: 3,
  sourceid: '2',
  lastupdated: '2026-11-11',
});
const row = (iso3: string, country: string, indicator: string, date: string, value: number | null) => ({
  indicator: { id: indicator, value: 'label' },
  country: { id: iso3.slice(0, 2), value: country },
  countryiso3code: iso3,
  date,
  value,
  unit: '',
  obs_status: '',
  decimal: 0,
});

function harness(overrides: Partial<WorldBankDeps> = {}) {
  const mem = new Map<string, CacheEntry>();
  const calls: string[] = [];
  const logs: Record<string, string | number>[] = [];
  const clock = { now: T0 };
  const deps: WorldBankDeps = {
    cache: {
      async get(key) {
        return mem.get(key) ?? null;
      },
      async set(key, entry) {
        mem.set(key, entry);
      },
    },
    fetchImpl: (url, init) => fetch(url, init),
    now: () => clock.now,
    rateLimit: async () => ({ allowed: true, remaining: 59, retryAfterSeconds: 0 }),
    sleep: async () => {},
    timeoutMs: 40,
    log: (line) => logs.push(line),
    ...overrides,
  };
  const handler = makeWorldBankHandler(deps);
  const get = (query: string, init?: RequestInit) =>
    handler(new Request(`https://mise.example/api/worldbank${query}`, init));
  return { get, mem, calls, logs, clock };
}

/** A two-page upstream for Viet Nam: page 1 has two rows, page 2 has one row and one duplicate of page 1. */
function vnPages(calls: string[]) {
  server.use(
    http.get(VN_URL, ({ request }) => {
      calls.push(request.url);
      const page = new URL(request.url).searchParams.get('page');
      if (page === '1')
        return HttpResponse.json([
          meta(1, 2),
          [
            row('VNM', 'Viet Nam', 'SP.POP.TOTL', '2022', 99680655),
            row('VNM', 'Viet Nam', 'SP.URB.TOTL.IN.ZS', '2022', 38.8),
          ],
        ]);
      return HttpResponse.json([
        meta(2, 2),
        [
          row('VNM', 'Viet Nam', 'SP.POP.TOTL', '2022', 99680655), // duplicate across the page boundary
          row('VNM', 'Viet Nam', 'SP.DYN.LE00.IN', '2022', null),
        ],
      ]);
    }),
  );
}

describe('GET /api/worldbank: request handling', () => {
  it('accepts only GET', async () => {
    const h = harness();
    const res = await h.get('?sample=vietnam-population', { method: 'POST' });
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('GET');
  });

  it.each([
    ['no sample', ''],
    ['an arbitrary URL', '?sample=https://evil.example/x'],
    ['a prototype key', '?sample=__proto__'],
    ['a case variant', '?sample=ASEAN-ECONOMY'],
    ['two sample parameters', '?sample=co2-gdp&sample=co2-gdp'],
  ])('refuses %s without calling upstream', async (_label, query) => {
    const calls: string[] = [];
    server.use(http.get(VN_URL, ({ request }) => (calls.push(request.url), HttpResponse.json([meta(1, 1), []]))));
    const h = harness();
    const res = await h.get(query);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'unknown_sample' });
    expect(calls).toEqual([]);
  });

  it('builds the upstream URL from the whitelist only, with source=2 and raw colons', async () => {
    const calls: string[] = [];
    vnPages(calls);
    const h = harness();
    await h.get('?sample=vietnam-population&url=https://evil.example');
    expect(calls[0]).toBe(
      'https://api.worldbank.org/v2/country/vn/indicator/SP.POP.TOTL;SP.URB.TOTL.IN.ZS;SP.DYN.LE00.IN' +
        '?format=json&source=2&date=2000:2024&per_page=1000&page=1',
    );
    expect(calls.every((u) => u.startsWith('https://api.worldbank.org/v2/'))).toBe(true);
  });

  it('keeps every sample URL under the 4,000 character limit', () => {
    for (const spec of Object.values(SAMPLE_SPECS)) expect(pageUrl(spec, 1).length).toBeLessThan(4000);
  });
});

describe('GET /api/worldbank: success, pagination and cache', () => {
  it('follows pages, flattens to CSV, dedupes and sorts deterministically', async () => {
    const calls: string[] = [];
    vnPages(calls);
    const h = harness();
    const res = await h.get('?sample=vietnam-population');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('public, max-age=86400');
    expect(res.headers.get('x-mise-cache')).toBe('miss');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(calls.map((u) => new URL(u).searchParams.get('page'))).toEqual(['1', '2']);
    const csv = await res.text();
    expect(csv).toBe(
      HEADER +
        'Viet Nam,VNM,SP.POP.TOTL,2022,99680655\n' +
        'Viet Nam,VNM,SP.URB.TOTL.IN.ZS,2022,38.8\n' +
        'Viet Nam,VNM,SP.DYN.LE00.IN,2022,\n',
    );
  });

  it('serves the cached copy without calling upstream within 24 h', async () => {
    const calls: string[] = [];
    vnPages(calls);
    const h = harness();
    const first = await h.get('?sample=vietnam-population');
    const body = await first.text();
    h.clock.now = T0 + DAY - 1000;
    const second = await h.get('?sample=vietnam-population');
    expect(second.headers.get('x-mise-cache')).toBe('hit');
    expect(await second.text()).toBe(body);
    expect(calls).toHaveLength(2); // only the first request's two pages
  });

  it('refetches after 24 h when upstream is healthy', async () => {
    const calls: string[] = [];
    vnPages(calls);
    const h = harness();
    await h.get('?sample=vietnam-population');
    h.clock.now = T0 + DAY + 1;
    const res = await h.get('?sample=vietnam-population');
    expect(res.headers.get('x-mise-cache')).toBe('miss');
    expect(calls).toHaveLength(4);
  });

  it('writes CSV, returns it even if the cache write fails, and logs only the sample id', async () => {
    vnPages([]);
    const h = harness({
      cache: {
        get: async () => null,
        set: async () => {
          throw new Error('blobs down');
        },
      },
    });
    const res = await h.get('?sample=vietnam-population');
    expect(res.status).toBe(200);
    expect(h.logs).toEqual([{ event: 'worldbank_cache_write_failed', sample: 'vietnam-population' }]);
  });
});

describe('GET /api/worldbank: upstream failures', () => {
  it('treats an HTTP 200 error payload as a failure, never caches it, and answers 503', async () => {
    server.use(
      http.get(VN_URL, () =>
        HttpResponse.json([{ message: [{ id: '120', key: 'Invalid value', value: 'Invalid value' }] }]),
      ),
    );
    const h = harness();
    const res = await h.get('?sample=vietnam-population');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'upstream_unavailable' });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(h.mem.size).toBe(0);
    expect(h.logs[0]).toEqual({ event: 'worldbank_upstream_failed', sample: 'vietnam-population', code: 'api_120' });
  });

  it('retries a 5xx twice (three attempts in all), then answers 503 when nothing is cached', async () => {
    const calls: string[] = [];
    server.use(http.get(VN_URL, ({ request }) => (calls.push(request.url), new HttpResponse('down', { status: 503 }))));
    const h = harness();
    const res = await h.get('?sample=vietnam-population');
    expect(res.status).toBe(503);
    expect(calls).toHaveLength(3);
  });

  it('recovers when a retry succeeds', async () => {
    let n = 0;
    server.use(
      http.get(VN_URL, () => {
        n++;
        if (n === 1) return new HttpResponse('down', { status: 500 });
        return HttpResponse.json([meta(1, 1), [row('VNM', 'Viet Nam', 'SP.POP.TOTL', '2022', 1)]]);
      }),
    );
    const h = harness();
    const res = await h.get('?sample=vietnam-population');
    expect(res.headers.get('x-mise-cache')).toBe('miss');
    expect(n).toBe(2);
  });

  it('times out a hung upstream and falls back to stale cache', async () => {
    const h = harness({ timeoutMs: 20 });
    vnPages([]);
    await h.get('?sample=vietnam-population');
    h.clock.now = T0 + 2 * DAY;
    server.use(
      http.get(VN_URL, async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return HttpResponse.json([meta(1, 1), []]);
      }),
    );
    const res = await h.get('?sample=vietnam-population');
    expect(res.status).toBe(200);
    expect(res.headers.get('x-mise-cache')).toBe('stale');
    expect(res.headers.get('cache-control')).toBe('public, max-age=300');
    expect(h.logs.at(-1)).toMatchObject({ event: 'worldbank_upstream_failed', code: 'timeout' });
  });

  it('serves the stale copy when every upstream attempt fails', async () => {
    vnPages([]);
    const h = harness();
    const fresh = await (await h.get('?sample=vietnam-population')).text();
    h.clock.now = T0 + 3 * DAY;
    server.use(http.get(VN_URL, () => new HttpResponse('down', { status: 500 })));
    const res = await h.get('?sample=vietnam-population');
    expect(res.headers.get('x-mise-cache')).toBe('stale');
    expect(await res.text()).toBe(fresh);
  });

  it('rejects a body that does not match the schema, without partial output', async () => {
    server.use(http.get(VN_URL, () => HttpResponse.json([meta(1, 1), [{ indicator: { id: 'X' }, value: 'abc' }]])));
    const h = harness();
    const res = await h.get('?sample=vietnam-population');
    expect(res.status).toBe(503);
    expect(h.logs[0]).toMatchObject({ code: 'bad_shape' });
  });

  it('refuses an empty answer rather than caching a header-only file for 24 h', async () => {
    server.use(http.get(VN_URL, () => HttpResponse.json([meta(1, 1), null])));
    const h = harness();
    const res = await h.get('?sample=vietnam-population');
    expect(res.status).toBe(503);
    expect(h.logs[0]).toMatchObject({ code: 'no_rows' });
  });
});

describe('GET /api/worldbank: limits and storage failures', () => {
  it('answers 429 with Retry-After when the per-IP limit is hit, without touching upstream', async () => {
    const calls: string[] = [];
    vnPages(calls);
    const h = harness({
      rateLimit: async () => ({ allowed: false, remaining: 0, retryAfterSeconds: 42, reason: 'limited' }),
    });
    const res = await h.get('?sample=vietnam-population');
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('42');
    expect(calls).toEqual([]);
  });

  it('answers 503 when the rate-limit store is unavailable', async () => {
    const h = harness({
      rateLimit: async () => ({ allowed: false, remaining: 0, retryAfterSeconds: 60, reason: 'unavailable' }),
    });
    expect((await h.get('?sample=vietnam-population')).status).toBe(503);
  });

  it('treats a cache read error as a miss and still answers from upstream', async () => {
    vnPages([]);
    const h = harness({
      cache: {
        get: async () => {
          throw new Error('blobs down');
        },
        set: async () => {},
      },
    });
    const res = await h.get('?sample=vietnam-population');
    expect(res.headers.get('x-mise-cache')).toBe('miss');
    expect(h.logs[0]).toEqual({ event: 'worldbank_cache_read_failed', sample: 'vietnam-population' });
  });
});

describe('toCsv (pure)', () => {
  it('quotes commas and quotes in country names and keeps null as an empty cell', () => {
    const spec = { countries: ['vn'], indicators: ['SP.POP.TOTL'], from: 2000, to: 2024 };
    const csv = toCsv(
      [
        { ...row('VNM', 'Viet "Nam", SRV', 'SP.POP.TOTL', '2022', null), countryiso3code: 'VNM' },
      ],
      spec,
    );
    expect(csv).toBe(`${HEADER}"Viet ""Nam"", SRV",VNM,SP.POP.TOTL,2022,\n`);
  });
});
