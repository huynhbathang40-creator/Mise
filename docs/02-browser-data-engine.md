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
- Excel: in the worker, `XLSX.read(arrayBuffer, {dense: true, cellNF: true, cellText: false, cellDates: false, sheets: <chosen>})`,
  pick the sheet, then Mise's own typed-cell writer (not `sheet_to_csv`) → `db.registerFileText` → `read_csv(..., all_varchar = true)`.
  The writer exists so that DuckDB and Power Query's `Excel.Workbook` see the same values; see "Excel files: the SheetJS
  export contract". Show a sheet picker when there are several sheets, and detect header rows that are not on row 1.
  Messy exports often have title rows.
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
| Missing (incl. pseudo-nulls) | `COUNT(*) FILTER (WHERE c IS NULL OR mise_trim(c) IN ('', 'NA', 'N/A', 'null', '-', '#N/A'))`. `mise_trim` is the one trim function defined under "Trim" below; the token list comes from the config file (exact-case match). |
| Exact duplicate rows | `SELECT (SELECT count(*) FROM raw) - (SELECT count(*) FROM (SELECT DISTINCT * FROM raw))`. Do not use `count(DISTINCT (COLUMNS(*)))` or `hash(COLUMNS(*))`: `COLUMNS(*)` expands to one expression per column, not one per row (verified in `knowledge/data-profiling-engineer/examples/01-profile-messy-csv.mjs`). |
| Key duplicates | Duplicates on an ID-like column (name matches `id|code|mã` and approx_unique ≈ count) |
| Wrong type | On the varchar copy: share of non-missing values that do not parse in the column's dominant type. Numbers parse with the strict grammar under "Numbers" below, so `1,234.5` and `12,5` count as numbers, not as text. Dates parse if they fit any known format, in either day/month order, so the score never depends on a guessed order (see "Ambiguous dates"); the date parse is the guarded one (`mise_year_ok(try_strptime(mise_trim(c), f))`: exactly 4-digit years, so `5/11/26` is not a date). Flag "mostly numeric stored as text", "decimal comma" and "mixed date formats". |
| Inconsistent categories | `lower(mise_trim(c))` distinct count < raw distinct count, or any value with `c <> mise_trim(c)`: casing or whitespace variants |
| Outliers | IQR rule: `q1 - 1.5*IQR`, `q3 + 1.5*IQR` (robust, explainable for Learn mode). **Always `quantile_cont(c::DOUBLE, ...)`**: on a DECIMAL column DuckDB returns a DECIMAL and rounds the interpolated quartile (measured: values 1.00, 1.01, 1.02, 1.03 give q25 `1.00` as DECIMAL(6,2) but `1.0075` as DOUBLE), which would move the fences and differ from Power Query. A value is an outlier only if `c::DOUBLE < lo OR c::DOUBLE > hi` (strict; NULL stays NULL), with `lo = q1 - k*(q3 - q1)` and `hi = q3 + k*(q3 - q1)` in exactly this order of operations, the same as the M text in 04. DuckDB 1.4.3 interpolates a quantile as `lo*(1-f) + hi*f` (1200 of 1200 random quantiles bit-identical); the other textbook form `lo + f*(hi-lo)` differs in the last bit in 63 of 1200. |
| Constant / empty columns | `approx_unique <= 1` |

## Data Health Score (0-100) (D12)

The score is pure code, with no AI. It is transparent and Learn mode shows the breakdown.

```
penalty(issue) = weight(issue) × severity(issue) × importance        importance = 1 for every column (D12)
score          = clamp(100 − Σ penalty, 0, 100), rounded half-up to 1 decimal
```

**Severity is the share of the data affected, from 0 to 1.** `severity = min(1, affected / denominator)`,
and it is `0` when the denominator is `0`. Every column counts the same, so a column's weight in the score is
only its share of the cells, rows or columns. No per-column importance table exists.

| Issue (`id`) | Weight | Affected ÷ denominator | Counted in |
|---|---|---|---|
| Missing values (`missing_values`) | 30 | missing cells ÷ (rows × columns). A cell is missing if it is NULL or its `mise_trim` value is one of the missing tokens. | all columns |
| Duplicate rows (`duplicate_rows`) | 20 | (rows − distinct rows) ÷ rows | whole row |
| Wrong or mixed types (`wrong_or_mixed_types`) | 25 | columns with more than 5 % of non-missing values not parsing in their dominant type ÷ columns | all columns |
| Outliers (`outliers`) | 10 | numeric cells outside the 1.5 × IQR fences ÷ non-missing numeric cells | numeric columns that are not ID-like |
| Inconsistent categories (`inconsistent_categories`) | 10 | text columns with case or whitespace variants ÷ text columns | text columns (dominant type text) |
| Structure (`structure`) | 5 | columns with a structural problem ÷ columns. Problems: every value missing, blank header, duplicate header, generated header (`Column1`, `Unnamed: 0`). | all columns |

The weights add up to 100, so only a file that is wrong in every way scores 0. Bands are applied to the
**rounded** score, so the number the user sees and the band always agree: **90 and up "Ready to cook"**,
**70 to 89.9 "Needs a little prep"**, **below 70 "Needs prep"** (EN and VI texts live with the issue cards).

Decisions that fall out of "share affected":
- No intermediate rounding. Penalties keep full precision and only the final score is rounded. `score.json`
  stores penalties to 4 decimals for display, and the golden test compares the score, not the penalties' last digit.
- The "dominant type" of a column is the type (number, or one of the date formats) that parses the most
  non-missing values, and only if it parses at least 50 % of them. Otherwise the column is text.
- ID-like columns (the column name, split on non-letters and camelCase, contains a token `id`, `ids`, `code`,
  `sku`, `key` or `mã`) are excluded from outliers. The demo run used the looser `/id|code|sku/i`, which also
  matches `Paid` and `Valid`. The tighter rule is the spec, and the golden set gets a `Paid` column to pin it.
- A numeric or date column whose separator or day/month order is **not yet confirmed** (see D13 and D14 below) is
  counted as a normal typed column for "wrong types" (it parses in at least one reading), and is left out of the
  outlier check until the user confirms. The score is shown as provisional until then, and the after-clean score is
  exact. This keeps the score from depending on a guess.
- The "after" score runs the same checks on the final step table rendered to text (`::VARCHAR`; dates as
  ISO), so before and after use identical SQL.
- Structure is a share of columns, not "binary per issue" as the older skill text says. D12 says severity is the
  share of data affected, and no fixture exercises a structure problem yet (open item for the owner below).

### One config file for everything the score depends on

Proposed path: **`src/engine/config/health-score.json`**, validated with zod at load (`healthScoreConfigSchema`),
imported by the engine and by the golden tests. The Architect's ADR 0006 decides the final path and shape. Changing
any value is an owner-visible change: bump `version`, update the goldens in the same commit and note it in `docs/`.

```json
{
  "version": 1,
  "importance": "equal",
  "weights": { "missing_values": 30, "duplicate_rows": 20, "wrong_or_mixed_types": 25,
               "outliers": 10, "inconsistent_categories": 10, "structure": 5 },
  "bands": [ { "id": "ready_to_cook", "min": 90 }, { "id": "needs_a_little_prep", "min": 70 },
             { "id": "needs_prep", "min": 0 } ],
  "tokens": { "missing": ["", "NA", "N/A", "null", "-", "#N/A"] },
  "thresholds": { "types_unparseable_share": 0.05, "dominant_type_min_share": 0.5, "outlier_iqr_k": 1.5,
                  "id_like_tokens": ["id", "ids", "code", "sku", "key", "mã"] },
  "rounding": { "score_decimals": 1 }
}
```
- zod refinements: weights sum to exactly 100, bands sorted by `min` descending and ending at 0, tokens unique.
- The token list is the **default** for the `nullify_tokens` op. The recipe stores the list it actually used, so
  replay does not change if the config changes later.
- Token matching is exact-case after `mise_trim`, as in Power Query's `List.Contains`, so `NULL` and `n/a` are not
  tokens today. That is a known gap, listed under open items.
- The trim character set is **not** in this file. It is part of the recipe format (see "Trim"), because it
  changes what a recipe does.

### Output (`score.json`) and golden fixtures

```json
{ "config_version": 1, "rows": 16, "columns": 7,
  "issues": [ { "id": "missing_values", "affected": 3, "denominator": 112, "severity": 0.0268,
                "weight": 30, "importance": 1, "penalty": 0.8036, "sql": "missing_cells" } ],
  "penalty_total": 13.875, "score": 86.1, "band": "needs_a_little_prep" }
```
Each issue's `sql` points at the named query kept for "Show your work". Every issue card keeps
`{id, title_en, title_vi, why_it_matters_en/vi, affected_count, example_values, sql, fix_step}`. Severity and text are
static code and templates, so no AI is involved. `example_values` stay on the device.

Golden files (Vitest snapshots, per the test skill), one folder per fixture, `tests/fixtures/<name>.csv` and
`tests/golden/<name>/`:

| File | Content |
|---|---|
| `profile.json` | `SUMMARIZE` rows plus every named check result and its SQL |
| `score.json`, `score.after.json` | the score before and after Auto-Clean |
| `recipe.json`, `recipe.sql` | the recipe Auto-Clean builds and its compiled SQL (header holds `mise_trim`) |

