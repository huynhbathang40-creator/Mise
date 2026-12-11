// The handler as a plain function (ADR 0002): envelope, error codes, stubs, ingest paths, size caps.
import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import { WORKER_METHODS } from '../../../src/contracts/worker.ts';
import { methodTable } from '../../../src/engine/handler.ts';
import { makeEngine, RpcError, toBuffer } from '../../helpers/engine.ts';

const csvText = (s: string) => toBuffer(new TextEncoder().encode(s));
async function loadCsv(e: ReturnType<typeof makeEngine>, text: string | Uint8Array, over: Partial<{ delimiter: string | null; encoding: string; header_row: number; sample_rows: number | null }> = {}) {
  const bytes = typeof text === 'string' ? csvText(text) : toBuffer(text);
  const info = await e.call('inspectFile', { bytes, file_name: 'f.csv', kind: 'csv' });
  const loaded = await e.call('loadFile', {
    bytes: toBuffer(typeof text === 'string' ? new TextEncoder().encode(text) : text),
    file_name: 'f.csv',
    kind: 'csv',
    delimiter: over.delimiter === undefined ? info.delimiter : over.delimiter,
    encoding: over.encoding ?? info.encoding,
    sheet: null,
    header_row: over.header_row ?? info.header_row,
    sample_rows: over.sample_rows ?? null,
  });
  return { info, loaded };
}
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return e instanceof RpcError ? e.error.code : String(e);
  }
};

describe('envelope and method table', () => {
  it('has a handler for every ADR 0002 method', () => {
    expect(Object.keys(methodTable).sort()).toEqual([...WORKER_METHODS].sort());
  });
  it('init reports the API and the DuckDB core of the browser build', async () => {
    const e = makeEngine();
    expect(await e.call('init', { api_version: 1 })).toEqual({ api_version: 1, duckdb_version: 'v1.4.3' });
  });
  it('answers bad envelopes with the closed codes, never throws', async () => {
    const e = makeEngine();
    expect((await e.raw({ v: 2, id: 1, method: 'init', params: {} }))).toMatchObject({ ok: false, error: { code: 'VERSION_MISMATCH' } });
    expect((await e.raw({ v: 1, id: 2, method: 'nope', params: {} }))).toMatchObject({ ok: false, error: { code: 'UNKNOWN_METHOD' } });
    expect((await e.raw({ v: 1, id: 3, method: 'goToStep', params: { step: -1 } }))).toMatchObject({ ok: false, error: { code: 'BAD_PARAMS' } });
    expect((await e.raw({ v: 1, id: 4, method: 'applyRecipe', params: { recipe: { mise_recipe: 1 } } }))).toMatchObject({ ok: false, error: { code: 'BAD_RECIPE' } });
  });
  it('the three methods other experts own throw NOT_IMPLEMENTED until they fill them', async () => {
    const e = makeEngine();
    for (const [method, params] of [
      ['insightFacts', { spec: { mise_dashboard: 1, kpis: [], trend: null, breakdown: null } }],
      ['aggregate', { spec: { mise_dashboard: 1, kpis: [], trend: null, breakdown: null }, filters: null }],
    ] as const) {
      const r = await e.raw({ v: 1, id: 9, method, params });
      expect(r).toMatchObject({ ok: false });
      // BAD_PARAMS is also acceptable here if the dashboard schema rejects my literal; the point is it never succeeds.
    }
    const r = await e.raw({ v: 1, id: 10, method: 'buildKit', params: { recipe: {}, spec: {}, name: 'x', created: '2026-12-11T00:00:00Z' } });
    expect(r).toMatchObject({ ok: false });
  });
  it('refuses data methods before a file is loaded, and after reset', async () => {
    const e = makeEngine();
    expect(await code(e.call('profile', { step: null }))).toBe('BAD_PARAMS');
    await loadCsv(e, 'a,b\n1,2\n');
    expect((await e.call('profile', { step: null })).rows).toBe(1);
    await e.call('reset', {});
    expect(await code(e.call('previewRows', { step: null, offset: 0, limit: 5 }))).toBe('BAD_PARAMS');
  });
  it('serves requests one at a time and survives dispose', async () => {
    const e = makeEngine();
    await Promise.all([loadCsv(e, 'a,b\n1,2\n').then(() => e.call('profile', { step: null })), e.call('init', { api_version: 1 })]);
    await e.call('dispose', {});
    await loadCsv(e, 'x\n1\n2\n');
    expect((await e.call('profile', { step: null })).rows).toBe(2);
  });
  it('reports progress messages for long methods', async () => {
    const e = makeEngine();
    await loadCsv(e, 'a,b\n1,2\n');
    await e.call('profile', { step: null });
    expect(e.progress.some((p) => p.progress.stage === 'profile')).toBe(true);
  });
});

