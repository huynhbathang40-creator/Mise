// Test-only: an XlsxRunner that parses in-process (node has no module Worker here). The real runner is covered by
// tests/unit/engine/xlsx-runner.test.ts (fake worker) and the E2E upload test.
import { inspectWorkbook, sheetToCsv } from '../../src/engine/ingest/xlsx.ts';
import type { XlsxRunner } from '../../src/engine/ingest/xlsx-runner.ts';

export const inlineXlsxRunner: XlsxRunner = {
  async inspect(bytes) {
    return inspectWorkbook(new Uint8Array(bytes));
  },
  async csv(bytes, a) {
    const raw = new Uint8Array(bytes);
    const sheet = a.sheet ?? inspectWorkbook(raw).sheet;
    const c = sheetToCsv(raw, a.sheet, a.headerRow, a.sampleRows);
    const out = c.bytes.buffer.slice(c.bytes.byteOffset, c.bytes.byteOffset + c.bytes.byteLength) as ArrayBuffer;
    return { bytes: out, names: c.names, header_problems: c.header_problems, rows: c.rows, error_cells: c.error_cells, sheet };
  },
};
