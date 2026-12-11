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
  The harness pins `@duckdb/duckdb-wasm` 1.32.0 (measured there); duckdb.org lists 2.x as stable: check before pinning.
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
- Use `quantile_cont(c::DOUBLE, ...)` for percentiles (matches M `PercentileMode.ExcelInc`); **always cast to
  DOUBLE**: on a DECIMAL column it returns a DECIMAL and rounds the quartile (1.00..1.03 gives q25 `1.00`, not `1.0075`).
- **DECIMAL through Arrow in JS arrives as the unscaled integer** (`2550` for `25.50`; `SUMMARIZE` percentages too):
  cast to `VARCHAR` or `DOUBLE` in SQL before a number reaches the UI.
- **Trim:** never bare `trim(x)` (it keeps tab, LF, VT, FF, CR, U+0085, U+2028, U+2029). Use the `mise_trim`
  macro with the 25 `White_Space` code points (docs/02 "Trim", ADR 0007).
- Casts: strict number grammar per recorded format, `BIGINT` only if every value is whole, else `DECIMAL(p,s)`;
  `TRY_CAST('2.5' AS BIGINT)` is 3 and `TRY_CAST('007' AS BIGINT)` is 7, so never rely on it (D14).
- Dates: `try_strptime(c, [formats])` returns the **first** matching format, so a list with both `%d/%m/%Y` and
  `%m/%d/%Y` is a silent guess; the order comes from the recipe (D13).
- Recipe steps: `CREATE OR REPLACE TABLE step_n AS SELECT ... FROM step_{n-1}`.
- Exports: `COPY t TO 'x.csv' (HEADER)` into the virtual FS, then read bytes for the zip.
