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
| Missing (incl. pseudo-nulls) | `COUNT(*) FILTER (WHERE c IS NULL OR mise_trim(c) IN ('', 'NA', 'N/A', 'null', '-', '#N/A'))`. `mise_trim` is the one trim function defined under "Trim" below; the token list comes from the config file (exact-case match). |
| Exact duplicate rows | `SELECT (SELECT count(*) FROM raw) - (SELECT count(*) FROM (SELECT DISTINCT * FROM raw))`. Do not use `count(DISTINCT (COLUMNS(*)))` or `hash(COLUMNS(*))`: `COLUMNS(*)` expands to one expression per column, not one per row (verified in `knowledge/data-profiling-engineer/examples/01-profile-messy-csv.mjs`). |
| Key duplicates | Duplicates on an ID-like column (name matches `id|code|mã` and approx_unique ≈ count) |
| Wrong type | On the varchar copy: share of non-missing values that do not parse in the column's dominant type. Numbers parse with the strict grammar under "Numbers" below, so `1,234.5` and `12,5` count as numbers, not as text. Dates parse if they fit any known format, in either day/month order, so the score never depends on a guessed order (see "Ambiguous dates"). Flag "mostly numeric stored as text", "decimal comma" and "mixed date formats". |
| Inconsistent categories | `lower(mise_trim(c))` distinct count < raw distinct count, or any value with `c <> mise_trim(c)`: casing or whitespace variants |
| Outliers | IQR rule: `q1 - 1.5*IQR`, `q3 + 1.5*IQR` (robust, explainable for Learn mode). **Always `quantile_cont(c::DOUBLE, ...)`**: on a DECIMAL column DuckDB returns a DECIMAL and rounds the interpolated quartile (measured: values 1.00, 1.01, 1.02, 1.03 give q25 `1.00` as DECIMAL(6,2) but `1.0075` as DOUBLE), which would move the fences and differ from Power Query. |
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

Further golden cases, with the values measured on 2026-12-11, are in the D13 and D14 sections. Property tests: the
score is always in 0-100, it never goes up when a count of affected data goes up, and the weights sum to 100.

## Auto-Clean

Auto-Clean = apply the default fix for each detected issue, as **recipe steps** (below), then
show **before/after**: the score before and after, row counts, and a side-by-side sample with
changed cells highlighted (`EXCEPT` / anti-join on a row id added at load: `ROW_NUMBER() OVER () AS _mise_row`).

Default fixes (conservative, never destructive without showing):

| Issue | Default step | DuckDB SQL |
|---|---|---|
| Whitespace | `trim` | `mise_trim(c)` (leading and trailing whitespace only; set under "Trim") |
| Pseudo-nulls | `nullify_tokens` | `CASE WHEN mise_trim(c) IN (...) THEN NULL ELSE c END` |
| Text numbers / decimal comma / thousands separators | `cast` | strip by the detected or confirmed number format, then `BIGINT` only if every value is whole, else `DECIMAL(p,s)` (see "Numbers") |
| Text dates | `parse_date` | `try_strptime(c, [<formats>])::DATE`, after the user confirmed any ambiguous day/month order (see "Ambiguous dates") |
| Exact duplicate rows | `dedupe` | `SELECT DISTINCT * EXCLUDE (_mise_row) ...` |
| Category variants | `standardize_case` | `upper(mise_trim(c))` or a mapping table |
| Missing numeric | `fill` (median) *or flag only* | `COALESCE(c, median)`, opt-in because filling can bias analysis (explained in Learn mode) |
| Outliers | `flag` (add `is_outlier_c`) by default. `cap` is opt-in. | fences from `quantile_cont(c::DOUBLE, ...)`; cap is `LEAST(GREATEST(c::DOUBLE, lo), hi)` |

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
- The SQL emitter writes `try_strptime("Order Date", ['%Y-%m-%d','%d/%m/%Y','%b %d %Y'])::DATE`. Single-digit
  parts parse (`5/1/2026` with `%d/%m/%Y` is 5 January; measured). The M emitter (BI Expert) maps the same
  list, in the same order, to `Date.FromText` formats.
- **Recipe validation (zod) rejects**: (1) a numeric day/month format in `formats` with no `day_month_order`;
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
| `space` | space, U+00A0 or U+202F | `,` | French-style exports |
| `apostrophe` | `'` | `.` | Swiss |

Removing the separators, for a chosen format: delete the group character, then turn `D` into `.` (in this order,
because `G` and `D` swap meaning between `en` and `eu`). A value that does not fit the grammar becomes NULL
and is counted, never "repaired".

