// The dedicated XLSX worker (docs/08 checklist 12, H3). Spawned fresh for one parse by `xlsx-runner.ts` and terminated
// right after. It is the only module that loads `xlsx.ts` (and so SheetJS). It answers with plain data only.
import { EngineError } from '../errors.ts';
import { inspectWorkbook, sheetToCsv } from './xlsx.ts';
import type { XlsxReply, XlsxRequest } from './xlsx-runner.ts';

self.onmessage = (event: MessageEvent<XlsxRequest>) => {
  let reply: XlsxReply;
  let transfer: ArrayBuffer[] = [];
  try {
    const { job, bytes } = event.data;
    const raw = new Uint8Array(bytes);
    if (job.op === 'inspect') {
      const i = inspectWorkbook(raw);
      reply = { ok: true, result: { sheets: [...i.sheets], sheet: i.sheet, header_row: i.header_row } };
    } else {
      const sheet = job.sheet ?? inspectWorkbook(raw).sheet;
      const c = sheetToCsv(raw, job.sheet, job.headerRow, job.sampleRows);
      const out = c.bytes.buffer.slice(c.bytes.byteOffset, c.bytes.byteOffset + c.bytes.byteLength) as ArrayBuffer;
      transfer = [out];
      reply = {
        ok: true,
        result: { bytes: out, names: [...c.names], header_problems: [...c.header_problems], rows: c.rows, error_cells: c.error_cells, sheet },
      };
    }
  } catch (e) {
    reply = e instanceof EngineError ? { ok: false, code: e.code, message: e.message } : { ok: false, code: 'PARSE_FAILED', message: 'This does not look like a readable Excel workbook.' };
  }
  (self as unknown as { postMessage(m: unknown, t: ArrayBuffer[]): void }).postMessage(reply, transfer);
};