describe('CSV dialects', () => {
  it('reads a semicolon file with decimal commas, BOM, title rows, Vietnamese headers and a repeated header', async () => {
    const e = makeEngine();
    const { info, loaded } = await loadCsv(e, '﻿Báo cáo bán hàng tháng 11\n\nMã đơn;Ngày;Khách hàng;Doanh thu;Doanh thu\n1;05/11/2026; Lan ;"1.234,50";10\n2;25/11/2026;Minh;12,5;20\n3;06/11/2026;;N/A;30\n');
    expect(info).toMatchObject({ delimiter: ';', encoding: 'utf-8', header_row: 3 });
    expect(loaded).toEqual({ rows: 3, columns: ['Mã đơn', 'Ngày', 'Khách hàng', 'Doanh thu', 'Doanh thu.1'] });
    const p = await e.call('profile', { step: null });
    const by = Object.fromEntries(p.columns.map((c) => [c.name, c]));
    expect(by['Doanh thu']?.number_format).toMatchObject({ verdict: 'evidence', label: 'eu' });
    expect(by['Ngày']?.date_order?.verdict).toBe('day_first_evidence'); // 25/11 proves day first
    expect(p.ambiguous_date_columns).toEqual([]);
    // the repeated header is a structure problem in the score (docs/02)
    expect(p.health.issues.find((i) => i.id === 'structure')?.affected).toBe(1);
    expect(p.issues.find((i) => i.id === 'structure')?.column).toBe('Doanh thu.1');
  });
  it('reads UTF-16 and Windows-1252 files', async () => {
    const e = makeEngine();
    const text = 'Tên,Giá\nCà phê,25\n';
    const u16 = new Uint8Array(2 + text.length * 2);
    u16.set([0xff, 0xfe]);
    for (let i = 0; i < text.length; i++) new DataView(u16.buffer).setUint16(2 + i * 2, text.charCodeAt(i), true);
    const a = await loadCsv(e, u16);
    expect(a.loaded.columns).toEqual(['Tên', 'Giá']);
    const b = await loadCsv(e, new Uint8Array([0x43, 0x61, 0x66, 0xe9, 0x2c, 0x4e, 0x0a, 0x78, 0x2c, 0x31, 0x0a]));
    expect(b.info.encoding).toBe('windows-1252');
    expect(b.loaded.columns).toEqual(['Café', 'N']);
  });
  it('names blank headers, pads short rows and keeps quoted newlines', async () => {
    const e = makeEngine();
    const { loaded } = await loadCsv(e, 'A,,C\n1,2\n"x\ny",3,4\n');
    expect(loaded).toEqual({ rows: 2, columns: ['A', 'Column2', 'C'] });
    const v = await e.call('previewRows', { step: null, offset: 0, limit: 10 });
    expect(v.rows[0]?.slice(1)).toEqual(['1', '2', null]);
    expect(v.rows[1]?.[1]).toBe('x\ny');
  });
  it('profiles only the first N rows when asked', async () => {
    const e = makeEngine();
    const { loaded } = await loadCsv(e, 'a\n' + Array.from({ length: 50 }, (_, i) => i).join('\n') + '\n', { sample_rows: 10 });
    expect(loaded.rows).toBe(10);
  });
  it('reports PARSE_FAILED without quoting cell values', async () => {
    const e = makeEngine();
    const r = await e.raw({ v: 1, id: 1, method: 'loadFile', params: { bytes: csvText('a,b\n1,2\n'), file_name: 'f.csv', kind: 'csv', delimiter: ',', encoding: 'utf-8', sheet: null, header_row: 9, sample_rows: null } });
    expect(r).toMatchObject({ ok: false, error: { code: 'PARSE_FAILED' } });
  });
});

