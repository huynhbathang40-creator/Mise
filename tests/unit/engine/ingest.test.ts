// Pure ingest helpers: encoding, delimiter, header row, unique headers, size caps. No DuckDB.
import { describe, expect, it } from 'vitest';
import { detectEncoding, parseDelimited, sniffCsv, sniffDelimiter, toUtf8 } from '../../../src/engine/ingest/csv.ts';
import { detectHeaderRow, uniqueHeaders } from '../../../src/engine/ingest/header.ts';
import { MB, SIZE_LIMITS, checkSize, detectDevice } from '../../../src/engine/ingest/limits.ts';
import { EngineError } from '../../../src/engine/errors.ts';

const enc = (s: string) => new TextEncoder().encode(s);

describe('encoding', () => {
  it('reads a UTF-8 BOM as utf-8 and strips it without copying', () => {
    const b = new Uint8Array([0xef, 0xbb, 0xbf, 0x61]);
    expect(detectEncoding(b)).toBe('utf-8');
    expect(toUtf8(b, 'utf-8').bytes).toEqual(new Uint8Array([0x61]));
  });
  it('decodes UTF-16 with a BOM and without', () => {
    const text = 'Tên,Giá\nCà phê,25\n';
    const le = new Uint8Array(2 + text.length * 2);
    le.set([0xff, 0xfe]);
    for (let i = 0; i < text.length; i++) new DataView(le.buffer).setUint16(2 + i * 2, text.charCodeAt(i), true);
    expect(detectEncoding(le)).toBe('utf-16le');
    expect(new TextDecoder().decode(toUtf8(le, 'utf-16le').bytes)).toBe(text);
    expect(detectEncoding(le.subarray(2))).toBe('utf-16le');
  });
  it('falls back to windows-1252 for bytes that are not UTF-8', () => {
    const b = new Uint8Array([0x43, 0x61, 0x66, 0xe9, 0x2c, 0x31]); // "Café,1" in 1252
    expect(detectEncoding(b)).toBe('windows-1252');
    expect(new TextDecoder().decode(toUtf8(b, 'windows-1252').bytes)).toBe('Café,1');
  });
  it('rejects an unknown encoding label', () => {
    expect(() => toUtf8(enc('a'), 'klingon')).toThrow(EngineError);
  });
});

describe('delimiter and header row', () => {
  it('picks ; for decimal-comma exports and tab for TSV', () => {
    expect(sniffDelimiter('a;b;c\n1,5;2;3\n4,5;5;6\n')).toBe(';');
    expect(sniffDelimiter('a\tb\tc\n1\t2\t3\n')).toBe('\t');
    expect(sniffDelimiter('a,b,c\n1,2,3\n')).toBe(',');
    expect(sniffDelimiter('only\none\n')).toBe(',');
  });
  it('honours quotes when counting fields', () => {
    expect(parseDelimited('a,"b,c",d\n"x ""y""",2,3\n', ',', 10)).toEqual([
      ['a', 'b,c', 'd'],
      ['x "y"', '2', '3'],
    ]);
    expect(sniffDelimiter('"a;b",c\n"1;2",3\n')).toBe(',');
  });
  it('skips title rows above the header', () => {
    const rows = [['Báo cáo tháng 11', '', ''], ['', '', ''], ['Mã', 'Ngày', 'Số tiền'], ['1', '05/11/2026', '10'], ['2', '06/11/2026', '20']];
    expect(detectHeaderRow(rows)).toBe(3);
    expect(sniffCsv(enc('Report\n\nId,Date,Amount\n1,2026-11-01,5\n2,2026-11-02,6\n')).header_row).toBe(3);
  });
  it('keeps row 1 for a plain file, a single column and a numeric first row', () => {
    expect(detectHeaderRow([['a', 'b'], ['1', '2'], ['3', '4']])).toBe(1);
    expect(detectHeaderRow([['only'], ['1']])).toBe(1);
    expect(detectHeaderRow([['1', '2'], ['3', '4']])).toBe(1);
  });
  it('names blank headers Column<n> and repeats .1 .2, and reports them as problems', () => {
    expect(uniqueHeaders(['Amount', '', 'Amount', 'Amount', null])).toEqual({
      names: ['Amount', 'Column2', 'Amount.1', 'Amount.2', 'Column5'],
      problems: ['Column2', 'Amount.1', 'Amount.2', 'Column5'],
    });
    expect(uniqueHeaders(['A', 'A', 'A.1']).names).toEqual(['A', 'A.1', 'A.1.1']);
  });
});

describe('size limits (D8)', () => {
  it('uses the mobile and desktop soft limits', () => {
    expect(SIZE_LIMITS.mobile).toEqual({ csv: 50 * MB, xlsx: 10 * MB });
    expect(SIZE_LIMITS.desktop).toEqual({ csv: 500 * MB, xlsx: 50 * MB });
    expect(detectDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')).toBe('mobile');
    expect(detectDevice('Mozilla/5.0 (Linux; Android 14; Pixel 7) Mobile')).toBe('mobile');
    expect(detectDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('desktop');
  });
  it('throws FILE_TOO_LARGE with the limit, and allows a sampled CSV a bit more', () => {
    expect(() => checkSize('csv', 51 * MB, 'mobile', null)).toThrow(EngineError);
    try {
      checkSize('xlsx', 11 * MB, 'mobile', null);
      expect.unreachable();
    } catch (e) {
      expect((e as EngineError).code).toBe('FILE_TOO_LARGE');
      expect((e as EngineError).details).toMatchObject({ limit: 10 * MB, kind: 'xlsx', can_sample: false });
    }
    expect(() => checkSize('csv', 120 * MB, 'mobile', 1000)).not.toThrow();
    expect(() => checkSize('csv', 120 * MB, 'mobile', null)).toThrow(EngineError);
    expect(() => checkSize('xlsx', 11 * MB, 'mobile', 1000)).toThrow(EngineError);
  });
});
