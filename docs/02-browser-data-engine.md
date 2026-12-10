# 02: Profile, score and clean data in the browser

## Stack

- **DuckDB-WASM** (`@duckdb/duckdb-wasm`, stable client 2.0.1 at research time) runs a full
  DuckDB engine in the browser, with no server and no data leaving the device. It uses
  Apache Arrow for import and results.
- **SheetJS Community Edition** (`xlsx`, 0.20.3 from `https://cdn.sheetjs.com/`, not the
  stale npm registry copy) parses `.xlsx/.xls/.ods`. DuckDB-WASM's `excel` extension only adds
  Excel-style *format strings*. It does not read workbooks in the browser, so Excel goes
  SheetJS → CSV (or Arrow) → DuckDB.
- Both run inside a **Web Worker** so the UI stays responsive on phones.

### Loading DuckDB-WASM

```ts
import * as duckdb from '@duckdb/duckdb-wasm';
// Self-host the bundles (Vite ?url imports) rather than jsDelivr, so the PWA works offline
const bundle = await duckdb.selectBundle(MANUAL_BUNDLES);
const worker = new Worker(bundle.mainWorker!);
const db = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(), worker);
await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
const conn = await db.connect();
```

### Getting a file in

- CSV: `db.registerFileHandle('input.csv', file, DuckDBDataProtocol.BROWSER_FILEREADER, true)`,
  then `CREATE TABLE raw AS SELECT * FROM read_csv('input.csv', auto_detect=true, all_varchar=false)`.
  DuckDB's CSV sniffer detects the delimiter, quoting, header and types.
  **Also load an `all_varchar=true` copy** (or keep the raw strings) so we can *measure*
  type problems such as "12,5" or "N/A" instead of letting the sniffer hide them.
- Excel: in the worker, `XLSX.read(arrayBuffer, {dense: true, cellDates: true})`, pick the sheet,
  then `XLSX.utils.sheet_to_csv` → `db.registerFileText` → `read_csv`. Show a sheet picker when
  there are several sheets, and detect header rows that are not on row 1. Messy exports often
  have title rows.
- Arrow: `conn.insertArrowTable` requires the **same major `apache-arrow` version** DuckDB-WASM
  depends on (currently ^17). Otherwise inserts fail silently.

## Limits (file size and memory)

| Constraint | Fact | Source |
|---|---|---|
| Wasm memory | Capped at **4 GB**, and browsers may impose stricter limits | DuckDB-WASM overview/troubleshoot |
| Spilling | DuckDB-WASM spills to `js_buffer://tmp` by default. It can spill to OPFS (`opfs://...`). | Troubleshoot |
| Threads | Single-threaded by default. The multi-threaded bundle needs cross-origin isolation (COOP/COEP headers) and is experimental. | Troubleshoot |
| Big results | Stream with `conn.send()` instead of `conn.query()` | Troubleshoot |
| Netlify | Irrelevant: files never go to a Function (6 MB buffered payload limit) | 07 |

**Practical limits (heuristics we must measure in testing, see 09):**

| Device | CSV soft limit | XLSX soft limit | Why |
|---|---|---|---|
| Mid-range Android / iPhone | about 50 MB | about 10 MB | Mobile Safari kills tabs that use too much memory. SheetJS holds the whole workbook in memory, and XLSX expands several times when unzipped. |
| Desktop | about 500 MB | about 50 MB | The 4 GB Wasm cap is shared with intermediate data |

The UI checks `file.size` before loading, warns above the soft limit, and offers "sample
first N rows" (`read_csv(..., sample_size)` / `LIMIT`) for profiling huge files. A DuckDB
error is caught and turned into a friendly "file too large for this device" message.

## Profiling

One pass gives most column statistics:

```sql
SUMMARIZE raw;  -- column_name, column_type, min, max, approx_unique, avg, std, q25, q50, q75, count, null_percentage
```