**First fixture: `sales_messy.csv`**, the 16-row, 7-column file from interview 02 (copied exactly). It has 3
missing cells, 2 duplicate rows, three date formats, 1 outlier and two inconsistent text columns.

### Re-run under the exact D12 rule

Run on 2026-12-11 in real DuckDB-WASM (`@duckdb/duckdb-wasm` 1.32.0, the version in `knowledge/_harness`) in headless
Chromium, with every number computed by the SQL above. The scratch script is outside the repo. It ran the 9-step recipe
from interview 02 with D13 and D14 applied (trim with the `mise_trim` set, `Amount` cast to `DECIMAL(6,2)`,
`Order ID` and `Quantity` to `BIGINT`, outlier fences from `quantile_cont(... ::DOUBLE)`, day-first order recorded for
`Order Date`). The result is the same as interview 02:

| Issue | Before: affected ÷ denominator | Severity | Weight | Penalty | After: affected ÷ denominator | Penalty |
|---|---|---|---|---|---|---|
| Missing values | 3 ÷ 112 | 0.0268 | 30 | 0.8036 | 3 ÷ 98 | 0.9184 |
| Duplicate rows | 2 ÷ 16 | 0.1250 | 20 | 2.5000 | 0 ÷ 14 | 0 |
| Wrong or mixed types | 1 ÷ 7 (`Order Date`) | 0.1429 | 25 | 3.5714 | 0 ÷ 7 | 0 |
| Outliers | 1 ÷ 30 | 0.0333 | 10 | 0.3333 | 2 ÷ 26 | 0.7692 |
| Inconsistent categories | 2 ÷ 3 (`Customer`, `Region`) | 0.6667 | 10 | 6.6667 | 0 ÷ 3 | 0 |
| Structure | 0 ÷ 7 | 0 | 5 | 0 | 0 ÷ 7 | 0 |
| **Total** | | | | **13.875 → score 86.1, "Needs a little prep"** | | **1.6876 → score 98.3, "Ready to cook"** |

- After cleaning there are 14 rows. The only penalties left are the 3 missing cells, which are kept on purpose,
  and 2 outliers (48.00 and 9999.00, because the fences are recomputed on the deduplicated rows; see interview 02).
- The outlier denominators are 30 before (16 `Quantity` + 14 non-missing `Amount`) and 26 after
  (14 + 12). `Order ID` is ID-like and excluded.
- Using `DECIMAL(6,2)` instead of the demo's `DOUBLE` for `Amount` changes nothing in the score, because the fences
  are computed on `::DOUBLE`.
- The shared engine gotcha: reading a DECIMAL through Arrow in JS gives the unscaled integer (`2550` for `25.50`).
  Cast to `VARCHAR` or `DOUBLE` in SQL before a number reaches the UI.
- The 3 existing examples in `knowledge/data-profiling-engineer/examples/` still pass
  (`node knowledge/_harness/run-all.cjs data-profiling-engineer`: 3/3).

### Re-run 2: after the Power Query parity changes (2026-12-11)

Same fixture, same engine (`@duckdb/duckdb-wasm` 1.32.0, headless Chromium), run again with the compile rules from
"Parity with Power Query M" below: `mise_trim` read by the date and number parsers, the per-format year guard, the strict
number grammar and the guarded integer cast, `QUALIFY row_number() ... ORDER BY _mise_row` for the exact dedupe, and the
ID-like rule from this document (token split) instead of the demo's `/id|code|sku/i`. The profile's type check now uses the
strict number grammar and the guarded date parse, so it is the check this document specifies.

- **The score does not change: 86.1 before ("Needs a little prep") and 98.3 after ("Ready to cook").** Every row of the
  table above is identical: 3 ÷ 112, 2 ÷ 16, 1 ÷ 7, 1 ÷ 30, 2 ÷ 3, 0 ÷ 7 before, and 3 ÷ 98, 0 ÷ 14, 0 ÷ 7, 2 ÷ 26, 0 ÷ 3, 0 ÷ 7
  after. Penalty totals 13.875 and 1.6876. **No golden number moves**, so `score.json` and `score.after.json` for this fixture
  keep the values in D12.
- The cleaned table has 14 rows, in file order, and **every cell equals the previous compile's** (all 7 columns and the
  `is_outlier_Amount` flag). Total Amount `10281.75` (`DECIMAL(6,2)`), 2 flagged outliers (48.00 and 9999.00), column types
  `BIGINT, DATE, VARCHAR, VARCHAR, VARCHAR, BIGINT, DECIMAL(6,2), BOOLEAN`.
- The number grammar (360 cases = 5 formats × whole or decimal × 36 values) and the date cases (58) gave 0 differences from the
  JavaScript mirror of the M helpers, now run through the final macros. Trim: 28 of 29 equal. The one difference is a value
  that starts with U+FEFF, which JavaScript's Arrow decoder strips when the value is read into the page, not a difference in
  the trim set.
- The 3 existing examples in `knowledge/data-profiling-engineer/examples/` still pass (3/3).

Further golden cases, with the values measured on 2026-12-11, are in the D13 and D14 sections. Property tests: the
score is always in 0-100, it never goes up when a count of affected data goes up, and the weights sum to 100.

## Auto-Clean

Auto-Clean = apply the default fix for each detected issue, as **recipe steps** (below), then
show **before/after**: the score before and after, row counts, and a side-by-side sample with
changed cells highlighted (`EXCEPT` / anti-join on a row id added at load: `ROW_NUMBER() OVER () AS _mise_row`).

Default fixes (conservative, never destructive without showing):

| Issue | Default step | DuckDB SQL (names are the macros in "Recipe compile rules") |
|---|---|---|
| Whitespace | `trim` | `mise_trim(c)` (leading and trailing whitespace only; set under "Trim") |
| Pseudo-nulls | `nullify_tokens` | `CASE WHEN mise_trim(c) IN (...) THEN NULL ELSE c END` |
| Text numbers / decimal comma / thousands separators | `cast` | `mise_num_<label>(c)` strips by the detected or confirmed number format, then `mise_whole(...)` (BIGINT) only if every value is whole, else `TRY_CAST(... AS DECIMAL(p,s))` (see "Numbers") |
| Text dates | `parse_date` | `COALESCE(mise_year_ok(try_strptime(mise_trim(c), f1)), mise_year_ok(try_strptime(mise_trim(c), f2)), ...)::DATE`, after the user confirmed any ambiguous day/month order (see "Ambiguous dates") |
| Exact duplicate rows | `dedupe` | `SELECT * FROM prev QUALIFY row_number() OVER (PARTITION BY <all data columns> ORDER BY _mise_row) = 1 ORDER BY _mise_row` (keeps the first row in file order, like `Table.Distinct`) |
| Category variants | `standardize_case` | `mise_upper(c)` = `upper(mise_trim(c))` except that `ß` stays `ß` (see "Upper case and ß" and "Case mapping"; there is no mapping-table mode in v1) |
| Missing numeric | `fill` (median) *or flag only* | `COALESCE(c::DOUBLE, quantile_cont(c::DOUBLE, 0.5))`; the column becomes `DOUBLE`. Opt-in because filling can bias analysis (explained in Learn mode) |
| Outliers | `flag` (add `is_outlier_c`) by default. `cap` is opt-in. | fences from `quantile_cont(c::DOUBLE, ...)`; flag is `c::DOUBLE < lo OR c::DOUBLE > hi`; cap is `CASE WHEN c IS NULL THEN NULL ELSE LEAST(GREATEST(c::DOUBLE, lo), hi) END`, and the column becomes `DOUBLE` |

## Ambiguous dates (D13)

`05/11/2026` is 5 November or 11 May: both parts are 12 or less. Mise never guesses. Ambiguity is **detected while
profiling**, the **user confirms the order before Auto-Clean runs**, and the choice is **stored in the recipe** and used
by both the SQL and the Power Query M emitters. Replay uses the stored choice and never decides again.

### Detection (named check `date_order`, run on the varchar copy, per text column)

A "numeric date" is two or three digit groups: day or month 1-2 digits, then a separator (`/`, `.` or `-`), then
1-2 digits, then 4 digits for the year. Two-digit years are not read in v1 and count as "not a date". `a` is the first
part and `b` the second.

```sql
WITH p AS (
  SELECT mise_trim(c) AS s,
         regexp_full_match(mise_trim(c), '^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$') AS shaped,
         TRY_CAST(regexp_extract(mise_trim(c), '^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$', 1) AS INT) AS a,
         TRY_CAST(regexp_extract(mise_trim(c), '^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$', 2) AS INT) AS b
  FROM raw_text WHERE c IS NOT NULL AND mise_trim(c) NOT IN (/* missing tokens */))
SELECT count(*) FILTER (WHERE shaped)                                                    AS n_numeric_dates,
       count(*) FILTER (WHERE shaped AND a BETWEEN 13 AND 31 AND b BETWEEN 1 AND 12)      AS day_first_proof,
       count(*) FILTER (WHERE shaped AND b BETWEEN 13 AND 31 AND a BETWEEN 1 AND 12)      AS month_first_proof,
       count(*) FILTER (WHERE shaped AND a BETWEEN 1 AND 12 AND b BETWEEN 1 AND 12 AND a <> b) AS ambiguous,
       count(*) FILTER (WHERE shaped AND a = b AND a BETWEEN 1 AND 12)                    AS same_either_way,
       count(*) FILTER (WHERE shaped AND NOT ((a BETWEEN 1 AND 31 AND b BETWEEN 1 AND 12)
                                           OR (b BETWEEN 1 AND 31 AND a BETWEEN 1 AND 12))) AS impossible
FROM p;
```

