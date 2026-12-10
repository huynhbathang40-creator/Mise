// Example 1: fetch every page of a World Bank indicator query, detect error bodies (even with HTTP 200),
// and flatten to the CSV shape Mise's engine loads: country,iso3,indicator,year,value
// Run: node knowledge/worldbank-api-integrator/examples/01-fetch-all-pages-to-csv.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const here = p => fileURLToPath(new URL(p, import.meta.url));

export class WorldBankError extends Error {}

export function buildUrl({ countries, indicator, from, to, page, perPage = 1000 }) {
  if (!/^[A-Z0-9.]+$/i.test(indicator)) throw new Error('bad indicator code');
  if (!countries.every(c => /^[a-z]{2,3}$/i.test(c))) throw new Error('bad country code');
  const u = new URL(`https://api.worldbank.org/v2/country/${countries.join(';')}/indicator/${indicator}`);
  u.search = new URLSearchParams({ format: 'json', date: `${from}:${to}`, per_page: String(perPage), page: String(page) });
  return u.toString();
}

export function parsePage(body) {
  if (!Array.isArray(body) || body.length === 0) throw new WorldBankError('unexpected shape');
  if (body[0] && body[0].message) {                                  // documented error shape, any HTTP status
    const m = body[0].message[0] || {};
    throw new WorldBankError(`World Bank error ${m.id}: ${m.value || m.key}`);
  }
  const [meta, rows] = body;
  return { pages: Number(meta.pages), rows: rows || [] };           // rows is null when there is no data
}

export async function fetchIndicator(q, fetchImpl = fetch) {
  const out = [];
  let page = 1, pages = 1;
  do {
    const res = await fetchImpl(buildUrl({ ...q, page }));
    if (!res.ok && res.status >= 500) throw new WorldBankError(`HTTP ${res.status}`);  // caller retries / serves stale
    const parsed = parsePage(await res.json());
    pages = parsed.pages;
    out.push(...parsed.rows);
    page++;
  } while (page <= pages && page <= 50);                              // hard cap: never loop forever
  return out;
}

const csvCell = v => v === null || v === undefined ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v);
export function toCsv(rows) {
  const lines = ['country,iso3,indicator,year,value'];
  for (const r of rows) lines.push([r.country.value, r.countryiso3code, r.indicator.id, r.date, r.value].map(csvCell).join(','));
  return lines.join('\n') + '\n';
}

// ---- self-test with fixtures (page 1 is a real captured response) ----
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fixtures = { 1: 'fixtures/sp-pop-totl-vn-th-page1.json', 2: 'fixtures/sp-pop-totl-vn-th-page2.json' };
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(url);
    const page = new URL(url).searchParams.get('page');
    return { ok: true, status: 200, json: async () => JSON.parse(readFileSync(here(fixtures[page]), 'utf8')) };
  };
  const rows = await fetchIndicator({ countries: ['vn', 'th'], indicator: 'SP.POP.TOTL', from: 2021, to: 2022 }, fakeFetch);
  const csv = toCsv(rows);
  let errorCaught = '';
  try { parsePage(JSON.parse(readFileSync(here('fixtures/error-120.json'), 'utf8'))); } catch (e) { errorCaught = e.message; }
  let badInput = false;
  try { buildUrl({ countries: ['vn/../x'], indicator: 'SP.POP.TOTL', from: 1, to: 2, page: 1 }); } catch { badInput = true; }
  const pass = calls.length === 2 && rows.length === 4 && csv.includes('Viet Nam,VNM,SP.POP.TOTL,2021,\n')
    && csv.includes('Thailand,THA,SP.POP.TOTL,2022,71735329') && errorCaught.includes('120') && badInput;
  console.log(csv);
  console.log(JSON.stringify({ pass, calls: calls.length, errorCaught, badInputRejected: badInput }));
  process.exit(pass ? 0 : 1);
}