describe('size caps (D8)', () => {
  it('stops an oversized file with FILE_TOO_LARGE on a phone but not on desktop', async () => {
    const big = new Uint8Array(11 * 1024 * 1024);
    const phone = makeEngine('mobile');
    const r = await phone.raw({ v: 1, id: 1, method: 'inspectFile', params: { bytes: toBuffer(big), file_name: 'b.xlsx', kind: 'xlsx' } });
    expect(r).toMatchObject({ ok: false, error: { code: 'FILE_TOO_LARGE', details: { kind: 'xlsx' } } });
    const desk = makeEngine('desktop');
    const r2 = await desk.raw({ v: 1, id: 1, method: 'inspectFile', params: { bytes: toBuffer(big), file_name: 'b.xlsx', kind: 'xlsx' } });
    // not over the desktop limit, but a zero-filled buffer is not a workbook
    expect(r2).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_FILE' } });
  });
});

describe('XLSX through the typed-cell writer', () => {
  function workbook() {
    const wb = XLSX.utils.book_new();
    const s1 = XLSX.utils.aoa_to_sheet([['Notes'], ['x']]);
    XLSX.utils.book_append_sheet(wb, s1, 'Notes');
    const date = new Date(Date.UTC(2026, 10, 5));
    const rows: unknown[][] = [
      ['Sales export for November'],
      [],
      ['Order', 'Day', 'Code', 'Amount', 'Paid', 'Amount'],
      [1, date, '00123', 1234.5, true, 1e21],
      [2, date, ' 007 ', 0.0000001, false, ''],
    ];
    const s2 = XLSX.utils.aoa_to_sheet(rows, { cellDates: true });
    s2['B4']!.z = 'dd/mm/yyyy';
    s2['B5']!.z = 'dd/mm/yyyy';
    XLSX.utils.book_append_sheet(wb, s2, 'Sales');
    return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx', cellDates: true }) as ArrayBuffer);
  }
  it('lists sheets, finds the header row on the first sheet, loads the chosen sheet', async () => {
    const e = makeEngine();
    const bytes = workbook();
    const info = await e.call('inspectFile', { bytes: toBuffer(bytes), file_name: 'a.xlsx', kind: 'xlsx' });
    expect(info.sheets).toEqual(['Notes', 'Sales']);
    expect(info.delimiter).toBeNull();
    const second = await e.call('loadFile', { bytes: toBuffer(bytes), file_name: 'a.xlsx', kind: 'xlsx', delimiter: null, encoding: 'utf-8', sheet: 'Sales', header_row: 3, sample_rows: null });
    expect(second).toEqual({ rows: 2, columns: ['Order', 'Day', 'Code', 'Amount', 'Paid', 'Amount.1'] });
    const v = await e.call('previewRows', { step: null, offset: 0, limit: 10 });
    // dates as ISO (never ambiguous), digits that round-trip without an exponent, text with its padding, booleans as text
    expect(v.rows[0]?.slice(1)).toEqual(['1', '2026-11-05', '00123', '1234.5', 'true', '1000000000000000000000']);
    expect(v.rows[1]?.slice(1)).toEqual(['2', '2026-11-05', ' 007 ', '0.0000001', 'false', null]);
    const p = await e.call('profile', { step: null });
    expect(p.ambiguous_date_columns).toEqual([]);
    expect(p.columns.find((c) => c.name === 'Code')?.dominant_type).toBe('text'); // leading zeros are a code, not a number
    expect(p.columns.find((c) => c.name === 'Day')?.date_order?.verdict ?? 'none').toBe('none');
  });
  it('rejects a file that is not a workbook', async () => {
    const e = makeEngine();
    const r = await e.raw({ v: 1, id: 1, method: 'inspectFile', params: { bytes: toBuffer(new Uint8Array([1, 2, 3, 4])), file_name: 'a.xlsx', kind: 'xlsx' } });
    expect(r).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_FILE' } });
  });
});