Verdict, in code, per column (`c` here is the column, quoted as `"..."`):

| Condition | Verdict | What the user sees |
|---|---|---|
| `n_numeric_dates = 0` | `none` | nothing |
| `day_first_proof > 0` and `month_first_proof > 0` | `conflict` | "This column mixes both orders." The user picks the order they trust. The rows that do not fit become empty and are counted. |
| `day_first_proof > 0` only | `day_first_evidence` | pre-filled "day first", with the proof values (shown locally only), editable |
| `month_first_proof > 0` only | `month_first_evidence` | pre-filled "month first", editable |
| no proof and `ambiguous > 0` | **`ambiguous`** | **the user must choose** day first or month first, shown with 2-3 real values from the file |
| no proof, `ambiguous = 0`, `same_either_way > 0` (for example `05/05/2026`) | `indifferent` | nothing; both orders give the same date |

Only `ambiguous` and `conflict` block Auto-Clean until answered. The evidence cases do not block, but the choice
is still recorded with its source. Non-numeric formats (`2026-11-01`, `Nov 4 2026`) are never ambiguous.

Run on the fixtures on 2026-12-11 (real DuckDB-WASM):

| Column values | day proof | month proof | ambiguous | Verdict |
|---|---|---|---|---|
| `sales_messy.csv` `Order Date`: `05/11/2026`, `06/11/2026`, `10/11/2026` (+ ISO and `Nov 4 2026`, which are not counted) | 0 | 0 | 3 | `ambiguous` |
| `05/11/2026`, `25/11/2026` | 1 | 0 | 1 | `day_first_evidence` |
| `05/11/2026`, `11/25/2026` | 0 | 1 | 1 | `month_first_evidence` |
| `05/11/2026`, `25/11/2026`, `11/25/2026` | 1 | 1 | 1 | `conflict` |
| `05/05/2026`, `12/12/2026` | 0 | 0 | 0 (2 same) | `indifferent` |
| `5.11.2026`, `6-11-2026` (two separators) | 0 | 0 | 2 | `ambiguous` |

The Health Score never uses the chosen order. For "wrong types" a value parses as a date if it fits **any** known
format in **either** order, so the score is the same before and after the user answers.

### What the recipe records

`parse_date` keeps an explicit list of `strptime` formats, in the order they are tried, and an audit record of the choice:

```json
{"id": "s4", "op": "parse_date", "column": "Order Date",
 "formats": ["%Y-%m-%d", "%d/%m/%Y", "%b %d %Y"],
 "day_month_order": {"value": "dmy", "source": "user",
                     "evidence": {"day_first": 0, "month_first": 0, "ambiguous": 3}}}
```
- `value`: `"dmy"` or `"mdy"`, or `"none"` when no numeric date was seen. `source`: `"user"` (the user chose),
  `"evidence"` (proof in the file, not overridden) or `"none_needed"`. `evidence` is counts only, never values.
- The SQL emitter writes, for each format in order, `mise_year_ok(try_strptime(mise_trim("Order Date"), '<format>'))`,
  joined with `COALESCE(...)` and cast `::DATE` (the exact text is in "Recipe compile rules"). Single-digit
  parts parse (`5/1/2026` with `%d/%m/%Y` is 5 January; measured). Two guards make it match Power Query (docs/04 section 5):
  the input is read through `mise_trim` (`try_strptime` accepts ASCII spaces at the ends but not U+00A0, U+3000 or
  U+202F; measured: `5/11/2026` + NBSP is NULL with the plain call and `2026-11-05` through `mise_trim`), and the year must be
  exactly 4 digits (`try_strptime` accepts 1 to 4 digits, so plain SQL reads `5/11/26` as year 0026 and `5/11/0000` as
  1 BC; `mise_year_ok` keeps only years 1000 to 9999, measured on 16 inputs). The guard is per format, not around the
  list, because the M helper tries each format on its own, so a value rejected by one format can still match a later one.
  The M emitter is specified in docs/04 section 5.2, not as `Date.FromText`.
- **Recipe validation (zod) rejects**: (0) a format outside the token subset `%d %m %Y %b %B`, literal characters and the
  space (so `%y`, `%H`, `%j` and friends throw, as in the M emitter), and a format with no `%Y` (the year guard needs it);
  (1) a numeric day/month format in `formats` with no `day_month_order`;
  (2) a `day_month_order` that disagrees with the `formats` (`dmy` with only `%m/%d/%Y`);
  (3) both `%d/%m/%Y` and `%m/%d/%Y` in one `formats` list. The third one is a silent guess: `try_strptime` with a list
  returns the first match, so `05/11/2026` is read as 5 November with `['%d/%m/%Y','%m/%d/%Y']` and as 11 May
  with the list reversed (measured), and the second format could never run for an ambiguous value.
  One separator in the file means one numeric format; a file with two separators gets one format per separator, all in the same order.
- Each parse step reports `parsed_before` and `null_after`, so the number of values that could not be read is
  shown, never hidden.

### Replay

Before a recipe with `parse_date` runs on a new file, the same `date_order` check runs on that column:
- **Matches the record** (no proof for the opposite order): run, no question.
- **Contradicts the record** (recorded `dmy` but the new file has `month_first_proof > 0`, such as `11/25/2026`): stop
  with the schema-check screen: "This file has dates that only work month first. Confirm the order." Nothing is
  changed silently. Left alone, `11/25/2026` under `%d/%m/%Y` becomes empty (measured), so skipping the question is
  how data would be lost.
- **No recorded order and the column is `ambiguous`**: the recipe is incomplete, and replay asks. It never falls back
  to a default.
- The confirmed answer is saved back into the recipe, like a column rename mapping.

## Numbers: cast rule and separators (D14 a and b)

SQL and M must give the same number from the same text. Three rules decide what a text column becomes.

### The grammar (strict, the same in both emitters)

After trim and `nullify_tokens`, a value is a number only if it fits the detected format. With group character `G`
and decimal character `D`, the regular expression is `[+-]?(\d{1,3}(G\d{3})+|\d+)(D\d+)?`. Without regex (for M): split the sign
off; split on `D` at most once (the digits after it are digits only); split the integer part on `G`: the first chunk has
1-3 digits and every other chunk has exactly 3. Anything else is **not a number**, so `1,2,3` and `12,34,56` are
never turned into `123` or `123456` by stripping. Out of scope in v1, so left as text and counted as wrong type:
currency signs or codes, `%`, parentheses for negatives, exponents (`1e3`; DuckDB alone would read it as 1000).

| Format (`label`) | Group `G` | Decimal `D` | Typical source |
|---|---|---|---|
| `en` | `,` | `.` | US, UK, most exports |
| `eu` | `.` | `,` | Vietnamese, German, Spanish |
| `space` | space U+0020, U+00A0 or U+202F (any of the three, mixed in one value is allowed) | `,` | French-style exports |
| `apostrophe` | `'` | `.` | Swiss |

Removing the separators, for a chosen format: delete the group character, then turn `D` into `.` (in this order,
because `G` and `D` swap meaning between `en` and `eu`). A value that does not fit the grammar becomes NULL
and is counted, never "repaired".

```sql
-- en:   CASE WHEN regexp_full_match(v, '[+-]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?')  THEN replace(v, ',', '') END
-- eu:   CASE WHEN regexp_full_match(v, '[+-]?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?')  THEN replace(replace(v, '.', ''), ',', '.') END
-- space: CASE WHEN regexp_full_match(v, '[+-]?(\d{1,3}([ \x{a0}\x{202f}]\d{3})+|\d+)(,\d+)?')
--             THEN replace(regexp_replace(v, '[ \x{a0}\x{202f}]', '', 'g'), ',', '.') END
-- v is always mise_trim(c): the grammar rejects padding, so the cast reads the trimmed value, with or without a trim step.
```
The `space` group is the character class `[ \x{a0}\x{202f}]`, in the grammar and in the strip (`'g'`, because a value can have
several groups). `replace(v, ' ', '')` alone is wrong: it leaves `1<NBSP>234,5` as NULL (measured). Measured on 11 values:
`1 234,5`, `1<NBSP>234,5`, `1<U+202F>234,5` and `1<NBSP>234<U+202F>567` read; `1  234` (two spaces), `12 34`, `1 23,4`
and `1<U+2009>234` (thin space) are NULL.

### Detecting the format (named check `number_format`, per column)

For each format count the non-missing values that fit its grammar (`n_ok`) and the ones that also contain a separator
(`n_with_sep`):
`count(*) FILTER (WHERE regexp_full_match(s, <grammar>))` and `... AND regexp_matches(s, '[^0-9+-]')`.
A format is **compatible** when `n_ok = n`. Then, in code:

