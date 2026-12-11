import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { SAMPLE_IDS as FN_IDS, SAMPLE_SPECS } from '../../../netlify/functions/_lib/worldbank.ts';
import { SAMPLE_CARDS, DEMO_FILE, loadSample, sampleUrl } from '../../../src/app/api/worldbank.ts';
import en from '../../../src/locales/en/samples.json';
import viMsg from '../../../src/locales/vi/samples.json';

const CSV_HEADER = 'country,iso3,indicator,year,value';

describe('sample whitelist parity (app and Function)', () => {
  it('lists the same four samples on both sides, in the same order', () => {
    expect(SAMPLE_CARDS.map((c) => c.id)).toEqual([...FN_IDS]);
    expect(FN_IDS).toEqual(['asean-economy', 'vietnam-population', 'internet-mobile', 'co2-gdp']);
  });

  it('shows exactly the indicator codes the Function fetches', () => {
    for (const card of SAMPLE_CARDS) {
      expect(card.indicators.map((i) => i.code)).toEqual([...SAMPLE_SPECS[card.id].indicators]);
    }
  });

  it('has a non-empty English name for every indicator', () => {
    for (const card of SAMPLE_CARDS) for (const i of card.indicators) expect(i.name.length).toBeGreaterThan(3);
  });
});

describe('locale keys', () => {
  const keysUsed = [
    DEMO_FILE.titleKey,
    DEMO_FILE.descKey,
    ...SAMPLE_CARDS.flatMap((c) => [c.titleKey, c.descKey]),
    'samples.attribution',
    'samples.error',
    'samples.rateLimited',
    'samples.cache.stale',
    'samples.load',
    'samples.loading',
    'samples.indicators',
    'samples.heading',
    'samples.intro',
  ];

  it('has every key used by the cards in both en and vi', () => {
    for (const key of keysUsed) {
      expect(en, key).toHaveProperty([key]);
      expect(viMsg, key).toHaveProperty([key]);
    }
  });

  it('has the same key set in en and vi', () => {
    expect(Object.keys(viMsg).sort()).toEqual(Object.keys(en).sort());
  });

  it('keeps the CC BY 4.0 attribution in both languages', () => {
    expect(en['samples.attribution']).toBe('Source: World Bank, World Development Indicators, CC BY 4.0');
    expect(viMsg['samples.attribution']).toContain('CC BY 4.0');
  });
});

describe('offline demo file (public/samples/sales-messy-demo.csv)', () => {
  const text = readFileSync(new URL('../../../public/samples/sales-messy-demo.csv', import.meta.url), 'utf8');
  const lines = text.trimEnd().split('\n');
  const body = lines.slice(1);

  it('is served at the URL the card uses and has 16 data rows', () => {
    expect(DEMO_FILE.url).toBe('/samples/sales-messy-demo.csv');
    expect(body).toHaveLength(16);
  });

  it('is messy on purpose: three date formats, thousands separators, duplicates, blanks, padding', () => {
    expect(text).toContain('2026-11-01');
    expect(text).toContain('05/11/2026');
    expect(text).toContain('Nov 4 2026');
    expect(text).toMatch(/"1,240\.00"/);
    expect(text).toContain(' An ');
    expect(body.filter((l) => l.startsWith('1002,'))).toHaveLength(2);
    expect(body.filter((l) => l.startsWith('1007,'))).toHaveLength(2);
    expect(body.some((l) => l.split(',')[2] === '')).toBe(true); // order 1013 has no Customer
    expect(body.some((l) => /,\s*$/.test(l))).toBe(true); // order 1005 has an empty Amount
  });

  it('has the header row of the interview 02 file', () => {
    expect(lines[0]).toBe('Order ID,Order Date,Customer,Region,Product,Quantity,Amount');
  });
});

describe('loadSample (same-origin client)', () => {
  const csv = `${CSV_HEADER}\nViet Nam,VNM,SP.POP.TOTL,2022,99680655\n`;
  const ok = (headers: Record<string, string> = {}) =>
    new Response(csv, { status: 200, headers: { 'content-type': 'text/csv', ...headers } });

  it('builds a same-origin URL from the id and returns the CSV with the cache state', async () => {
    const fetchImpl = vi.fn<(url: string) => Promise<Response>>(async () => ok({ 'x-mise-cache': 'hit' }));
    const res = await loadSample('vietnam-population', fetchImpl);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/worldbank?sample=vietnam-population');
    expect(res).toEqual({ ok: true, csv, cache: 'hit' });
  });

  it('never calls the network for an id outside the list', async () => {
    const fetchImpl = vi.fn<(url: string) => Promise<Response>>(async () => ok());
    expect(await loadSample('https://evil.example', fetchImpl)).toEqual({ ok: false, reason: 'invalid' });
    expect(await loadSample('__proto__', fetchImpl)).toEqual({ ok: false, reason: 'invalid' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('maps 429 to rate_limited and 5xx or a network error to unavailable', async () => {
    expect(await loadSample('co2-gdp', async () => new Response('', { status: 429 }))).toEqual({
      ok: false,
      reason: 'rate_limited',
    });
    expect(await loadSample('co2-gdp', async () => new Response('', { status: 503 }))).toEqual({
      ok: false,
      reason: 'unavailable',
    });
    expect(
      await loadSample('co2-gdp', async () => {
        throw new TypeError('offline');
      }),
    ).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('rejects a body that is not our CSV (a wrong header means something else answered)', async () => {
    const res = await loadSample('co2-gdp', async () => new Response('<html>oops</html>', { status: 200 }));
    expect(res).toEqual({ ok: false, reason: 'invalid' });
  });

  it('marks a stale answer as stale', async () => {
    const res = await loadSample('internet-mobile', async () => ok({ 'x-mise-cache': 'stale' }));
    expect(res).toMatchObject({ ok: true, cache: 'stale' });
  });

  it('builds the URL with encodeURIComponent on a whitelisted id', () => {
    expect(sampleUrl('asean-economy')).toBe('/api/worldbank?sample=asean-economy');
  });
});
