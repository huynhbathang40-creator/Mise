// World Bank sample proxy: whitelist, URL building, response validation and CSV flattening (docs/10, D7, D16).
// Owner: worldbank-api-integrator. Pure apart from the injected fetch: no Blobs here (the Function owns the cache).
// The request never contributes a URL or a parameter: the only input is a whitelisted sample id (no open proxy).
import { z } from 'zod';

export const WB_BASE = 'https://api.worldbank.org/v2';
export const CSV_HEADER = 'country,iso3,indicator,year,value';
export const MAX_PAGES = 20;
export const MAX_CSV_BYTES = 6 * 1024 * 1024;
export const MAX_URL_CHARS = 4000;

/** The four curated samples. Adding one needs a matching entry in src/app/api/worldbank.ts (a test checks both). */
export const SAMPLE_IDS = ['asean-economy', 'vietnam-population', 'internet-mobile', 'co2-gdp'] as const;
export type SampleId = (typeof SAMPLE_IDS)[number];

const ASEAN = ['vn', 'th', 'id', 'my', 'ph', 'sg', 'kh', 'la', 'mm', 'bn'] as const;

export interface SampleSpec {
  readonly countries: readonly string[];
  readonly indicators: readonly string[];
  readonly from: number;
  readonly to: number;
}

const RANGE = { from: 2000, to: 2024 } as const;

export const SAMPLE_SPECS: Readonly<Record<SampleId, SampleSpec>> = {
  'asean-economy': { countries: ASEAN, indicators: ['NY.GDP.MKTP.CD', 'NY.GDP.PCAP.CD', 'NY.GDP.MKTP.KD.ZG'], ...RANGE },
  'vietnam-population': { countries: ['vn'], indicators: ['SP.POP.TOTL', 'SP.URB.TOTL.IN.ZS', 'SP.DYN.LE00.IN'], ...RANGE },
  'internet-mobile': { countries: ASEAN, indicators: ['IT.NET.USER.ZS', 'IT.CEL.SETS.P2'], ...RANGE },
  // EN.ATM.CO2E.PC = "CO2 emissions (metric tons per capita)". The live API was not reachable from the build sandbox,
  // so QA must confirm the code and the year range against api.worldbank.org before this sample ships.
  'co2-gdp': { countries: ASEAN, indicators: ['EN.ATM.CO2E.PC', 'NY.GDP.PCAP.CD'], ...RANGE },
};

/** Exact membership test. An `includes` check, never an object lookup, so `__proto__` and friends cannot pass. */
export function isSampleId(value: string | null | undefined): value is SampleId {
  return typeof value === 'string' && (SAMPLE_IDS as readonly string[]).includes(value);
}

/** One upstream page. `source=2` (WDI) is always sent: several indicators per request need it (docs/10). */
export function pageUrl(spec: SampleSpec, page: number): string {
  // Colons stay raw: the documented form is `date=2000:2024`.
  const url =
    `${WB_BASE}/country/${spec.countries.join(';')}/indicator/${spec.indicators.join(';')}` +
    `?format=json&source=2&date=${spec.from}:${spec.to}&per_page=1000&page=${page}`;
  if (url.length > MAX_URL_CHARS) throw new RangeError('sample URL exceeds the documented limit');
  return url;
}

export class WorldBankError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  constructor(code: string, retryable: boolean) {
    super(code); // the code only: never a value from the response, never a URL
    this.name = 'WorldBankError';
    this.code = code;
    this.retryable = retryable;
  }
}

/** Error ids the API documents as temporary (105 service unavailable, 199 unexpected error). */
const RETRYABLE_API_IDS = new Set(['105', '199']);

const MetaSchema = z.object({
  page: z.number().int().min(1),
  pages: z.number().int().min(0),
  total: z.number().int().min(0),
});
const RowSchema = z.object({
  indicator: z.object({ id: z.string().min(1).max(40) }),
  country: z.object({ id: z.string().max(10), value: z.string().max(120) }),
  countryiso3code: z.string().max(3),
  date: z.string().regex(/^\d{4}$/),
  value: z.number().nullable(), // null = a missing observation (kept: it feeds the Health Score)
});
const PageSchema = z.tuple([MetaSchema, z.array(RowSchema).nullable()]);

export type WbRow = z.infer<typeof RowSchema>;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Validate one page body. The API can answer HTTP 200 with an error payload, so the error shape is checked first,
 * whatever the status. Throws `WorldBankError` for every failure; never returns partial data.
 */
