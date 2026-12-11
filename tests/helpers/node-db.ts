// Test-only: the real DuckDB-WASM engine (same build as the browser, DuckDB core v1.4.3) running in Node through the
// blocking bindings, wrapped in the engine's async `EngineDb` interface. No package is added: it ships in
// `@duckdb/duckdb-wasm`. (`@duckdb/node-api` reports a different core, v2.0.1, so goldens do not use it.)
import { createRequire } from 'node:module';
import path from 'node:path';
import type { EngineDb } from '../../src/engine/duckdb.ts';
import { normalizeRow } from '../../src/engine/duckdb.ts';

interface BlockingConn {
  query(sql: string): { toArray(): { toJSON(): Record<string, unknown> }[] };
  close(): void;
}
interface Blocking {
  instantiate(cb: () => void): Promise<unknown>;
  connect(): BlockingConn;
  registerFileBuffer(name: string, buf: Uint8Array): void;
  dropFile(name: string): void;
  reset(): void;
}

export async function openNodeDb(): Promise<EngineDb> {
  const require = createRequire(import.meta.url);
  const duckdb = require('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs') as {
    createDuckDB(b: unknown, l: unknown, r: unknown): Promise<Blocking>;
    VoidLogger: new () => unknown;
    NODE_RUNTIME: unknown;
  };
  const dist = path.dirname(require.resolve('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs'));
  const bundles = {
    mvp: { mainModule: path.join(dist, 'duckdb-mvp.wasm'), mainWorker: '' },
    eh: { mainModule: path.join(dist, 'duckdb-eh.wasm'), mainWorker: '' },
  };
  const db = await duckdb.createDuckDB(bundles, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate(() => {});
  const conn = db.connect();
  const rows = (sql: string) => conn.query(sql).toArray().map((r) => normalizeRow(r.toJSON()));
  return {
    query: async (sql) => rows(sql),
    exec: async (sql) => {
      conn.query(sql);
    },
    registerFile: async (name, bytes) => {
      db.registerFileBuffer(name, bytes);
      return name;
    },
    dropFile: async (name) => {
      db.dropFile(name);
    },
    version: async () => String(rows('SELECT version() AS v')[0]?.v),
    close: async () => {
      conn.close();
    },
  };
}