| Compatible formats | Verdict |
|---|---|
| no value has a separator | `none_needed`: `decimal "."`, no group |
| exactly one | `evidence`: that format (the one with proof, for example `12,5` can only be `eu`) |
| several, but they give the **same number for every value** (for example `12.5` fits `en` and `apostrophe`) | the first in the table order; not a question |
| several, and they give different numbers for some value (`1,234` is 1234 in `en` and 1.234 in `eu`) | **`ambiguous`: the user must choose** |
| none | `unparseable`: mixed formats or text; the column stays text and is flagged |

Run on 2026-12-11 (real DuckDB-WASM), the strict stripping gave: `en` on `1,234.5` is `1234.5`, `1,234,567` is
`1234567`, `1,2,3` and `12,34,56` are NULL; `eu` on `1.234,5` is `1234.5`, `12,5` is `12.5`, `5.000` is `5000`,
`1,234.5` is NULL. Detection verdicts: `25.50, 12, 1,234.5, 9999` is `en`; `12,5, 1.234,5, 7` is `eu`;
`1,234, 5,000, 12` and `1.234, 5.000` are `ambiguous`; `1 234,5, 7` is `space`; `1'234.5, 2` is `apostrophe`;
`1,234.5, 1.234,5` (two formats in one column), `1,2,3, 4` and `12,34,56, 1` are `unparseable`; `10, 20` is `none_needed`;
`1,234,567, 12` is `en`.

An `ambiguous` number column uses the **same confirmation step as dates** (one screen, two kinds of question).
This is a proposal: D14 says the locale is detected and recorded, and D13 only names dates. If the owner prefers a
default from the file's delimiter (`;` suggests `eu`) the user would still see and confirm it.

### The cast rule

A column is cast only when **every** non-missing value fits the chosen grammar. Otherwise it stays text and is flagged;
the user can force the cast, and then the count of values that become NULL is shown first.

On the stripped, canonical text `v`:
1. **Whole numbers only if all are whole.** `bool_and(regexp_full_match(v, '[+-]?\d+(\.0+)?'))`. Then the column becomes
   `BIGINT` through the **guarded** cast (macro `mise_whole`, below), or `DECIMAL(p,0)` when a value has more than 18
   digits (`TRY_CAST('12345678901234567890' AS BIGINT)` is NULL in DuckDB), and stays text beyond 38 digits.
   `2.0` and `5.00` are whole; `2.5` is not.
2. **Anything else stays decimal:** `DECIMAL(p,s)` with `s` = the most fractional digits in any value (trailing zeros count),
   `p` = the most integer digits + `s`, capped at 38. `25.50, 12, 9999.00` gives `DECIMAL(6,2)`; `2, 2.5` gives `DECIMAL(2,1)`.
   Because `s` is the largest scale in the data, no value is ever rounded. Beyond 38 digits the column stays text and is flagged.
3. **Never use DuckDB's own rounding.** `TRY_CAST('2.5' AS BIGINT)` is `3` in DuckDB (measured), where Power Query's
   whole-number conversion gives 2; that is the mismatch D14 removes. Mise never casts a non-whole value to an integer type.
   The integer cast is therefore always
   `TRY_CAST(CASE WHEN regexp_full_match(v, '[+-]?\d+(\.0+)?') THEN regexp_replace(v, '\.0+$', '') END AS BIGINT)`
   (macro `mise_whole(v)`, `v` = the canonical text from `mise_num_<label>`). Measured on 17 values: `2.5`, `12.50`, `0.5`,
   `-2.5`, `1.`, `.5` give NULL (plain `TRY_CAST` gives 3, 13, 1, -3, 1, 1); `2.0`, `5.00`, `1.0000`, `+5`, `-0`, `-3`,
   `9223372036854775807` read as whole. It must be `TRY_CAST`: a plain `CAST` of `9223372036854775808` throws a Conversion
   Error and would abort the whole step. **How this meets the per-file rule (ADR 0007, change two):** the engine measures
   wholeness on every file *before* it compiles an `integer` step (replay rule 7). If every non-missing value is whole it
   compiles `mise_whole`; if not, it compiles the **effective step**, `decimal` with the widened `precision` and `scale`, and
   reports the change, so `2.5` is kept. The guard is what runs when the user forces the cast on a non-whole column: the
   non-whole values become NULL, are counted, and are never rounded. `recipe.sql` is compiled from the effective steps for the file at
   hand. Power Query's M branches the same way at refresh (`MiseCast` in docs/04 5.2, BI2, 2026-12-11), so on a non-whole
   file both keep `2.5` as a decimal; the `int_vs_decimal` parity golden pins it.
4. **Leading zeros mean a code, not a number.** If any value matches `[+-]?0\d+` (`00123`), the column is left as text.
   `TRY_CAST('007' AS BIGINT)` is `7` (measured), which would silently destroy the code.
5. Quartiles and fences cast to `DOUBLE` (see the outlier check). Sums stay `DECIMAL` (`sum` gives `DECIMAL(38,2)`).

| Column values | Result |
|---|---|
| `2`, `10`, `-3` | `BIGINT` |
| `2.0`, `5.00` | `BIGINT` (2 and 5; both whole) |
| `25.50`, `12`, `9999.00` | `DECIMAL(6,2)` |
| `2`, `2.5` | `DECIMAL(2,1)` (`2.5` is kept) |
| `-0.5`, `3` | `DECIMAL(2,1)` |
| `00123`, `4567` | text (leading zeros) |
| `12345678901234567890`, `1` | `DECIMAL(20,0)` |

The recipe records a cast as:
```json
{"id": "s7", "op": "cast", "column": "Amount", "to": "decimal", "precision": 6, "scale": 2,
 "number_format": {"label": "en", "decimal": ".", "group": ",", "source": "evidence"}}
{"id": "s6", "op": "cast", "column": "Quantity", "to": "integer",
 "number_format": {"label": "none", "decimal": ".", "group": null, "source": "none_needed"}}
```
`to` is `integer` or `decimal` (Auto-Clean no longer produces `double`); `group` is `","`, `"."`, `"space"`, `"apostrophe"`
or `null`; `source` is `evidence`, `user` or `none_needed`. Replay re-checks that the new file still fits the stored
grammar. Values that no longer fit are reported, not re-detected. A new file with a different format stops with the
same confirm screen as dates. The stored `precision` and `scale` are re-measured on replay and widened if the new
file needs it (never narrowed), because a narrower type would round or fail.

**For the BI Expert (BI1):** Power BI's fixed decimal type keeps 4 decimals, and `type number` is a double with about
15 significant digits. So M can match DuckDB exactly only when `p` is 15 or less and, with fixed decimal, `s` is 4 or less. These limits
are from memory and are **not verified** against Microsoft documentation or in Power BI (neither was reachable or
runnable here). The emitter should flag `p > 15`, and BI1 should confirm the numbers.

## Trim (D14 c)

**Trim removes leading and trailing whitespace only, never inner spaces**, and uses an explicit character set so
that SQL and M match whatever each engine's default is.

The set is the Unicode `White_Space` property: **25 code points**
`U+0009`-`U+000D`, `U+0020`, `U+0085`, `U+00A0`, `U+1680`, `U+2000`-`U+200A`, `U+2028`, `U+2029`, `U+202F`, `U+205F`, `U+3000`.
It is not widened to zero-width space `U+200B` or the byte-order mark `U+FEFF` (they are not white space; a BOM is removed when the file is read,
and measured: both are left alone by the set).

**Why not DuckDB's `trim(x)`.** Measured in DuckDB-WASM 1.32.0, `trim(x)` with no second argument does **not** remove
tab, line feed, vertical tab, form feed, carriage return, `U+0085`, `U+2028` or `U+2029`, but it does remove the others.
Relying on it would leave tab-padded text as is while an M `Text.Trim` default might not.
The emitters therefore never call `trim(x)` on its own.

```sql
-- once, at the top of recipe.sql (and used by every profiling check)
CREATE OR REPLACE MACRO mise_trim(x) AS regexp_replace(x,
  '^[\x{9}-\x{d}\x{20}\x{85}\x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}]+|[\x{9}-\x{d}\x{20}\x{85}\x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}]+$', '', 'g');
-- trim step:  SELECT mise_trim("Customer") AS "Customer", ...
```
Verified in DuckDB-WASM: all 25 code points are removed when they pad `a b` (result `a b`, length 3), the inner
space is kept (`'  a  b  '` gives `a  b`), `NULL` stays `NULL`, and `U+0008`, `U+000E`, `U+200B` and `U+FEFF` are not touched.
Keeping the macro in the SQL file means "Show your work" prints one short call per column instead of 250 characters.

**For M** (BI Expert): pass the same set as the second argument, `Text.Trim(x, {" ", "#(tab)", "#(lf)", ...})`,
if `Text.Trim` accepts a list of characters as its second argument (from memory; **not verified**, because Microsoft Learn was not reachable from this environment, so BI1 must check the reference page). It must not rely on the default.

**Every parser reads the trimmed value.** `parse_date` and `cast` apply `mise_trim` to their input themselves, whether or not
the recipe has a `trim` step for that column, because the Power Query helpers do the same (`MiseTrim` inside `MiseDate` and
`MiseNumCell`). Measured on 8 padded dates: the plain `try_strptime` parses ASCII space, tab and newline padding, and returns NULL for
U+00A0, U+3000 and U+202F at either end (and for an inner `5/ 11/2026`, which is NULL either way); through `mise_trim` all of the
padded ones parse to `2026-11-05`.