Additional checks per column (each kept as a named SQL snippet so "Show your work" can display it):

| Check | SQL idea |
|---|---|
| Missing (incl. pseudo-nulls) | `COUNT(*) FILTER (WHERE c IS NULL OR trim(c::VARCHAR) IN ('', 'NA', 'N/A', 'null', '-', '#N/A'))` |
| Exact duplicate rows | `SELECT (SELECT count(*) FROM raw) - (SELECT count(*) FROM (SELECT DISTINCT * FROM raw))`. Do not use `count(DISTINCT (COLUMNS(*)))` or `hash(COLUMNS(*))`: `COLUMNS(*)` expands to one expression per column, not one per row (verified in `knowledge/data-profiling-engineer/examples/01-profile-messy-csv.mjs`). |
| Key duplicates | Duplicates on an ID-like column (name matches `id|code|mã` and approx_unique ≈ count) |
| Wrong type | On the varchar copy: share of non-null values where `TRY_CAST(c AS DOUBLE) IS NULL` versus the share that parses, and the same for `DATE`/`TIMESTAMP` with common VN/US formats (`strptime(c, ['%d/%m/%Y','%m/%d/%Y','%Y-%m-%d'])`). Flag "mostly numeric stored as text" and "decimal comma". |
| Inconsistent categories | `lower(trim(c))` distinct count < raw distinct count, which signals casing or whitespace variants |
| Outliers | IQR rule: `q1 - 1.5*IQR`, `q3 + 1.5*IQR` (robust, explainable for Learn mode). Optionally add a z-score for near-normal data. |
| Constant / empty columns | `approx_unique <= 1` |

## Data Health Score (0-100)

Use a transparent, explainable formula. Learn mode shows the breakdown.

```
score = 100 − Σ penalty(issue)
penalty = weight(type) × severity(affected share) × importance(column)
```

| Issue | Weight (max points) | Severity |
|---|---|---|
| Missing values | 30 | share of missing cells overall (column-weighted) |
| Duplicate rows | 20 | share of duplicate rows |
| Wrong / mixed types | 25 | share of columns with > 5 % unparseable values in their dominant type |
| Outliers | 10 | share of numeric cells outside the IQR fences (capped) |
| Inconsistent categories / whitespace | 10 | share of categorical columns affected |
| Structural (empty columns, bad header) | 5 | binary per issue |

- Clamp to 0-100 and band it: ≥ 90 "Ready to cook", 70–89 "Needs a little prep", < 70 "Needs prep".
- Every issue card has `{id, title_en, title_vi, why_it_matters_en/vi (Learn mode), affected_count,
  example_values, sql, fix_step}`. Severity is computed in code. Text is a static template,
  so no AI is needed for the score.
- Keep the weights in one config file with golden tests (09) so the score stays stable
  across releases.

## Auto-Clean

Auto-Clean = apply the default fix for each detected issue, as **recipe steps** (below), then
show **before/after**: the score before and after, row counts, and a side-by-side sample with
changed cells highlighted (`EXCEPT` / anti-join on a row id added at load: `ROW_NUMBER() OVER () AS _mise_row`).

Default fixes (conservative, never destructive without showing):

| Issue | Default step | DuckDB SQL |
|---|---|---|
| Whitespace | `trim` | `trim(c)` |
| Pseudo-nulls | `nullify_tokens` | `NULLIF(...)` / `CASE WHEN trim(c) IN (...) THEN NULL ELSE c END` |
| Text numbers / decimal comma | `cast` | `TRY_CAST(replace(c, ',', '.') AS DOUBLE)` (only when the locale is detected) |
| Text dates | `parse_date` | `try_strptime(c, '<detected format>')::DATE` |
| Exact duplicate rows | `dedupe` | `SELECT DISTINCT * EXCLUDE (_mise_row) ...` |
| Category variants | `standardize_case` | `upper(trim(c))` or a mapping table |
| Missing numeric | `fill` (median) *or flag only* | `COALESCE(c, median)`, opt-in because filling can bias analysis (explained in Learn mode) |
| Outliers | `flag` (add `is_outlier_c`) by default. `cap` is opt-in. | `LEAST(GREATEST(c, lo), hi)` |

