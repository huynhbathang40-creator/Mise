# DuckDB-WASM reference notes (duckdb.org)

Retrieved: 2026-12-10

## Overview and limitations
Source: https://duckdb.org/docs/stable/clients/wasm/overview
- DuckDB compiled to WebAssembly: a full engine in the browser, with no server and no data leaving the machine.
- npm package `@duckdb/duckdb-wasm`. `npm install @duckdb/duckdb-wasm` gets the stable `latest` tag; `@next` tracks `main` and is for testing only.
- The docs page says "the latest stable version of the DuckDB WebAssembly client is 2.0.1". **But on 2026-12-10 the npm
  registry this repo uses served `1.32.0` (`latest` dist-tag `1.33.1-dev57.0`).** Pin what `npm view` shows and
  re-check before upgrading. The examples here ran on `@duckdb/duckdb-wasm@1.32.0` (engine `v1.4.3`).
- Uses **Apache Arrow** for import and for query results.
- Limitations:
  - **Single thread by default.** Multithreading is experimental and needs cross-origin isolation.
  - **Memory: WebAssembly caps memory at 4 GB**, and browsers may impose stricter limits.
  - Intermediate data that does not fit is spilled to a temporary directory.

## Import data
Source: https://duckdb.org/docs/2.0/clients/wasm/data_ingestion
- Importing takes two steps:
  1. **register** the file in the virtual file system: `registerFileBuffer`, `registerFileHandle`, `registerFileText` or `registerFileURL`;
  2. **insert** it (`insertCSVFromPath`, `insertJSONFromPath`, `insertArrowTable`, `insertArrowFromIPCStream`), or query it with SQL.
- Open a connection with `await db.connect()`. **Close it with `await conn.close()` to release memory.**
- **Warning:** use the same major version of `apache-arrow` as DuckDB-Wasm (currently `^17`). A newer major breaks Arrow inserts.
- CSV:
  ```js
  await db.registerFileText('data.csv', csvContent);
  await conn.insertCSVFromPath('data.csv', { schema: 'main', name: 'foo', detect: false, header: false, delimiter: '|', columns: {...} });
  ```
  With SQL instead: `CREATE TABLE t AS SELECT * FROM read_csv('data.csv', ...)`. This is what Mise uses, because SQL gives full control over the sniffer.
- Local file picked by the user:
  `await db.registerFileHandle('local.parquet', pickedFile, DuckDBDataProtocol.BROWSER_FILEREADER, true);`
  The same call works for CSV, and the file is read lazily from the `File`.
- Remote reads (`registerFileURL`, httpfs) are subject to **CORS**. Mise does not read remote files from the browser;
  World Bank data comes from our own `/api/worldbank`.

## Troubleshoot
Source: https://duckdb.org/docs/2.0/clients/wasm/troubleshoot
- **Out of memory:**
  - The 4 GB Wasm limit applies, and browsers may enforce less. Spilling is controlled by the `spill` and `temporaryDirectory` config fields.
  - **Stream large results with `send()` instead of `query()`.**
  - Read only the columns and rows you need.
- **Threading:** the threaded bundle needs `SharedArrayBuffer`, which only cross-origin-isolated pages (COOP/COEP) get.
  Mise uses the single-threaded bundle (D9), so there are no COOP/COEP headers.
- Remote-file pitfalls: `http://` URLs can be rewritten wrongly, and range requests can fail on Firefox. These don't apply to Mise.

## Extensions
Source: https://duckdb.org/docs/2.0/clients/wasm/extensions
- Extensions are fetched over the network when loaded, and are signed.
- **`excel` = "Adds support for Excel-like format strings".** It does **not** read `.xlsx` workbooks. Mise parses Excel
  with SheetJS (see `sheetjs.md`).
- To stay offline-capable, Mise uses only built-in functionality (CSV reader, SQL). If an extension is ever needed,
  self-host it and add it to the service-worker precache.

## Bundle selection (as run in `knowledge/_harness/runner.html`)
```js
import * as duckdb from '@duckdb/duckdb-wasm';
const MANUAL_BUNDLES = {
  mvp: { mainModule: mvpWasmUrl, mainWorker: mvpWorkerUrl },  // self-hosted (Vite ?url imports)
  eh:  { mainModule: ehWasmUrl,  mainWorker: ehWorkerUrl },
};
const bundle = await duckdb.selectBundle(MANUAL_BUNDLES);
const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), new Worker(bundle.mainWorker));
await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
```
The module imports `apache-arrow` as a bare specifier, so a bundler such as Vite (or an import map) has to resolve it.