```sql
-- en:   CASE WHEN regexp_full_match(v, '[+-]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?')  THEN replace(v, ',', '') END
-- eu:   CASE WHEN regexp_full_match(v, '[+-]?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?')  THEN replace(replace(v, '.', ''), ',', '.') END
```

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
   `BIGINT` (`CAST(regexp_replace(v, '\.0+$', '') AS BIGINT)`), or `DECIMAL(p,0)` when a value has more than 18 digits
   (`TRY_CAST('12345678901234567890' AS BIGINT)` is NULL in DuckDB), and stays text beyond 38 digits.
   `2.0` and `5.00` are whole; `2.5` is not.
2. **Anything else stays decimal:** `DECIMAL(p,s)` with `s` = the most fractional digits in any value (trailing zeros count),
   `p` = the most integer digits + `s`, capped at 38. `25.50, 12, 9999.00` gives `DECIMAL(6,2)`; `2, 2.5` gives `DECIMAL(2,1)`.
   Because `s` is the largest scale in the data, no value is ever rounded. Beyond 38 digits the column stays text and is flagged.
3. **Never use DuckDB's own rounding.** `TRY_CAST('2.5' AS BIGINT)` is `3` in DuckDB (measured), where Power Query's
   whole-number conversion gives 2; that is the mismatch D14 removes. Mise never casts a non-whole value to an integer type.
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

Related: `nullify_tokens` compares the **trimmed** value against the token list, and the "inconsistent categories" and
"padded text" checks use the same `mise_trim`, so a value the trim step changes is exactly a value the profile flagged.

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
   and "Numbers"). `recipe.sql` starts with the `mise_trim` macro.

## Translating a recipe to Power Query M

The export is a single `let ... in` query the user pastes into **Power Query → Advanced Editor**.
Each step becomes one named M step. Mapping:

| Recipe op | Power Query M |
|---|---|
| source csv | `Source = Csv.Document(File.Contents(FilePath), [Delimiter=",", Encoding=65001, QuoteStyle=QuoteStyle.Csv]), Promoted = Table.PromoteHeaders(Source, [PromoteAllScalars=true])` |
| source xlsx | `Source = Excel.Workbook(File.Contents(FilePath), null, true), Sheet = Source{[Item="Sheet1",Kind="Sheet"]}[Data], Promoted = Table.PromoteHeaders(Sheet, [PromoteAllScalars=true])` |
| trim | `Table.TransformColumns(prev, {{"Customer", each Text.Trim(_, <the 25-character set>), type text}, ...})`. Must pass the set explicitly, as in "Trim" (BI1 to confirm the signature). |
| nullify_tokens | `Table.ReplaceValue(prev, "N/A", null, Replacer.ReplaceValue, {"Col"})` (one per token) |
| parse_date | One `Date.FromText` attempt per entry of `formats`, in order, with the format string mapped from the `strptime` pattern. The order comes from `day_month_order`, **not** from a culture shortcut (a culture silently picks day-first or month-first, which D13 forbids). BI1 owns the exact M. |
| cast | Strip by `number_format` with the strict grammar, then integer only if `to` is `integer`, else a decimal number. No culture shortcut (BI1 owns the M; see "Numbers" for the parity notes). |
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
- Profiling with `SUMMARIZE` + named check queries. The score uses a fixed weighted formula (D12): severity = share
  of data affected, every column equal, all weights, bands and tokens in one config file with golden fixtures.
- Ambiguous day/month dates are detected, confirmed by the user before Auto-Clean and recorded in the recipe (D13).
- Casts never round: `DECIMAL` unless every value is whole; separators are stripped by a detected, recorded format;
  trim removes only the 25 Unicode white-space characters from the ends (D14).
- Recipe = versioned JSON of ops. Compile to DuckDB SQL and Power Query M with emitters
  and golden tests.
- Soft size limits: 50 MB CSV / 10 MB XLSX on mobile, measured in E2E tests.

## Open items

- **Token matching is exact-case.** `NULL`, `n/a` and `None` are not pseudo-nulls today. A case-insensitive
  match would need the same change in the M emitter (`List.Contains` is case-sensitive). Owner decision.
- **Structure severity** is a share of columns here, but the `data-quality-health-score` skill still says "binary per issue".
  The skill needs the same wording (meta-agent). No fixture covers it yet.
- **Does the confirm step also cover ambiguous number formats?** Proposed above; D13 names only dates.
- **A date column with a "conflict" verdict:** the plan is that the user picks one order and the rest become
  empty with a count. A per-row reading of the proof values is possible but would hide the problem.
- Two-digit years and times (`05/11/26`, `05/11/2026 14:30`) are not read in v1.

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
- Measured results in "Re-run", "Ambiguous dates", "Numbers" and "Trim": real DuckDB-WASM 1.32.0 in headless Chromium, 2026-12-11. Scratch scripts in the session scratchpad, not in the repo.
- Unicode `White_Space` property (the 25 code points): https://www.unicode.org/Public/UCD/latest/ucd/PropList.txt
- Not verified in this session (Microsoft Learn was blocked): `Text.Trim` second argument, Power BI fixed decimal precision, `Date.FromText` formats.