## Cleaning Recipe (replayable)

A recipe is **data, not code**: an ordered list of typed steps. The same JSON drives
DuckDB SQL (in the app), Power Query M (export) and the Learn-mode explanation.

```json
{
  "mise_recipe": 1,
  "name": "Monthly sales export",
  "created": "2026-12-10T10:00:00Z",
  "source": {
    "kind": "csv", "delimiter": ",", "encoding": "utf-8", "header_row": 1, "sheet": null,
    "expected_columns": [{"name": "Order Date", "type": "date"}, {"name": "Amount", "type": "double"}]
  },
  "steps": [
    {"id": "s1", "op": "trim", "columns": ["Customer", "Region"]},
    {"id": "s2", "op": "nullify_tokens", "columns": ["*"], "tokens": ["", "N/A", "-"]},
    {"id": "s3", "op": "parse_date", "column": "Order Date", "format": "%d/%m/%Y"},
    {"id": "s4", "op": "cast", "column": "Amount", "to": "double", "decimal": ","},
    {"id": "s5", "op": "dedupe", "columns": null},
    {"id": "s6", "op": "cap_outliers", "column": "Amount", "method": "iqr", "k": 1.5, "recompute": true}
  ],
  "dashboard": {"kpis": ["sum:Amount", "count:*"], "trend": "Order Date", "breakdown": "Region"}
}
```

Replay rules:
1. **Schema check first.** Compare `expected_columns` with the new file and report
   missing, renamed or extra columns before running. Offer a rename mapping and store it in the
   recipe.
2. Each step compiles to one SQL `CREATE OR REPLACE TABLE step_n AS SELECT ... FROM step_{n-1}`.
   Keeping intermediate tables makes before/after previews and undo trivial (drop later steps).
3. Steps record **parameters, not results**. `recompute: true` thresholds (IQR, median) are
   recomputed on the new file. A frozen value is stored only if the user pins it.
4. Recipes live in IndexedDB (local) and export/import as `.mise.json`. There are no accounts.
5. Version the schema (`mise_recipe: 1`) and write migrations when ops change.

## Translating a recipe to Power Query M

The export is a single `let ... in` query the user pastes into **Power Query → Advanced Editor**.
Each step becomes one named M step. Mapping:

| Recipe op | Power Query M |
|---|---|
| source csv | `Source = Csv.Document(File.Contents(FilePath), [Delimiter=",", Encoding=65001, QuoteStyle=QuoteStyle.Csv]), Promoted = Table.PromoteHeaders(Source, [PromoteAllScalars=true])` |
| source xlsx | `Source = Excel.Workbook(File.Contents(FilePath), null, true), Sheet = Source{[Item="Sheet1",Kind="Sheet"]}[Data], Promoted = Table.PromoteHeaders(Sheet, [PromoteAllScalars=true])` |
| trim | `Table.TransformColumns(prev, {{"Customer", Text.Trim, type text}, ...})` |
| nullify_tokens | `Table.ReplaceValue(prev, "N/A", null, Replacer.ReplaceValue, {"Col"})` (one per token) |
| parse_date (dd/MM/yyyy) | `Table.TransformColumnTypes(prev, {{"Order Date", type date}}, "vi-VN")`. The culture argument handles day-first dates. |
| cast with decimal comma | `Table.TransformColumnTypes(prev, {{"Amount", type number}}, "vi-VN")` |
| dedupe (all columns) | `Table.Distinct(prev)` |
| dedupe (key) | `Table.Distinct(prev, {"Order ID"})` |
| standardize_case | `Table.TransformColumns(prev, {{"Region", Text.Upper, type text}})` |
| fill (median) | `Median = List.Median(List.RemoveNulls(prev[Amount])), Filled = Table.ReplaceValue(prev, null, Median, Replacer.ReplaceValue, {"Amount"})` |
| fill down | `Table.FillDown(prev, {"Col"})` |
| remove rows with null | `Table.SelectRows(prev, each [Amount] <> null)` |
| cap_outliers (iqr, recompute) | `Vals = List.RemoveNulls(prev[Amount]), Q1 = List.Percentile(Vals, 0.25), Q3 = List.Percentile(Vals, 0.75), Lo = Q1 - 1.5*(Q3-Q1), Hi = Q3 + 1.5*(Q3-Q1), Capped = Table.TransformColumns(prev, {{"Amount", each if _ = null then null else List.Min({List.Max({_, Lo}), Hi}), type number}})` |
| rename | `Table.RenameColumns(prev, {{"old", "new"}})` |
| remove columns | `Table.RemoveColumns(prev, {"Col"})` |

