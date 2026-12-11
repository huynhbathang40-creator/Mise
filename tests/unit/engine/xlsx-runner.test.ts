// The XLSX runner (docs/08 checklist 12, H3): fresh worker per parse, 20 s timeout, terminated every time, plain data only.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { XLSX_TIMEOUT_MS, createXlsxRunner, type WorkerLike } from '../../../src/engine/ingest/xlsx-runner.ts';
import { EngineError } from '../../../src/engine/errors.ts';

class FakeWorker implements WorkerLike {
  onmessage: WorkerLike['onmessage'] = null;
  onerror: WorkerLike['onerror'] = null;
  onmessageerror: WorkerLike['onmessageerror'] = null;
  terminated = 0;
  sent: unknown[] = [];
  constructor(private readonly behave: (w: FakeWorker, m: unknown) => void) {}
  postMessage(m: unknown) {
    this.sent.push(m);
    this.behave(this, m);
  }
  terminate() {
    this.terminated++;
  }
}
const setup = (behave: (w: FakeWorker, m: unknown) => void, timeoutMs?: number) => {
  const workers: FakeWorker[] = [];
  const runner = createXlsxRunner({ spawn: () => { const w = new FakeWorker(behave); workers.push(w); return w; }, ...(timeoutMs ? { timeoutMs } : {}) });
  return { runner, workers };
};
const inspectOk = { ok: true, result: { sheets: ['A'], sheet: 'A', header_row: 1 } };

describe('xlsx runner', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('default timeout is 20 s', () => expect(XLSX_TIMEOUT_MS).toBe(20_000));

  it('uses a fresh worker per call and terminates it after success', async () => {
    const { runner, workers } = setup((w) => queueMicrotask(() => w.onmessage?.({ data: inspectOk })));
    expect(await runner.inspect(new ArrayBuffer(4))).toEqual({ sheets: ['A'], sheet: 'A', header_row: 1 });
    await runner.inspect(new ArrayBuffer(4));
    expect(workers).toHaveLength(2);
    expect(workers.map((w) => w.terminated)).toEqual([1, 1]);
  });

  it('times out after 20 s, terminates the worker and reports PARSE_FAILED', async () => {
    const { runner, workers } = setup(() => {});
    const p = runner.inspect(new ArrayBuffer(4)).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(XLSX_TIMEOUT_MS - 1);
    expect(workers[0]?.terminated).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    const e = (await p) as EngineError;
    expect(e).toBeInstanceOf(EngineError);
    expect(e).toMatchObject({ code: 'PARSE_FAILED', details: { reason: 'timeout' } });
    expect(workers[0]?.terminated).toBe(1);
  });

  it('terminates on a worker error, a crash and a parse error from the worker', async () => {
    const crash = setup((w) => queueMicrotask(() => w.onerror?.({})));
    await expect(crash.runner.inspect(new ArrayBuffer(1))).rejects.toMatchObject({ code: 'PARSE_FAILED' });
    expect(crash.workers[0]?.terminated).toBe(1);
    const bad = setup((w) => queueMicrotask(() => w.onmessage?.({ data: { ok: false, code: 'UNSUPPORTED_FILE', message: 'nope' } })));
    await expect(bad.runner.inspect(new ArrayBuffer(1))).rejects.toMatchObject({ code: 'UNSUPPORTED_FILE' });
    expect(bad.workers[0]?.terminated).toBe(1);
  });

  it('terminates once even if the worker answers after the timeout, and ignores the late answer', async () => {
    const { runner, workers } = setup((w) => setTimeout(() => w.onmessage?.({ data: inspectOk }), 50), 10);
    const p = runner.inspect(new ArrayBuffer(1)).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(100);
    expect(await p).toMatchObject({ code: 'PARSE_FAILED' });
    expect(workers[0]?.terminated).toBe(1);
  });

  it('returns only plain fields: unknown properties and wrong shapes are dropped or rejected', async () => {
    const evil = { ok: true, result: { sheets: ['A'], sheet: 'A', header_row: 1, __proto__: { polluted: 1 }, extra: { fn() {} } } };
    const a = setup((w) => queueMicrotask(() => w.onmessage?.({ data: evil })));
    const r = await a.runner.inspect(new ArrayBuffer(1));
    expect(Object.keys(r).sort()).toEqual(['header_row', 'sheet', 'sheets']);
    const b = setup((w) => queueMicrotask(() => w.onmessage?.({ data: { ok: true, result: { sheets: [{ x: 1 }], sheet: 'A', header_row: 1 } } })));
    await expect(b.runner.inspect(new ArrayBuffer(1))).rejects.toMatchObject({ code: 'PARSE_FAILED' });
    expect(b.workers[0]?.terminated).toBe(1);
  });

  it('transfers the file bytes to the worker and maps a spawn failure to UNSUPPORTED_FILE', async () => {
    const { runner, workers } = setup((w) => queueMicrotask(() => w.onmessage?.({ data: inspectOk })));
    await runner.inspect(new ArrayBuffer(8));
    expect(workers[0]?.sent[0]).toMatchObject({ job: { op: 'inspect' } });
    const none = createXlsxRunner({ spawn: () => { throw new ReferenceError('Worker is not defined'); } });
    await expect(none.inspect(new ArrayBuffer(1))).rejects.toMatchObject({ code: 'UNSUPPORTED_FILE' });
  });
});