Related: `nullify_tokens` compares the **trimmed** value against the token list, and the "inconsistent categories" and
"padded text" checks use the same `mise_trim`, so a value the trim step changes is exactly a value the profile flagged.

## Upper case and ß (`standardize_case`)

**Measured (DuckDB 1.4.3 `upper`, 24 characters tried):** it uses single-character case mapping. For the 17 characters where
JavaScript's `toUpperCase()` also gives one character, the results are equal (Vietnamese `đ ư ơ ă ễ ố ẹ`, `ÿ`, `µ` to U+039C,
`ı` to `I`, `ſ` to `S`, `ǆ` to `Ǆ`, `ς` to `Σ`, `İ`). For the 7 where JavaScript gives several letters, DuckDB leaves `ŉ`, `ǰ`, `ΐ`,
`ﬁ` and `ﬀ` unchanged and maps `ᾳ` to `ᾼ`, and it turns **`ß` into `ẞ` (U+1E9E, capital sharp s)**, the one that matters. .NET-style upper casing, which Power Query's
`Text.Upper` probably uses, keeps `ß` **[memory; not verified, Power BI Desktop and Microsoft Learn were not reachable]**.
JavaScript gives `SS`.

**Proposed rule (owner question below): `standardize_case` to upper keeps `ß` as `ß`.** Reasons: it matches the likely M result with no
extra M code, and it adds no `ẞ`, a character some fonts lack **[memory]**. The macro uppercases the text between the `ß` characters and puts `ß` back, so a `ẞ`
already in the data is not touched (the simpler `replace(upper(x), 'ẞ', 'ß')` would turn an existing `ẞ` into a lower-case
`ß`; measured on `STRAẞE`):

```sql
CREATE OR REPLACE MACRO mise_upper(x) AS
  array_to_string(list_transform(string_split(mise_trim(x), 'ß'), s -> upper(s)), 'ß');
-- 'Straße' -> 'STRAßE'; 'STRAẞE' stays 'STRAẞE'; 'ß' -> 'ß'; '  Hà Nội ' -> 'HÀ NỘI'; NULL -> NULL
```

If QA finds that Power Query returns `ẞ`, the alternative is the other direction (SQL keeps DuckDB's `upper`, M adds
`Text.Replace(..., "ß", "ẞ")`); it is a one-line change to the macro and a golden update, nothing else. Until the owner
answers and QA runs the M side, the emitter flags any `standardize_case` column that contains `ß` or `ẞ`. The 24 measured
characters are a QA vector list for the same check on the M side.

## Parity with Power Query M: the seven proposals in docs/04 section 5.4

Every item was run in real DuckDB-WASM (1.32.0, headless Chromium, 2026-12-11) before it was adopted. "Adopted" means this
document's SQL and compile rules changed. All seven are adopted; one (3) with a change and an open conflict.

| # | Proposal | Verdict | Reason and measurement | Where |
|---|---|---|---|---|
| 1 | `parse_date` and `cast` read `mise_trim(c)` | **Adopted** | Plain `try_strptime` returns NULL for NBSP, U+3000 and U+202F padding (3 of 3 tried); through `mise_trim` all parse. M trims inside its helpers, so SQL must too when the recipe has no `trim` step. | Trim; Numbers; compile rules |
| 2 | Year guard per format (4 digits, at least 1000) | **Adopted** | Plain SQL reads `5/11/26` as 0026-11-05, `5/11/226` as 0226, `5/11/0000` as 1 BC, `Nov 4 26` as 0026; guarded: NULL for all of them, and `5/11/1000`, `5/11/9999`, `29/02/2028` still parse. 02 already said two-digit years are not read. Per format, not per list, to match the M helper. The same guard is used in the profiling type check and the zod rules. | Ambiguous dates; compile rules |
| 3 | Guarded BIGINT cast | **Adopted, with `TRY_CAST` and a stated limit** | `2.5` gives NULL instead of 3 (5 of 5 non-whole values tried, and the malformed `1.` and `.5` too). `TRY_CAST`, not `CAST`, because a plain `CAST` of a 19-digit value throws. It does not replace the per-file branch of ADR 0007: the engine measures wholeness first and widens to `decimal` (D14a). So M (null) and SQL (decimal) still differ on a non-whole replay file until the M side branches too. | Numbers, cast rule 3; Open items |
| 4 | `space` group is the class `[ \x{a0}\x{202f}]` | **Adopted** | `replace(v, ' ', '')` leaves NBSP and U+202F groups as NULL. The class reads all three; two spaces in a row, thin space U+2009 and a bad group size are still NULL. | Numbers |
| 5 | `DOUBLE` after fill and cap; median by `quantile_cont(c::DOUBLE, 0.5)` | **Adopted** | `median(c)` and `quantile_cont(c, 0.5)` on `DECIMAL(6,2)` return `DECIMAL(6,2)` and round: values 1.00, 1.01, 1.02, 1.03 give 1.01, but the double median is 1.015 (what `List.Percentile(..., 0.5, ExcelInc)` returns). The median of a `BIGINT` column is a `DOUBLE` (2.0 in the test), so a filled integer column becomes `DOUBLE`; that change is shown to the user. **Bug found in 02's old cap text:** `LEAST(GREATEST(c, lo), hi)` turns a NULL into `lo` (`LEAST` and `GREATEST` skip NULL: 6.5 instead of NULL, measured); the cap now has an explicit `CASE WHEN c IS NULL`. | Auto-Clean; compile rules |
| 6 | Strict flag comparison | **Adopted** (already the behaviour; now specified) | With `{0, 4, 4, 4, 8}` the fences are 4 and 4: the strict flag marks only 0 and 8, `<=`/`>=` would also mark the three 4s. NULL value gives NULL flag. The fence arithmetic order is fixed to the M text. | Profiling; compile rules |
| 7 | Key dedupe keeps the first row by `_mise_row` | **Adopted, and extended to the exact dedupe** | `PARTITION BY key ORDER BY _mise_row` keeps the first row, NULL keys form one group like `Table.Distinct`, keys are case-sensitive. Without `ORDER BY _mise_row` the output order is not the file order (8,211 order inversions in 20,011 rows on a 200,000-row table), and `SELECT DISTINCT *` is not ordered either (5 inversions in 200,000, not guaranteed). Cost: 104 ms against 34 ms for `DISTINCT` on 200,000 rows with two columns. Requires `_mise_row` to be carried through every step. | compile rules |

### Recipe compile rules (SQL)

`recipe.sql` starts with these macros, once. Each name is what "Show your work" prints, so a step stays one short call. `<label>`
is the number format label (`none`, `en`, `eu`, `space`, `apostrophe`).

```sql
CREATE OR REPLACE MACRO mise_trim(x) AS regexp_replace(x, '^[<25 code points>]+|[<25 code points>]+$', '', 'g');   -- see "Trim"
CREATE OR REPLACE MACRO mise_year_ok(t) AS CASE WHEN year(t) BETWEEN 1000 AND 9999 THEN t END;
CREATE OR REPLACE MACRO mise_num_en(x) AS CASE WHEN regexp_full_match(mise_trim(x), '<en grammar>') THEN replace(mise_trim(x), ',', '') END;
-- mise_num_none, _eu, _space, _apostrophe: the same shape, grammar and strip from "Numbers" (emitted only if a step uses them)
CREATE OR REPLACE MACRO mise_whole(v) AS TRY_CAST(CASE WHEN regexp_full_match(v, '[+-]?\d+(\.0+)?')
                                                     THEN regexp_replace(v, '\.0+$', '') END AS BIGINT);
CREATE OR REPLACE MACRO mise_upper(x) AS array_to_string(list_transform(string_split(mise_trim(x), 'ß'), s -> upper(s)), 'ß');
CREATE OR REPLACE MACRO mise_bool(x) AS CASE lower(mise_trim(x)) WHEN 'true' THEN TRUE WHEN 'false' THEN FALSE END;   -- cast to boolean
```

Rules for every step:

1. **`_mise_row` is a hidden first column of `step_0` and is carried through every step** (it is in every `SELECT` list and in
   `prev.*`). It is the file order. It is dropped only in the export and in the before/after profile. Steps that only
   rewrite columns keep row order by themselves (DuckDB `preserve_insertion_order`); `dedupe` and any step that can
   reorder ends with `ORDER BY _mise_row`, and the final export is `ORDER BY _mise_row`.
2. **Per-op SQL** (`c` is the quoted column, `prev` the previous step table):

