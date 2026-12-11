// Same-origin client for /api/worldbank (D7, D16, docs/10). Owner: worldbank-api-integrator.
// The only input is a sample id from the list below; the Function checks it again (no open proxy).
// Never attaches the Supabase token. Every sample shows the attribution "Source: World Bank, World Development
// Indicators, CC BY 4.0" (locale key samples.attribution). Indicator names are the WDI English titles.

export const SAMPLE_IDS = [
  'asean-economy',
  'vietnam-population',
  'internet-mobile',
  'co2-gdp',
] as const;
export type SampleId = (typeof SAMPLE_IDS)[number];

export interface SampleIndicator {
  readonly code: string;
  readonly name: string;
}

export const SAMPLE_CARDS = [
  {
    id: 'asean-economy',
    titleKey: 'samples.asean-economy.title',
    descKey: 'samples.asean-economy.desc',
    indicators: [
      { code: 'NY.GDP.MKTP.CD', name: 'GDP (current US$)' },
      { code: 'NY.GDP.PCAP.CD', name: 'GDP per capita (current US$)' },
      { code: 'NY.GDP.MKTP.KD.ZG', name: 'GDP growth (annual %)' },
    ],
  },
  {
    id: 'vietnam-population',
    titleKey: 'samples.vietnam-population.title',
    descKey: 'samples.vietnam-population.desc',
    indicators: [
      { code: 'SP.POP.TOTL', name: 'Population, total' },
      { code: 'SP.URB.TOTL.IN.ZS', name: 'Urban population (% of total population)' },
      { code: 'SP.DYN.LE00.IN', name: 'Life expectancy at birth, total (years)' },
    ],
  },
  {
    id: 'internet-mobile',
    titleKey: 'samples.internet-mobile.title',
    descKey: 'samples.internet-mobile.desc',
    indicators: [
      { code: 'IT.NET.USER.ZS', name: 'Individuals using the Internet (% of population)' },
      { code: 'IT.CEL.SETS.P2', name: 'Mobile cellular subscriptions (per 100 people)' },
    ],
  },
  {
    id: 'co2-gdp',
    titleKey: 'samples.co2-gdp.title',
    descKey: 'samples.co2-gdp.desc',
    indicators: [
      { code: 'EN.ATM.CO2E.PC', name: 'CO2 emissions (metric tons per capita)' },
      { code: 'NY.GDP.PCAP.CD', name: 'GDP per capita (current US$)' },
    ],
  },
] as const satisfies readonly {
  id: SampleId;
  titleKey: string;
  descKey: string;
  indicators: readonly SampleIndicator[];
}[];

/** The offline demo: a messy CSV shipped in public/samples/ (precached by the service worker, no network). */
export const DEMO_FILE = {
  name: 'sales-messy-demo.csv',
  url: '/samples/sales-messy-demo.csv',
  titleKey: 'samples.demo.title',
  descKey: 'samples.demo.desc',
} as const;

export const CSV_HEADER = 'country,iso3,indicator,year,value';
const MAX_CSV_CHARS = 6 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type SampleResult =
  | { ok: true; csv: string; cache: 'hit' | 'miss' | 'stale' }
  | { ok: false; reason: 'rate_limited' | 'unavailable' | 'invalid' };

export function isSampleId(value: string): value is SampleId {
  return (SAMPLE_IDS as readonly string[]).includes(value);
}

export function sampleUrl(id: SampleId): string {
  return `/api/worldbank?sample=${encodeURIComponent(id)}`;
}

/** Load one curated sample as CSV text. The engine ingests it like a user file. Never throws. */
export async function loadSample(
  id: string,
  fetchImpl: FetchLike = (url, init) => fetch(url, init),
): Promise<SampleResult> {
  if (!isSampleId(id)) return { ok: false, reason: 'invalid' };
  let res: Response;
  try {
    res = await fetchImpl(sampleUrl(id), {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: 'text/csv' },
    });
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
  if (res.status === 429) return { ok: false, reason: 'rate_limited' };
  if (!res.ok) return { ok: false, reason: 'unavailable' };
  let csv: string;
  try {
    csv = await res.text();
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
  if (csv.length > MAX_CSV_CHARS || !csv.startsWith(`${CSV_HEADER}\n`))
    return { ok: false, reason: 'invalid' };
  const state = res.headers.get('x-mise-cache');
  return { ok: true, csv, cache: state === 'hit' || state === 'stale' ? state : 'miss' };
}
