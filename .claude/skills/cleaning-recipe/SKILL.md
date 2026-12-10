---
name: cleaning-recipe
description: "The Mise Cleaning Recipe: versioned JSON of typed steps, compiled to DuckDB SQL, replayed on next month's file, exported to M."
when_to_use: "Use when adding or changing a cleaning op, replaying recipes, schema-checking a new file, or storing/exporting recipes."
user-invocable: false
---

# Cleaning Recipe model

A recipe is **data, not code** (`docs/02`, section "Cleaning Recipe"):
```json
{"mise_recipe": 1, "name": "...", "created": "ISO",
 "source": {"kind": "csv|xlsx", "delimiter": ",", "encoding": "utf-8", "header_row": 1, "sheet": null,
            "expected_columns": [{"name": "Order Date", "type": "date"}]},
 "steps": [{"id": "s1", "op": "trim", "columns": ["Customer"]}, ...],
 "dashboard": {"kpis": ["sum:Amount"], "trend": "Order Date", "breakdown": "Region"}}
```
Ops: `trim`, `nullify_tokens`, `parse_date`, `cast` (with `decimal`), `dedupe` (all or key columns),
`standardize_case`, `fill` (median/value/down), `remove_null_rows`, `flag_outliers`, `cap_outliers`
(`recompute: true`), `rename`, `remove_columns`.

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
   No accounts, no server copy.
6. Version with `mise_recipe`; bump and write a migration when an op's shape changes.
7. Validate imported recipes with zod; reject unknown ops with a clear message.
