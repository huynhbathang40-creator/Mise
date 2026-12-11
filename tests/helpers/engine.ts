// Test-only: an engine handler on the real DuckDB-WASM engine, called like the worker is (typed RPC, no Worker).
import type { WorkerError, WorkerMethod, WorkerParams, WorkerProgress, WorkerResult } from '../../src/contracts/worker.ts';
import { createHandler } from '../../src/engine/handler.ts';
import { openNodeDb } from './node-db.ts';
import { inlineXlsxRunner } from './xlsx-inline.ts';

export class RpcError extends Error {
  constructor(readonly error: WorkerError) {
    super(`${error.code}: ${error.message}`);
  }
}

export function makeEngine(device: 'mobile' | 'desktop' = 'desktop') {
  const handler = createHandler({ openDb: openNodeDb, device, xlsx: inlineXlsxRunner, validateResults: true, onError: (e) => { if (process.env.MISE_DEBUG) console.error(e); } });
  let id = 0;
  const progress: WorkerProgress[] = [];
  async function call<M extends WorkerMethod>(method: M, params: WorkerParams<M>): Promise<WorkerResult<M>> {
    const { response } = await handler.handle({ v: 1, id: id++, method, params }, (p) => progress.push(p));
    if (!response.ok) throw new RpcError(response.error);
    return response.result as WorkerResult<M>;
  }
  async function raw(request: unknown) {
    return (await handler.handle(request, (p) => progress.push(p))).response;
  }
  return { call, raw, progress };
}

export const toBuffer = (bytes: Uint8Array | string): ArrayBuffer => {
  const u = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
  return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
};
