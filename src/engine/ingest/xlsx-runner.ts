// Runs SheetJS in a dedicated, throw-away worker (docs/08 checklist 12 a-c, finding H3): one fresh worker per parse,
// a 20 s timeout, terminated in every outcome (success, error, timeout, crash), so a polluted prototype or a ReDoS dies
// with it. Only plain data comes back (strings, numbers, arrays, one ArrayBuffer of CSV text), validated here, never a
// SheetJS object. This file does not import `xlsx`; the parser lives in `xlsx.ts`, loaded only by `xlsx-worker.ts`.
//
// Where the worker is spawned: the engine worker spawns it (nested worker, `new Worker(new URL(...), {type:'module'})`).
// Nested workers: Chromium 69+, Firefox 114+, Safari 15.5+ (module workers inside workers need the same). On a browser
// without them `Worker` is undefined inside the engine worker and the parse fails with UNSUPPORTED_FILE (never a silent
// fallback to the shared worker, which would drop the isolation).
import type { ErrorCode } from '../../contracts/worker.ts';
import { EngineError } from '../errors.ts';

export const XLSX_TIMEOUT_MS = 20_000;

export type XlsxJob =
  | { op: 'inspect' }
  | { op: 'csv'; sheet: string | null; headerRow: number; sampleRows: number | null };

export interface XlsxInspectResult {
  sheets: string[];
  sheet: string;
  header_row: number;
}
export interface XlsxCsvResult {
  /** UTF-8 CSV text bytes. */
  bytes: ArrayBuffer;
  names: string[];
  header_problems: string[];
  rows: number;
  error_cells: number;
  sheet: string;
}

export type XlsxRequest = { job: XlsxJob; bytes: ArrayBuffer };
export type XlsxReply =
  | { ok: true; result: XlsxInspectResult | XlsxCsvResult }
  | { ok: false; code: ErrorCode; message: string };

/** The part of `Worker` the runner uses, so tests can pass a fake. */
export interface WorkerLike {
  onmessage: ((e: { data: unknown }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  onmessageerror: ((e: unknown) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
  terminate(): void;
}

export interface XlsxRunner {
  inspect(bytes: ArrayBuffer): Promise<XlsxInspectResult>;
  csv(bytes: ArrayBuffer, args: { sheet: string | null; headerRow: number; sampleRows: number | null }): Promise<XlsxCsvResult>;
}

const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string');
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/** Copy only known plain fields out of the worker's answer; anything else is a protocol error. */
function plainResult(job: XlsxJob, r: unknown): XlsxInspectResult | XlsxCsvResult {
  const o = (typeof r === 'object' && r !== null ? r : {}) as Record<string, unknown>;
  if (job.op === 'inspect') {
    if (isStrings(o.sheets) && typeof o.sheet === 'string' && isCount(o.header_row))
      return { sheets: [...o.sheets], sheet: o.sheet, header_row: o.header_row };
  } else if (
    o.bytes instanceof ArrayBuffer &&
    isStrings(o.names) &&
    isStrings(o.header_problems) &&
    isCount(o.rows) &&
    isCount(o.error_cells) &&
    typeof o.sheet === 'string'
  ) {
    return { bytes: o.bytes, names: [...o.names], header_problems: [...o.header_problems], rows: o.rows, error_cells: o.error_cells, sheet: o.sheet };
  }
  throw new EngineError('PARSE_FAILED', 'The Excel reader returned an unexpected answer.', null);
}

export function createXlsxRunner(opts: { spawn(): WorkerLike; timeoutMs?: number }): XlsxRunner {
  const timeoutMs = opts.timeoutMs ?? XLSX_TIMEOUT_MS;

  function run(job: XlsxJob, bytes: ArrayBuffer): Promise<XlsxInspectResult | XlsxCsvResult> {
    return new Promise((resolve, reject) => {
      let worker: WorkerLike;
      try {
        worker = opts.spawn();
      } catch {
        reject(new EngineError('UNSUPPORTED_FILE', 'This browser cannot open Excel files here (no nested workers). Save the sheet as CSV.', null));
        return;
      }
      let done = false;
      const finish = (fn: () => void): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
        worker.terminate(); // every outcome
        fn();
      };
      const timer = setTimeout(
        () => finish(() => reject(new EngineError('PARSE_FAILED', 'Reading this Excel file took too long, so it was stopped. Save the sheet as CSV and try again.', { reason: 'timeout', timeout_ms: timeoutMs }))),
        timeoutMs,
      );
      worker.onmessage = (e) => {
        const reply = e.data as XlsxReply;
        finish(() => {
          try {
            if (reply && reply.ok === true) resolve(plainResult(job, reply.result));
            else if (reply && reply.ok === false) reject(new EngineError(reply.code, String(reply.message).slice(0, 300), null));
            else reject(new EngineError('PARSE_FAILED', 'The Excel reader returned an unexpected answer.', null));
          } catch (err) {
            reject(err);
          }
        });
      };
      const crashed = (): void =>
        finish(() => reject(new EngineError('PARSE_FAILED', 'The Excel reader stopped unexpectedly.', { reason: 'crashed' })));
      worker.onerror = crashed;
      worker.onmessageerror = crashed;
      try {
        worker.postMessage({ job, bytes } satisfies XlsxRequest, [bytes]);
      } catch {
        crashed();
      }
    });
  }

  return {
    inspect: (bytes) => run({ op: 'inspect' }, bytes) as Promise<XlsxInspectResult>,
    csv: (bytes, a) => run({ op: 'csv', ...a }, bytes) as Promise<XlsxCsvResult>,
  };
}

/** The browser runner: a fresh module worker per call, spawned from the engine worker (nested worker). */
export const browserXlsxRunner: XlsxRunner = createXlsxRunner({
  spawn: () => new Worker(new URL('./xlsx-worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike,
});