| Op | Step body |
|---|---|
| `trim` | `SELECT ..., mise_trim(c) AS c, ... FROM prev` |
| `nullify_tokens` | `CASE WHEN mise_trim(c) IN (<tokens>) THEN NULL ELSE c END` |
| `standardize_case` (upper) | `mise_upper(c)` |
| `parse_date` | `COALESCE(mise_year_ok(try_strptime(mise_trim(c), 'f1')), mise_year_ok(try_strptime(mise_trim(c), 'f2')), ...)::DATE` |
| `cast` to `integer` | `mise_whole(mise_num_<label>(c))` |
| `cast` to `decimal` | `TRY_CAST(mise_num_<label>(c) AS DECIMAL(p,s))` |
| `dedupe` (all columns or key) | `SELECT * FROM prev QUALIFY row_number() OVER (PARTITION BY <columns, or every column except _mise_row> ORDER BY _mise_row) = 1 ORDER BY _mise_row` |
| `flag_outliers` | `WITH f AS (SELECT quantile_cont(c::DOUBLE, 0.25) AS q1, quantile_cont(c::DOUBLE, 0.75) AS q3 FROM prev) SELECT prev.*, (c::DOUBLE < q1 - k*(q3-q1) OR c::DOUBLE > q3 + k*(q3-q1)) AS "is_outlier_<c>" FROM prev, f ORDER BY _mise_row` |
| `cap_outliers` | the same `f`, then `SELECT prev.* REPLACE (CASE WHEN c IS NULL THEN NULL ELSE LEAST(GREATEST(c::DOUBLE, q1 - k*(q3-q1)), q3 + k*(q3-q1)) END AS c) FROM prev, f ORDER BY _mise_row` |
| `fill` (median) | `WITH m AS (SELECT quantile_cont(c::DOUBLE, 0.5) AS med FROM prev) SELECT prev.* REPLACE (COALESCE(c::DOUBLE, med) AS c) FROM prev, m ORDER BY _mise_row` |
| `fill` (value) | `SELECT * REPLACE (COALESCE(c, <literal>) AS c) FROM prev`. The literal is a SQL string when the column is text or `value` is a string, otherwise a plain number (never an exponent). Only NULL is filled: tokens such as `N/A` must be nullified first. DuckDB promotes the type if the value needs it (a fractional value in a `BIGINT` column gives a decimal column); the step card says so. |
| `fill` (down) | `SELECT * REPLACE (last_value(c IGNORE NULLS) OVER (ORDER BY _mise_row ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS c) FROM prev ORDER BY _mise_row`. Carries the last non-NULL value forward in file order; NULLs before the first value stay NULL. Same as `Table.FillDown`. |
| `remove_null_rows` | `SELECT * FROM prev WHERE c1 IS NOT NULL AND c2 IS NOT NULL ORDER BY _mise_row`. A row goes if **any** listed column is NULL. Only real NULLs count: nullify tokens first. (An "all columns empty" mode is an open item below.) |
| `cast` to `date` | `mise_year_ok(try_strptime(mise_trim(c), '%Y-%m-%d'))::DATE`. ISO only, 4-digit year; any other layout is a `parse_date` step with its recorded order. A value that does not read becomes NULL and is counted. |
| `cast` to `text` | `CAST(c AS VARCHAR)`: `DATE` gives ISO text, `DECIMAL(p,s)` keeps its `s` digits (`25.50`), `BIGINT` plain digits, `BOOLEAN` `true`/`false`. |
| `cast` to `boolean` | `mise_bool(c)`: after `mise_trim`, the text `true` or `false` in any letter case; everything else is NULL and counted. Not `yes`/`no`/`1`/`0`: M's `Logical.FromText` is documented for true/false only **[memory; bi-expert to verify]**. |
| `rename` | `SELECT * RENAME ("old" AS "new", ...) FROM prev` (all renames read the original names at once). |
| `remove_columns` | `SELECT * EXCLUDE ("c", ...) FROM prev`. Removing every column is refused (`BAD_RECIPE`). |

3. **`fill` and `cap` always produce a `DOUBLE` column**, whatever the input type (`BIGINT` and `DECIMAL` included), because a
   median or a fence can have more decimals than the input has, and Power Query's column is `type number`. Learn mode and the
   step card say "this column is now a decimal number". The quartiles and the median are always taken on `c::DOUBLE`
   (see the outlier check: on a `DECIMAL` column DuckDB rounds them).
4. **A column with no values** gives NULL fences and a NULL median; `fill` and `cap` then leave it NULL and the column is `DOUBLE`
   (measured on a one-row all-NULL table).
5. Steps compile from the **effective** recipe for the file (replay rule 7): the engine's per-file measurements (wholeness,
   widened `precision` and `scale`, number-format fit, date-order check) happen before compile, and `recipe.sql` shows the
   effective steps.

**Case mapping (`standardize_case`).** The step's `case` field is a closed set; each value has one SQL rule and one M rule, and the
schema rejects any other value (`recipe.ts`: `z.literal('upper')` in v1). Adding a row here is a new `mise_recipe` version, an emitter
pair and a parity golden, never a free-text mapping.

| `case` | SQL (columns not VARCHAR are cast with `::VARCHAR` first) | M (docs/04 5.2) | Notes |
|---|---|---|---|
| `upper` | `mise_upper(c)`: `upper(mise_trim(c))` with `ß` kept as `ß` | `Text.Upper(MiseTrim(t), "en-US")` | the `ß` rule above; Vietnamese `đ ư ơ ă ễ` map the same on both sides (measured in DuckDB) |
| *(not in v1)* `lower`, `title`, a value mapping table (`north` → `North`) | none | none | M throws and SQL throws: a mapping table has no rule on either side, so Auto-Clean never writes one |

Verified in the same run: a `fill` / `cap` / key `dedupe` round trip on an 8-row table with a column named `Am "x"` (quote in
the name): types `DOUBLE`, `DOUBLE`, `BIGINT` (key dedupe leaves the type alone), 8 → 7 rows, the NULL stays NULL in the cap,
`fill` gives 12 (the median of 10, 11, 12, 13, 500, -400, 99 is 12).

## Excel files: the SheetJS export contract

D14 wants SQL and M to give the same cells. For XLSX the two engines do not read the same thing: Power Query's
`Excel.Workbook` returns **typed cells** (numbers, dates, logicals, text), and `sheet_to_csv` returns **formatted text**, the
text Excel would show. Measured on one workbook, `sheet_to_csv` (default, or `cellDates: true`) wrote `$1,234.50`, `26%`,
`11/6/26` (an ambiguous 2-digit year), `05/11/2026`, `1.00E+21`, `1.23457E+17` (digits lost: the cell holds
`123456789012345680`) and `1e-7.0000000`. With `rawNumbers: true` the numbers are exact, but a date comes out as its serial
number (`46331`). So Mise does not use `sheet_to_csv` for Excel. It reads the sheet with the options below and writes the CSV
itself from the cell type.

**Read options** (SheetJS 0.18.5 measured; 0.20.3 is the pinned production version, and `cdn.sheetjs.com` was blocked here, so
re-run the check when it is vendored; the option names are the same in its docs):
`XLSX.read(buf, {dense: true, cellDates: false, cellNF: true, cellText: false, cellFormula: false, cellStyles: false, sheets: <chosen>})`.
- `cellDates: false`: dates stay numbers (serials) plus their format string `z`. Mise converts them itself with
  `XLSX.SSF.is_date(z)` and `XLSX.SSF.parse_date_code(v, {date1904})`, with no time zone anywhere. `cellDates: true` produces JS
  `Date` values, and a time zone mistake there moves a date by a day.
- `cellNF: true` keeps `z`; `cellText: false` skips building the display text `w` (not used), which saves memory.
- Dense sheets: in 0.20 the cells are in `ws['!data']`; in 0.18.5 the sheet object itself is the array. The writer accepts both.

**Cell to text** (the typed-cell writer, one function):

