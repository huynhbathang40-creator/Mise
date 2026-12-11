// The engine's view of DuckDB: a small async interface so the handler runs against DuckDB-WASM in the browser worker
// and against the same wasm engine in Node tests (ADR 0002: the handler is a plain function, testable without a worker).
// Single-threaded bundle, self-hosted via Vite `?url` imports so the PWA works offline (D9; never jsDelivr).

export type SqlValue = string | number | boolean | null;
export type Row = Record<string, SqlValue>;

export interface EngineDb {
  /** Run a statement and return its rows. Values are plain: BIGINT beyond 2^53 and DECIMAL arrive as strings. */
  query(sql: string): Promise<Row[]>;
  /** Run one or more statements, discard rows. */
  exec(sql: string): Promise<void>;
  /** Make bytes readable by `read_csv`; returns the path to put in the SQL. */
  registerFile(name: string, bytes: Uint8Array): Promise<string>;
  dropFile(name: string): Promise<void>;
  /** DuckDB core version, e.g. `v1.4.3`. */
  version(): Promise<string>;
  close(): Promise<void>;
}

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

/** Arrow value to a plain value. Everything shown as text is cast to VARCHAR in SQL, so this only meets numbers. */
export function normalizeValue(v: unknown): SqlValue {
  if (v === null || v === undefined) return null;
  switch (typeof v) {
    case 'string':
    case 'boolean':
      return v;
    case 'number':
      return Number.isFinite(v) ? v : null;
    case 'bigint':
      return v <= MAX_SAFE && v >= -MAX_SAFE ? Number(v) : v.toString();
    default:
      // Dates, decimals and other Arrow objects: queries must cast them to VARCHAR or DOUBLE. Fail loudly in tests.
      throw new TypeError(`unexpected ${Object.prototype.toString.call(v)} in a query result: cast it to VARCHAR or DOUBLE in SQL`);
  }
}

export function normalizeRow(r: Record<string, unknown>): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(r)) out[k] = normalizeValue(v);
  return out;
}

export interface BundleUrls {
  mainModule: string;
  mainWorker: string;
}

/**
 * Pick the DuckDB-WASM bundle. Only the "eh" (exception handling) URLs are imported up front: they are precached, so
 * the first offline file open works. The "mvp" bundle (~39 MB, not precached; isPrecacheable) is loaded lazily and only
 * on a browser without WebAssembly exception handling, where it comes from the network (offline there fails: documented
 * in docs/06). `selectBundle` gets a placeholder mvp entry, which we detect by its empty URL.
 */
export async function pickBundle(
  select: (bundles: { mvp: BundleUrls; eh: BundleUrls }) => Promise<{ mainModule: string | null; mainWorker: string | null; pthreadWorker?: string | null }>,
  loadEh: () => Promise<BundleUrls>,
  loadMvp: () => Promise<BundleUrls>,
): Promise<{ kind: 'eh' | 'mvp'; mainModule: string; mainWorker: string; pthreadWorker?: string | null }> {
  const eh = await loadEh();
  const picked = await select({ mvp: { mainModule: '', mainWorker: '' }, eh });
  if (picked.mainModule) {
    return { kind: 'eh', mainModule: picked.mainModule, mainWorker: picked.mainWorker as string, pthreadWorker: picked.pthreadWorker };
  }
  const mvp = await loadMvp();
  return { kind: 'mvp', ...mvp };
}

/** Open DuckDB-WASM (single-threaded) inside the engine worker. The bundles are bundled by Vite. */
export async function openBrowserDb(): Promise<EngineDb> {
  const duckdb = await import('@duckdb/duckdb-wasm');
  const bundle = await pickBundle(
    (b) => duckdb.selectBundle(b),
    async () => {
      const [wasm, worker] = await Promise.all([
        import('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url'),
        import('@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url'),
      ]);
      return { mainModule: wasm.default, mainWorker: worker.default };
    },
    async () => {
      const [wasm, worker] = await Promise.all([
        import('@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url'),
        import('@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url'),
      ]);
      return { mainModule: wasm.default, mainWorker: worker.default };
    },
  );
  const inner = new Worker(bundle.mainWorker as string);
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), inner);
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
  const conn = await db.connect();
  return {
    async query(sql) {
      const table = await conn.query(sql);
      return table.toArray().map((r: { toJSON(): Record<string, unknown> }) => normalizeRow(r.toJSON()));
    },
    async exec(sql) {
      await conn.query(sql);
    },
    async registerFile(name, bytes) {
      await db.registerFileBuffer(name, bytes);
      return name;
    },
    async dropFile(name) {
      await db.dropFile(name);
    },
    async version() {
      const r = await conn.query('SELECT version() AS v');
      return String(r.toArray()[0]?.toJSON().v ?? 'unknown');
    },
    async close() {
      await conn.close();
      await db.terminate();
      inner.terminate();
    },
  };
}