export function parsePage(body: unknown): { pages: number; rows: WbRow[] } {
  if (Array.isArray(body) && body.length > 0 && isRecord(body[0]) && 'message' in body[0]) {
    const messages = body[0].message;
    const first = Array.isArray(messages) ? (messages[0] as unknown) : undefined;
    const id = isRecord(first) && typeof first.id === 'string' ? first.id.slice(0, 10) : 'unknown';
    return failApi(id);
  }
  const parsed = PageSchema.safeParse(body);
  if (!parsed.success) throw new WorldBankError('bad_shape', false);
  const [meta, rows] = parsed.data;
  if (meta.pages > MAX_PAGES) throw new WorldBankError('too_many_pages', false);
  return { pages: meta.pages, rows: rows ?? [] };
}

function failApi(id: string): never {
  throw new WorldBankError(`api_${id}`, RETRYABLE_API_IDS.has(id));
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface FetchOptions {
  fetchImpl: FetchLike;
  timeoutMs: number;
  /** Retries after the first attempt, for 5xx, network errors and timeouts only. */
  retries: number;
  backoffMs: readonly number[];
  sleep: (ms: number) => Promise<void>;
}

function asWorldBankError(e: unknown): WorldBankError {
  if (e instanceof WorldBankError) return e;
  const name = e instanceof Error ? e.name : '';
  return new WorldBankError(name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network', true);
}

async function fetchPage(url: string, opts: FetchOptions): Promise<{ pages: number; rows: WbRow[] }> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await opts.fetchImpl(url, {
        signal: AbortSignal.timeout(opts.timeoutMs),
        redirect: 'error', // a redirect could leave the whitelisted host
        headers: { accept: 'application/json' },
      });
      if (res.status >= 500) throw new WorldBankError(`http_${res.status}`, true);
      if (res.status >= 400) throw new WorldBankError(`http_${res.status}`, false);
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        throw new WorldBankError('bad_json', false);
      }
      return parsePage(body);
    } catch (e) {
      const err = asWorldBankError(e);
      if (!err.retryable || attempt >= opts.retries) throw err;
      await opts.sleep(opts.backoffMs[attempt] ?? opts.backoffMs[opts.backoffMs.length - 1] ?? 1000);
    }
  }
}

/** Follow `pages` (capped) and collect every row of one sample. */
export async function fetchSampleRows(spec: SampleSpec, opts: FetchOptions): Promise<WbRow[]> {
  const out: WbRow[] = [];
  let pages = 1;
  for (let page = 1; page <= pages; page++) {
    const got = await fetchPage(pageUrl(spec, page), opts);
    pages = Math.max(1, got.pages);
    out.push(...got.rows);
  }
  return out;
}

const cell = (v: string): string => (/[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);

/**
 * Flatten to `country,iso3,indicator,year,value`. Deterministic: sorted by iso3, then the indicator order of the
 * spec, then year, so the cached bytes never depend on the API's row order. Duplicate (iso3, indicator, year)
 * rows are dropped. A sample with no rows is an error, so an empty upstream answer is never cached for 24 h.
 */
export function toCsv(rows: readonly WbRow[], spec: SampleSpec): string {
  const order = new Map(spec.indicators.map((code, i) => [code, i] as const));
  const seen = new Set<string>();
  const kept: WbRow[] = [];
  for (const r of rows) {
    if (!order.has(r.indicator.id)) continue; // not in the whitelist: never published
    const key = `${r.countryiso3code}|${r.indicator.id}|${r.date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(r);
  }
  if (kept.length === 0) throw new WorldBankError('no_rows', false);
  const idx = (r: WbRow) => order.get(r.indicator.id) ?? 0;
  kept.sort(
    (a, b) =>
      (a.countryiso3code < b.countryiso3code ? -1 : a.countryiso3code > b.countryiso3code ? 1 : 0) ||
      idx(a) - idx(b) ||
      (a.date < b.date ? -1 : a.date > b.date ? 1 : 0),
  );
  const lines = [CSV_HEADER];
  for (const r of kept) {
    lines.push(
      [
        cell(r.country.value),
        cell(r.countryiso3code),
        cell(r.indicator.id),
        r.date,
        r.value === null ? '' : String(r.value),
      ].join(','),
    );
  }
  const text = lines.join('\n') + '\n';
  if (new TextEncoder().encode(text).byteLength > MAX_CSV_BYTES) throw new WorldBankError('too_large', false);
  return text;
}