| SheetJS cell | Text written | Power Query sees |
|---|---|---|
| `t: 's'` | the string as is (padding kept); `""` becomes NULL | text |
| `t: 'n'`, date format | `YYYY-MM-DD`; with a time of day `YYYY-MM-DD HH:MM:SS` (date1904 workbooks respected; serial 60 gives `1900-02-29`, which no format parses) | date or datetime |
| `t: 'n'`, other | the shortest digits that round-trip the double, **never an exponent** (`1e-7` is `0.0000001`, `1e21` is `1000000000000000000000`), `-0` is `0` | number |
| `t: 'b'` | `true` or `false` (lower case, what M's `Text.From` gives **[memory]**) | logical |
| `t: 'e'` (error cell) | NULL, counted and reported ("N cells hold an Excel error") | error value |
| empty, `t: 'z'`, formula without a cached value | NULL | null |

**CSV rules.** Every non-NULL field is quoted and `"` is doubled; NULL is an unquoted empty field; rows end with `\n`. DuckDB reads
this with `read_csv(..., header = true, all_varchar = true)`; quoted multi-line text, padding and `00123` survive, a quoted `""`
and an unquoted empty field both become NULL (measured; M gets the same through its `Empty To Null` step). Blank rows are **kept** (do not
pass `blankrows: false`): `Excel.Workbook` returns them, and dropping them would change the row count. Hidden rows and columns
are kept. A merged range has its value in the top-left cell only, on both sides.

**Header handling.**
- `source.header_row` (1-based, from header detection or the user) is the first row written; rows above it are skipped. M does
  the same with `Table.Skip(Sheet, header_row - 1)` before `Table.PromoteHeaders`.
- Header text is the same cell conversion (a numeric header `2024` is `2024`). A **blank header** is named `Column<n>` (`n` =
  1-based position) and a **repeated header** gets `.1`, `.2`, ... (`Amount`, `Amount.1`), which is what `Table.PromoteHeaders`
  does **[memory; QA to verify in Power BI Desktop]**. Both are also counted as structure problems in the score, because they
  hide a real problem, and `Check Columns` in M stops loudly if the names differ.

**What still differs, and is flagged, not hidden:** (a) a time of day: M passes a datetime through `DateTime.Date`, while SQL
gets `YYYY-MM-DD HH:MM:SS`, which no v1 date format reads (times are out of scope), so the column is reported as unparsed;
(b) the displayed scale: a cell shown as `25.50` holds `25.5`, so the measured `DECIMAL` is `(p,1)` not `(p,2)` (values are
equal); (c) serial 60 and 1900 leap-year dates; (d) cells whose used range differs (trailing formatted-empty rows); (e) the M
side of header de-duplication. All are in the QA manual list with an XLSX golden fixture.

**The date-order question for Excel.** A typed date cell is written in ISO, so it is never ambiguous and needs no D13 answer;
the detection (`date_order`) sees only text cells, and if every numeric date is ISO the verdict is `none_needed`.

**Measured cost** (20,000 rows by 8 columns, 5.7 MB workbook, headless Chromium on a desktop): read with these options 270 ms
(351 ms with the defaults), the writer 37 ms, a 1.4 MB CSV. Not measured on a phone. The writer is a single pass over the
sheet; the 10 MB mobile limit (D8) is still the guard for memory.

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
    "expected_columns": [{"name": "Order Date", "type": "date"}, {"name": "Amount", "type": "decimal"}]
  },
  "steps": [
    {"id": "s1", "op": "trim", "columns": ["Customer", "Region"]},
    {"id": "s2", "op": "nullify_tokens", "columns": ["*"], "tokens": ["", "N/A", "-"]},
    {"id": "s3", "op": "parse_date", "column": "Order Date", "formats": ["%d/%m/%Y"],
     "day_month_order": {"value": "dmy", "source": "user", "evidence": {"day_first": 0, "month_first": 0, "ambiguous": 12}}},
    {"id": "s4", "op": "cast", "column": "Amount", "to": "decimal", "precision": 12, "scale": 2,
     "number_format": {"label": "eu", "decimal": ",", "group": ".", "source": "user"}},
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
4. Recipes live in IndexedDB (local) and export/import as `.mise.json`. There is no server copy.
5. Version the schema (`mise_recipe: 1`) and write migrations when ops change. The `day_month_order` and
   `number_format` fields and the trim character set are part of version 1 (nothing has shipped yet, so there is
   no older shape to migrate; ADR 0007 owns the final contract).
6. **Confirmed choices are replayed, never re-guessed.** Replay re-checks each `parse_date` and `cast` column against
   the recorded order and number format. Contradicting data stops the run with a confirm screen (see "Ambiguous dates"
   and "Numbers"). `recipe.sql` starts with the macros listed in "Recipe compile rules (SQL)".
7. **Measure the file, then compile.** Before the first step compiles, the engine measures what depends on the file: for each
   `integer` cast whether every non-missing value is whole (if not, the step is compiled as `decimal` with widened `precision`
   and `scale`, ADR 0007 change two, and the change is shown); the number-format fit; the date-order check. The compiled SQL
   shows the effective steps.

## Translating a recipe to Power Query M

The export is a single `let ... in` query the user pastes into **Power Query → Advanced Editor**.
Each step becomes one named M step. **docs/04 section 5 is the source of truth for the M text**; this table is the summary
and is kept in step with it. Mapping:

| Recipe op | Power Query M |
|---|---|
| source csv | `Source = Csv.Document(File.Contents(FilePath), [Delimiter=",", Encoding=65001, QuoteStyle=QuoteStyle.Csv]), Promoted = Table.PromoteHeaders(Source, [PromoteAllScalars=true])` |
| source xlsx | `Source = Excel.Workbook(File.Contents(FilePath), null, true), Sheet = Source{[Item="Sheet1",Kind="Sheet"]}[Data], Skipped = Table.Skip(Sheet, header_row - 1), Promoted = Table.PromoteHeaders(Skipped, [PromoteAllScalars=true])`. The SQL side reads the same cells through the typed-cell writer in "Excel files: the SheetJS export contract". |
| trim | `Table.TransformColumns(prev, List.Transform({cols}, (c) => {c, each MiseTrim(MiseCellText(_))}))` where `MiseTrim` passes the 25-character set to `Text.Trim` as a list (docs/04 5.2). The default trim is never used. |
| nullify_tokens | `each let t = MiseCellText(_) in if t is text and List.Contains({<tokens>}, MiseTrim(t)) then null else _` per column (`["*"]` is `Table.ColumnNames(prev)`). **Not `Table.ReplaceValue`**: that compares the untrimmed value, so `" N/A "` would stay while SQL's `mise_trim(c) IN (...)` nullifies it. Exact case on both sides. |
| parse_date | `MiseDate`: one helper attempt per entry of `formats`, in order, mirroring `strptime` for the token subset (no `Date.FromText`, no culture; docs/04 5.2). It trims first and requires a 4-digit year of 1000 or more, like `mise_trim` and `mise_year_ok`. The order comes from `day_month_order`. |
| cast integer / decimal | `MiseCast` (with `MiseCanon`, `MiseExact`, `MiseNumCell`): trim, strict grammar by `number_format`, then `Int64.Type` only if `to` is `integer` and every value in the refreshed file is whole, else `type number`. No culture argument (docs/04 5.2; see "Numbers" for the parity notes). |
| cast date / text / boolean | SQL rules exist (this document, per-op table). **The M emitter has none yet**: bi-expert adds `MiseDate` with the single format `%Y-%m-%d` (date), `Text.From` (text; `DECIMAL` scale and the `true`/`false` spelling to verify) and `Logical.FromText` on `MiseTrim` (boolean), each with a parity golden, before either emitter ships them (cleaning-recipe rule 1). Until then the M emitter throws on them. |
| dedupe (all columns) | `Table.Distinct(Table.Buffer(prev))` |
| dedupe (key) | `Table.Distinct(Table.Buffer(prev), {"Order ID"})`; keeps the first row, like `QUALIFY row_number() OVER (PARTITION BY key ORDER BY _mise_row) = 1` (that `Table.Distinct` keeps the first row is **[memory]**; QA checks it with `dedupe_key_first`). |
| standardize_case | `each let t = MiseCellText(_) in if t is text then Text.Upper(MiseTrim(t), "en-US") else _`, with the `ß` rule from "Upper case and ß" once the owner and QA settle it. Same table as "Case mapping": only `upper` exists. |
| fill (median) | `Vals = List.RemoveNulls(prev[c])`, `Med = if List.IsEmpty(Vals) then null else List.Percentile(Vals, 0.5, [PercentileMode = PercentileMode.ExcelInc])`, then `Table.TransformColumns(prev, {{c, each if _ = null then Med else _, type number}})`. **Not `List.Median`** and not `Table.ReplaceValue` (docs/04 5.2): the percentile is the function `quantile_cont(c::DOUBLE, 0.5)` matches, and the explicit `if` does not depend on how `ReplaceValue` matches `null`. An all-null column stays null and is `type number`. |
| fill (value) | `Table.TransformColumns(prev, {{c, each if _ = null then <literal> else _}})` with the literal written as M text or number to match SQL's literal rule. **New M text needed** (SQL rule: per-op table); until bi-expert adds it and a parity golden, the M emitter throws on `value`. |
| fill (down) | `Table.FillDown(prev, {"Col"})`. **New M text needed**, same condition. |
| remove_null_rows | `Table.SelectRows(prev, each [c1] <> null and [c2] <> null)`, which is the SQL `WHERE c1 IS NOT NULL AND c2 IS NOT NULL` (any listed column NULL removes the row). **New M text needed**, same condition. |
| flag_outliers (iqr) | `Vals = List.RemoveNulls(prev[c])`, `Q = if List.IsEmpty(Vals) then {null, null} else List.Percentile(Vals, {0.25, 0.75}, [PercentileMode = PercentileMode.ExcelInc])`, `Lo = Q{0} - k * (Q{1} - Q{0})`, `Hi = Q{1} + k * (Q{1} - Q{0})`, `Table.AddColumn(prev, "is_outlier_c", each if [c] = null or Lo = null then null else [c] < Lo or [c] > Hi, type logical)`: strict on both sides. |
| cap_outliers (iqr, recompute) | the same `Lo` and `Hi`, then `Table.TransformColumns(prev, {{c, each if _ = null then null else List.Min({List.Max({_, Lo}), Hi}), type number}})`. The `null` branch matters: SQL's `LEAST`/`GREATEST` would turn a NULL into the fence, so the SQL has the same explicit `CASE`. |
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

## Implementation notes (Phase B, `src/engine`, `src/gen/sql`)

Where each part of this document lives, and the places where the code made a choice the text left open. The goldens in
`tests/golden/sales_messy/` (86.1 and 98.3) run the real engine, so they are the check that this text and the code agree.

- **Layout.** `src/gen/sql/` is the emitter (macros, one body per op, `recipe.sql`, the `step_0` load statement). `src/engine/`:
  `handler.ts` (method table, one request at a time), `duckdb.ts` (the `EngineDb` interface and the browser DuckDB-WASM
  opener), `ingest/` (encoding, delimiter and header sniffing; the typed-cell Excel writer in `ingest/xlsx.ts`, the only
  SheetJS import), `profile/` (the named check queries and the profile), `health/score.ts` (pure arithmetic),
  `config/health-score.json`, `recipe/` (runner, schema check, Auto-Clean, step tables), `methods/` (one file per ADR 0002
  method; `aggregate`, `insightFacts` and `buildKit` belong to other experts).
- **Tests run the same engine as the browser.** `@duckdb/duckdb-wasm` ships Node bindings (`duckdb-node-blocking`), the same
  wasm build and core (v1.4.3), so goldens need no extra package. `@duckdb/node-api` 2.0.1 reports DuckDB core **v2.0.1**, which is not
  the browser's core, so it is not used for goldens (build contract §7 asks both to match).
- **`step_0` is all text.** Every column is read with `all_varchar = true`, `null_padding = true` and `parallel = false` (the
  parallel scanner refuses `null_padding` with quoted newlines; DuckDB-WASM is single-threaded anyway). Names are given to DuckDB
  from the header row read in JavaScript, so blank and repeated headers become `Column<n>` and `Name.1` (also for CSV) and are
  remembered as structure problems. The sniffer is JavaScript for delimiter, encoding and header row (a title row above the
  header defeats DuckDB's own sniffer), DuckDB for quote, escape and newline.
- **Profiling runs on a text view.** The step table is rendered to text in a temporary view (`mise_prof`), so "before" and
  "after" use identical SQL (the rule above). A column Mise has already cast (`BIGINT`, `DECIMAL`, `DOUBLE`) is canonical text
  (`12.000`), so its number format is `none` by construction and is not re-detected; otherwise `12.000` would read as ambiguous
  between `en` and `eu` and the after-clean score would be provisional.
- **`date_order` counts distinct values**, not cells (`05/11/2026` twice is one value), which is what the fixture table above shows (3).
- **`Profile.columns[].hints` (contract addition, architect review pending).** Auto-Clean needs, per column, what a
  `Profile` did not carry: cells with padding, cells that are a missing token, case variants, the date patterns found (both
  orders where both parse) and whether the numbers are whole with their measured `DECIMAL(p,s)`. They are optional and local only.
  With them `buildAutoCleanRecipe(profile, answers, options)` is a **pure function** (no DuckDB, no clock) that the app can call
  on the main thread. It never guesses: an `ambiguous` or `conflict` date column, or an `ambiguous` number column, returns the
  list of questions instead of a recipe. A numeric column whose format was ambiguous is written as `integer` and the engine
  measures it on the file once the user has answered (the effective step then carries `precision` and `scale`).
- **`indifferent` dates** (`05/05/2026`: both orders give the same date) still need a value on a numeric format, so Auto-Clean records
  `dmy` with source `evidence` and the counts; the answer cannot change any cell.
- **Effective steps.** `applyRecipe` returns, per step, the step as compiled for this file (`effective`) and `notes` such as
  `integer_to_decimal`, `precision_widened`, `leading_zeros_kept_text`. `withEffectiveSteps(recipe, result)` gives the recipe to
  save: measured precision recorded, `expected_columns` types read from the result.
- **Replay stops (never guesses).** `checkSchema` reports `missing`, `extra`, `rename_suggestions` (same letters after removing
  case, accents and punctuation, or a small edit distance), and two question lists. `needs_date_order`: a date column that is
  `ambiguous` or `conflict` with no recorded order and not kept as text; a recorded `none` where the file now has numeric dates;
  a recorded order contradicted by proof for the other order (unless the recording had already seen both). `needs_number_format`:
  a `cast` column where some value does not fit the stored grammar **and** the file has a settled reading (`unparseable` columns
  are noise: the values become NULL and are counted). `applyRecipe` refuses with `SCHEMA_MISMATCH` (missing columns, number format)
  or `NEEDS_DATE_ORDER` before it changes anything. A stored `column_map` renames the loaded columns back to the names the recipe
  expects.
- **Memory.** Step 0, the current step and the one before it stay; older tables are dropped and rebuilt from the effective steps by
  `goToStep`, `profile` and `previewRows`. `previewRows` returns `_mise_row` as its first column (cells are text or null) so the app can
  match rows between steps for the highlighted before/after view.
- **Excel.** A file must start like a ZIP or an OLE2 workbook (SheetJS would otherwise read any bytes as text). Completely empty
  rows at the end of the used range and completely empty columns at its right edge are dropped; blank rows inside the data are kept.
- **Errors.** Raw DuckDB messages can quote cell values, so they never leave the worker: parse failures are `PARSE_FAILED` with a
  generic text, memory errors `OUT_OF_MEMORY`, an unexpected exception also `PARSE_FAILED` (the closed list has no internal-error
  code; the original is only visible through `EngineDeps.onError` in tests).

## Decisions

- DuckDB-WASM in a worker with self-hosted bundles. Single-threaded build (no COOP/COEP).
- SheetJS (from the SheetJS CDN tarball, vendored) for Excel → CSV.
- Profiling with `SUMMARIZE` + named check queries. The score uses a fixed weighted formula (D12): severity = share
  of data affected, every column equal, all weights, bands and tokens in one config file with golden fixtures.
- Ambiguous day/month dates are detected, confirmed by the user before Auto-Clean and recorded in the recipe (D13).
- Casts never round: `DECIMAL` unless every value is whole; separators are stripped by a detected, recorded format;
  trim removes only the 25 Unicode white-space characters from the ends (D14).
- Recipe = versioned JSON of ops. Compile to DuckDB SQL and Power Query M with emitters
  and golden tests.
- Soft size limits: 50 MB CSV / 10 MB XLSX on mobile, measured in E2E tests.
- **Power Query parity (docs/04 section 5.4): all seven SQL proposals adopted** (one with a stated limit). Parsers read
  `mise_trim(c)`; the year is exactly 4 digits per format; integers go through `mise_whole` (`TRY_CAST`, never rounds); the `space`
  group is a character class; `fill` and `cap` give a `DOUBLE` column and the median is `quantile_cont(c::DOUBLE, 0.5)`; the
  cap keeps NULL as NULL; the outlier flag is strict; every dedupe keeps the first row by `_mise_row` and orders by it.
  The Health Score fixture is unchanged (86.1 and 98.3).
- **Excel goes through a typed-cell writer, not `sheet_to_csv`**, so SQL and `Excel.Workbook` see the same cells.

## Open items

- **Owner question: `ß` in `standardize_case`.** Proposed: keep `ß` (`Straße` becomes `STRAßE`). DuckDB's own `upper` gives `ẞ`
  and JavaScript gives `SS`. Only matters for German text; the Vietnamese and English cases are unaffected. QA still has to
  check what Power Query's `Text.Upper` does.
- ~~**Integer columns and a non-whole replay file (D14a against docs/04 5.2).**~~ Closed 2026-12-11: docs/04 5.2
  `MiseCast` gives M the same per-file branch (BI2), so `recipe.pq` and `recipe.sql` both keep `2.5`.
- **`fill` value / down, `remove_null_rows`, `cast` to `text` / `date` / `boolean` now have SQL rules** (per-op table), so the M
  emitter and a parity golden are the open part (bi-expert). `cast` to `boolean` reads only `true` / `false`; widening it to `yes` / `no` needs an M check first.
- **Blank rows in Excel.** The writer keeps them (so the row count matches `Excel.Workbook`). A way to remove all-empty rows
  (`remove_null_rows` with `columns: ["*"]` and `mode: "all"`, an emitter pair) is not in the op list yet.

- **Token matching is exact-case.** `NULL`, `n/a` and `None` are not pseudo-nulls today. A case-insensitive
  match would need the same change in the M emitter (`List.Contains` is case-sensitive). Owner decision.
- **Structure severity** is a share of columns here, but the `data-quality-health-score` skill still says "binary per issue".
  The skill needs the same wording (meta-agent). No fixture covers it yet.
- **Does the confirm step also cover ambiguous number formats?** Proposed above; D13 names only dates.
- **A date column with a "conflict" verdict:** the plan is that the user picks one order and the rest become
  empty with a count. A per-row reading of the proof values is possible but would hide the problem.
- Two-digit years and times (`05/11/26`, `05/11/2026 14:30`) are not read in v1. Excel cells with a time of day arrive as
  `YYYY-MM-DD HH:MM:SS` and are reported as unparsed, while Power Query would keep their date.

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
- Measured results in "Re-run", "Re-run 2", "Ambiguous dates", "Numbers", "Trim", "Upper case and ß", "Parity with Power Query M" and "Excel files": real DuckDB-WASM 1.32.0 (engine v1.4.3) in headless Chromium, SheetJS 0.18.5 (0.20.3 not reachable), 2026-12-11. Scratch scripts in the session scratchpad, not in the repo.
- SheetJS `SSF.is_date`, `SSF.parse_date_code`, `cellNF`, `cellText`, `rawNumbers`: https://docs.sheetjs.com/docs/api/parse-options and https://docs.sheetjs.com/docs/api/utilities (option names exercised in 0.18.5; not re-read online in this session)
- Unicode `White_Space` property (the 25 code points): https://www.unicode.org/Public/UCD/latest/ucd/PropList.txt
- Not verified in this session (Microsoft Learn was blocked): `Text.Trim` second argument, Power BI fixed decimal precision, `Date.FromText` formats.
