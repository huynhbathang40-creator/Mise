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

## Measured engine behaviours that decide SQL/M parity (added 2026-12-11)
Sources: **measured** in `@duckdb/duckdb-wasm` 1.32.0 (engine v1.4.3) by `examples/04-engine-gotchas.mjs` (passes) and
docs/02 (DP1, same version, 2026-12-11). The official pages could **not** be re-read on 2026-12-11 (duckdb.org did not
resolve from the meta-agent's session); re-check them before relying on version-specific wording:
https://duckdb.org/docs/stable/sql/functions/aggregates (quantile), https://duckdb.org/docs/stable/sql/data_types/numeric
(DECIMAL, casts), https://duckdb.org/docs/stable/sql/functions/text (trim), https://duckdb.org/docs/stable/sql/functions/dateformat
(strptime). The trim set comes from Unicode `PropList.txt`: https://www.unicode.org/Public/UCD/latest/ucd/PropList.txt.

| Behaviour (measured) | Rule for Mise |
|---|---|
| `quantile_cont` on `DECIMAL(6,2)` values 1.00, 1.01, 1.02, 1.03 gives q25 `1.00` (a DECIMAL, rounded to scale 2); on `::DOUBLE` it gives `1.0075` | **Always `quantile_cont(c::DOUBLE, …)`** for IQR fences and caps, or the fences move and differ from M's `List.Percentile` |
| A `DECIMAL` read through Arrow in JS gives the **unscaled integer** (`25.50::DECIMAL(6,2)` → `2550`; `SUMMARIZE` percentages too) | Cast to `DOUBLE` or `VARCHAR` in SQL before a number reaches the UI or a fact |
| `trim(x)` without a second argument **keeps** U+0009-U+000D, U+0085, U+2028, U+2029; removes the other 17 White_Space chars | Never bare `trim(x)`. Use the `mise_trim` macro with the 25 code points (it keeps inner spaces, keeps `NULL`, leaves U+200B and U+FEFF alone) |
| `TRY_CAST('2.5' AS BIGINT)` = `3` (rounds); `TRY_CAST('007' AS BIGINT)` = `7`; a 20-digit value → `NULL` | Integer only if **every** non-missing value is whole (D14a), `DECIMAL(p,0)` above 18 digits, leading zeros keep the column as text |
| `try_strptime('05/11/2026', ['%d/%m/%Y','%m/%d/%Y'])` = 5 Nov; reversed list = 11 May; `'11/25/2026'` with `%d/%m/%Y` = `NULL` | The first matching format wins, so a list holding both orders is a silent guess (rejected by the recipe schema, D13); a contradicting value on replay must stop with a question, not become empty |
