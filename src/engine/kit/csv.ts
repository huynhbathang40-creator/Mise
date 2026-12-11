// CSV export for the kit: UTF-8 with a BOM (Excel opens it as UTF-8, so Vietnamese text survives), header row,
// RFC 4180 quoting, NULL as an empty unquoted field and an empty string as `""`. Values are rendered by DuckDB
// (`::VARCHAR`: dates `YYYY-MM-DD`, booleans `true`/`false`, decimals as stored), so the text equals what
// `COPY ... (HEADER)` would write for these types. Rows are read in pages so a large table is never one result.
import type { EngineDb } from '../duckdb.ts';
import { sqlId } from './sql.ts';

export const UTF8_BOM = new Uint8Array([0xef, 0xbb, 0xbf]);
export const CSV_PAGE_ROWS = 50_000;

export function csvField(v: string | null): string {
  if (v === null) return '';
  if (v === '' || /[",\r\n]/.test(v)) return `"${v.replaceAll('"', '""')}"`;
  return v;
}

export function csvLine(values: readonly (string | null)[]): string {
  return values.map(csvField).join(',') + '\r\n';
}

/** Concatenate byte chunks. */
export function concatBytes(chunks: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

export const EXPORT_TABLE = 'mise_kit_out';

/**
 * Export a table body (a SELECT of `columns` plus the sort key `orderKey`) as CSV bytes with a BOM. The rows are
 * numbered once by the sort key into a temporary table, then read in pages, every value cast to VARCHAR.
 */
export async function exportCsv(
  db: EngineDb,
  body: string,
  columns: readonly string[],
  orderKey: string,
): Promise<{ bytes: Uint8Array; rows: number }> {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [UTF8_BOM, enc.encode(csvLine(columns))];
  const out = sqlId(EXPORT_TABLE);
  await db.exec(
    `CREATE OR REPLACE TEMP TABLE ${out} AS SELECT row_number() OVER (ORDER BY ${sqlId(orderKey)}) AS "__mise_kit_n", * FROM (${body})`,
  );
  const list = columns.map((c, i) => `${sqlId(c)}::VARCHAR AS "c${i}"`).join(', ');
  let rows = 0;
  try {
    for (let from = 0; ; from += CSV_PAGE_ROWS) {
      const page = await db.query(
        `SELECT ${list} FROM ${out} WHERE "__mise_kit_n" > ${from} AND "__mise_kit_n" <= ${from + CSV_PAGE_ROWS} ORDER BY "__mise_kit_n"`,
      );
      let text = '';
      for (const r of page)
        text += csvLine(
          columns.map((_, i) => {
            const v = r[`c${i}`];
            return v === null || v === undefined ? null : String(v);
          }),
        );
      chunks.push(enc.encode(text));
      rows += page.length;
      if (page.length < CSV_PAGE_ROWS) break;
    }
  } finally {
    await db.exec(`DROP TABLE IF EXISTS ${out}`);
  }
  return { bytes: concatBytes(chunks), rows };
}
