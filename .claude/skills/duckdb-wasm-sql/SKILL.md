---
name: duckdb-wasm-sql
description: "DuckDB SQL and DuckDB-WASM in Mise: loading bundles in a worker, registering files, SUMMARIZE, spilling, streaming results."
when_to_use: "Use when writing any DuckDB query or touching the in-browser engine (worker, file registration, memory, exports)."
user-invocable: false
---

# DuckDB SQL and DuckDB-WASM

Docs: https://duckdb.org/docs/api/wasm/overview · details in `docs/02-browser-data-engine.md`.

## Setup (decision D9)
- `@duckdb/duckdb-wasm` **single-threaded bundle in a Web Worker**; no COOP/COEP headers.
- **Self-host the bundles** (Vite `?url` imports) so the PWA works offline; never jsDelivr.
  CSP needs `'wasm-unsafe-eval'` and `worker-src 'self' blob:`.
- `apache-arrow` major must match DuckDB-WASM's (currently ^17), or Arrow inserts fail silently.
```ts
const bundle = await duckdb.selectBundle(MANUAL_BUNDLES);
const db = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(), new Worker(bundle.mainWorker!));
await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
```

## Files in
- CSV: `registerFileHandle('input.csv', file, DuckDBDataProtocol.BROWSER_FILEREADER, true)` then
  `read_csv('input.csv', auto_detect=true)`. Keep an `all_varchar=true` copy to *measure* type problems.
- XLSX: SheetJS in the worker → CSV → `registerFileText` (see `file-parsing`).
- Add a stable row id at load: `ROW_NUMBER() OVER () AS _mise_row` (before/after diffs).

## Limits
- Wasm memory cap 4 GB (phones much less). Spills to `js_buffer://tmp` (or OPFS).
- Stream big results with `conn.send()`; UI and charts get **aggregates only** (GROUP BY, LIMIT).
- Soft limits shown in the UI (D8): 50 MB CSV / 10 MB XLSX on mobile; ~500 / 50 MB desktop.
  Catch OOM errors → friendly "too large for this device" + "sample first N rows".

## SQL conventions
- Profile with `SUMMARIZE raw;` plus named check queries (missing, dupes, types, categories, IQR).
- Every query that produces a shown number is stored as a **named SQL string** for "Show your work".
- Quote identifiers with `"..."` (escape `"` as `""`); never interpolate user values into SQL
  without escaping; prefer prepared statements for literals.
- Use `quantile_cont` for percentiles (matches M `PercentileMode.ExcelInc`; verify in golden tests).
- Recipe steps: `CREATE OR REPLACE TABLE step_n AS SELECT ... FROM step_{n-1}`.
- Exports: `COPY t TO 'x.csv' (HEADER)` into the virtual FS, then read bytes for the zip.