Notes:
- Quote identifiers with `#"Step name"` when they contain spaces. Escape `"` in names as `""`.
- `FilePath` is a parameter at the top (`FilePath = "C:\data\sales.csv"`) so users swap
  the file monthly. Better still, emit it as a Power Query parameter in the PBIP/TMDL kit (04).
- **Percentile semantics differ** between DuckDB `quantile_cont` and M `List.Percentile` defaults.
  Use `quantile_cont` (linear interpolation) and pass `[PercentileMode=PercentileMode.ExcelInc]`
  in M (ExcelInc is also M's default, per the List.Percentile reference). Verified in
  `knowledge/bi-expert/examples/02-iqr-fences-match-power-query.md`.
- The generator is **template-based TypeScript**, not an LLM. Every op has one emitter
  function and a golden-file test.

## Decisions

- DuckDB-WASM in a worker with self-hosted bundles. Single-threaded build (no COOP/COEP).
- SheetJS (from the SheetJS CDN tarball, vendored) for Excel → CSV.
- Profiling with `SUMMARIZE` + named check queries. The score uses a fixed weighted formula.
- Recipe = versioned JSON of ops. Compile to DuckDB SQL and Power Query M with emitters
  and golden tests.
- Soft size limits: 50 MB CSV / 10 MB XLSX on mobile, measured in E2E tests.

## Sources

- DuckDB-WASM overview (limitations: single thread, 4 GB): https://duckdb.org/docs/stable/clients/wasm/overview
- DuckDB-WASM Import Data (register*/insert* APIs, Arrow version warning): https://duckdb.org/docs/2.0/clients/wasm/data_ingestion
- DuckDB-WASM Extensions (excel = format strings, httpfs differences): https://duckdb.org/docs/2.0/clients/wasm/extensions
- DuckDB-WASM Troubleshoot (memory, spilling, OPFS, threading): https://duckdb.org/docs/2.0/clients/wasm/troubleshoot
- DuckDB SUMMARIZE: https://duckdb.org/docs/stable/guides/meta/summarize
- DuckDB CSV auto-detection: https://duckdb.org/docs/stable/data/csv/auto_detection
- SheetJS installation (use cdn.sheetjs.com, 0.20.3): https://docs.sheetjs.com/docs/getting-started/installation/frameworks
- SheetJS parse options: https://docs.sheetjs.com/docs/api/parse-options
- Power Query M function reference: https://learn.microsoft.com/en-us/powerquery-m/power-query-m-function-reference
- Table.TransformColumnTypes (culture argument): https://learn.microsoft.com/en-us/powerquery-m/table-transformcolumntypes
- Table.Distinct: https://learn.microsoft.com/en-us/powerquery-m/table-distinct
- List.Percentile: https://learn.microsoft.com/en-us/powerquery-m/list-percentile
- Csv.Document: https://learn.microsoft.com/en-us/powerquery-m/csv-document
