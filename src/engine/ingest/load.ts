// Getting a file into `step_0`: bytes in, one all-text table out (docs/02 "Getting a file in").
import type { WorkerParams, WorkerResult } from '../../contracts/worker.ts';
import { compileLoadSql, q, ROW_ID } from '../../gen/sql/index.ts';
import { EngineError } from '../errors.ts';
import type { MethodContext, Session } from '../session.ts';
import { sniffCsv, sniffDelimiter, parseDelimited, toUtf8 } from './csv.ts';
import { uniqueHeaders } from './header.ts';
import { checkSize } from './limits.ts';
import { browserXlsxRunner } from './xlsx-runner.ts';

export async function dropAllTables(ctx: MethodContext): Promise<void> {
  for (const s of ctx.session.steps) if (s.table) await ctx.db.exec(`DROP TABLE IF EXISTS ${q(s.table)}`);
  const fresh: Session = { loaded: null, steps: [], current: 0, effective: [], profiles: new Map() };
  Object.assign(ctx.session, fresh);
}

export async function inspect(
  ctx: MethodContext,
  p: WorkerParams<'inspectFile'>,
): Promise<WorkerResult<'inspectFile'>> {
  checkSize(p.kind, p.bytes.byteLength, ctx.device, null);
  const bytes = new Uint8Array(p.bytes);
  if (p.kind === 'xlsx') {
    const size = bytes.byteLength;
    const info = await (ctx.xlsx ?? browserXlsxRunner).inspect(p.bytes); // parsed in its own worker (H3)
    return {
      kind: 'xlsx',
      size,
      sheets: info.sheets,
      delimiter: null,
      encoding: 'utf-8',
      header_row: info.header_row,
    };
  }
  const s = sniffCsv(bytes);
  return { kind: 'csv', size: bytes.byteLength, sheets: [], delimiter: s.delimiter, encoding: s.encoding, header_row: s.header_row };
}

export async function load(ctx: MethodContext, p: WorkerParams<'loadFile'>): Promise<WorkerResult<'loadFile'>> {
  checkSize(p.kind, p.bytes.byteLength, ctx.device, p.sample_rows);
  await dropAllTables(ctx);
  ctx.progress('read', 0, null);

  let data: Uint8Array;
  let names: string[];
  let problems: string[];
  let delimiter: string | null;
  let headerRow = p.header_row;
  let encoding = p.encoding;
  let sheet: string | null = null;
  let errorCells = 0;

  if (p.kind === 'xlsx') {
    const csv = await (ctx.xlsx ?? browserXlsxRunner).csv(p.bytes, { sheet: p.sheet, headerRow: p.header_row, sampleRows: p.sample_rows });
    data = new Uint8Array(csv.bytes);
    names = csv.names;
    problems = csv.header_problems;
    errorCells = csv.error_cells;
    delimiter = ',';
    headerRow = 1;
    encoding = 'utf-8';
    sheet = csv.sheet;
  } else {
    const dec = toUtf8(new Uint8Array(p.bytes), p.encoding);
    data = dec.bytes;
    encoding = dec.encoding;
    const text = new TextDecoder('utf-8').decode(data.subarray(0, Math.min(data.length, 256 * 1024)));
    delimiter = p.delimiter ?? sniffDelimiter(text);
    const rows = parseDelimited(text, delimiter, p.header_row + 60);
    const header = rows[p.header_row - 1];
    if (!header) throw new EngineError('PARSE_FAILED', 'The header row is past the end of the file.', null);
    const width = Math.max(header.length, ...rows.slice(p.header_row).map((r) => r.length));
    const padded: (string | null)[] = [...header, ...Array<string | null>(width - header.length).fill(null)];
    ({ names, problems } = uniqueHeaders(padded));
  }

  const fileName = `input-${Date.now()}.csv`;
  const path = await ctx.db.registerFile(fileName, data);
  try {
    ctx.progress('load', 0, null);
    try {
      await ctx.db.exec(
        compileLoadSql({ path, delimiter, headerRow, names, sampleRows: p.sample_rows }),
      );
    } catch (e) {
      if (e instanceof Error && /memory/i.test(e.message)) throw e;
      throw new EngineError(
        'PARSE_FAILED',
        'The file could not be read as a table. Check the delimiter, the header row and the encoding.',
        { kind: p.kind },
      );
    }
  } finally {
    await ctx.db.dropFile(fileName);
  }

  const desc = await ctx.db.query('DESCRIBE step_0');
  const columns = desc
    .filter((r) => r.column_name !== ROW_ID)
    .map((r) => ({ name: String(r.column_name), type: String(r.column_type), added: false }));
  const n = await ctx.db.query('SELECT count(*)::BIGINT AS n FROM step_0');
  const rows = Number(n[0]?.n ?? 0);
  const s = ctx.session;
  s.loaded = {
    file_name: p.file_name,
    source: { kind: p.kind, delimiter: p.kind === 'csv' ? delimiter : null, encoding, header_row: p.header_row, sheet },
    sample_rows: p.sample_rows,
    header_problems: problems,
    error_cells: errorCells,
  };
  s.steps = [{ table: 'step_0', columns, rows }];
  s.current = 0;
  s.effective = [];
  s.profiles = new Map();
  return { rows, columns: columns.map((c) => c.name) };
}
