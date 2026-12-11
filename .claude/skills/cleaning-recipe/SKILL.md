---
name: cleaning-recipe
description: "The Mise Cleaning Recipe: versioned JSON of typed steps, compiled to DuckDB SQL, replayed on next month's file, exported to M."
when_to_use: "Use when adding or changing a cleaning op, replaying recipes, schema-checking a new file, or storing/exporting recipes."
user-invocable: false
---

# Cleaning Recipe model

A recipe is **data, not code** (`docs/02` "Cleaning Recipe"; contract: **ADR 0007**, zod schema in
`src/contracts/recipe.ts`, unknown fields and ops rejected):
```json
{"mise_recipe": 1, "name": "...", "created": "ISO",
 "source": {"kind": "csv|xlsx", "delimiter": ",", "encoding": "utf-8", "header_row": 1, "sheet": null,
            "expected_columns": [{"name": "Order Date", "type": "date"},
                                 {"name": "Ref", "type": "text", "keep_as_text": true}]},
 "steps": [
  {"id": "s1", "op": "trim", "columns": ["Customer"]},
  {"id": "s3", "op": "parse_date", "column": "Order Date", "formats": ["%Y-%m-%d", "%d/%m/%Y"],
   "day_month_order": {"value": "dmy", "source": "user", "evidence": {"day_first": 0, "month_first": 0, "ambiguous": 3}}},
  {"id": "s4", "op": "cast", "column": "Amount", "to": "decimal", "precision": 6, "scale": 2,
   "number_format": {"label": "en", "decimal": ".", "group": ",", "source": "evidence"}}],
 "dashboard": {"kpis": ["sum:Amount"], "trend": "Order Date", "breakdown": "Region"}}
```
Ops: `trim`, `nullify_tokens` (stores the token list it used), `parse_date`, `cast`, `dedupe` (all or key
columns), `standardize_case`, `fill` (median/value/down), `remove_null_rows`, `flag_outliers`, `cap_outliers`
(`recompute: true`), `rename`, `remove_columns`.

## Fields that keep SQL and M identical (D13, D14, ADR 0007)
- **Every step is self-contained:** emitters read only the step (and the recipe version's trim set), never the
  file, the device locale or a global setting.
- **`parse_date`:** `formats` = ordered strptime list; `day_month_order.value` `dmy` | `mdy` | `none` (no numeric
  date seen); `.source` `user` | `evidence` | `none_needed` (no "guess" value); `.evidence` = counts, never values.
  zod rejects: a numeric day/month format without `dmy`/`mdy`; a value that disagrees with the formats; a list
  holding both `%d/%m/%Y` and `%m/%d/%Y`. A column kept as text gets **no** `parse_date` step and
  `"keep_as_text": true` in `expected_columns`. Missing order → `NEEDS_DATE_ORDER`; replay never guesses.
- **`cast`:** `to` is a logical type `integer` | `decimal` | `date` | `text` | `boolean` (never `double` or an
  engine type). `number_format: {label: en|eu|space|apostrophe|none, decimal, group, source}` is the only thing
  the emitters read; both apply the strict grammar (non-fitting value → NULL and counted, never repaired) and M
  passes **no culture**. `decimal` → DuckDB `DECIMAL(p,s)` (measured, re-measured each run, only widened) and M
  `type number`. **`integer` is evaluated per file:** `BIGINT` / `Int64.Type` only if every non-missing value is
  whole, otherwise kept decimal and reported. Leading zeros (`007`) keep the column as text.
- **Trim:** leading and trailing only; the 25 Unicode `White_Space` code points, exported as `TRIM_CHARS` and
  rendered as the `mise_trim` SQL macro and an M `MiseTrim` that passes the same list to `Text.Trim`. Never a
  platform default `trim(x)`. Changing the set needs a new `mise_recipe` version.
- **Parity goldens** in `tests/golden/parity/`: one fixture through both emitters, cell for cell.

## Rules
1. **One op = one SQL emitter + one M emitter + one Learn-mode text (EN/VI) + golden tests.**
   Never add an op to only one target.
2. Replay starts with a **schema check** (`expected_columns` vs the new file): report missing,
   renamed, extra columns; offer a rename mapping and store it in the recipe.
3. Each step compiles to `CREATE OR REPLACE TABLE step_n AS SELECT ... FROM step_{n-1}`; keep the
   intermediate tables for before/after and undo.
4. Store **parameters, not results**. Thresholds with `recompute: true` are recomputed per file;
   frozen values only if the user pins them.
5. Storage: IndexedDB locally; export/import `.mise.json` (and `mise.recipe.json` in the kit).
   No server copy: Supabase holds accounts only, never recipes (D17).
6. Version with `mise_recipe`; bump and write a migration when an op's shape changes.
7. Validate imported recipes with zod; reject unknown ops with a clear message.
