---
name: template-code-generators
description: "Build deterministic, snapshot-tested code emitters (SQL, M, DAX, Tableau, insight templates) with safe identifier escaping."
when_to_use: "Use when writing any generator that outputs code or text for users from a schema or recipe."
user-invocable: false
---

# Template code generators

Principle: **code generates code; LLMs never write SQL, M, DAX, Tableau formulas or numbers.**

- Location: `src/gen/<target>/` — pure TypeScript functions, no DOM, no network, no randomness,
  no `Date.now()` (pass timestamps in). Same input → byte-identical output.
- One function per op/template; a small composer joins them. Inputs typed (`Schema`, `Recipe`).
- **Escaping helpers per target**, each with unit tests incl. spaces, quotes, brackets, `#`,
  newlines, emoji and Vietnamese diacritics:
  - SQL `"` → `""` · M `#"..."` with `"` → `""` · DAX `'T'` with `'` → `''` and `[C]` with `]` → `]]` ·
    Tableau `[C]` with `]` → `]]`.
- **Golden files:** `tests/golden/<fixture>/<file>`; update only deliberately
  (`vitest -u` + reviewer check of the diff).
- Lints per target (balanced delimiters, function allow-list, references resolve).
- Numeric cross-check: values a generated formula should produce are computed in DuckDB and
  written to the kit README ("expected KPI values").
- Property tests (fast-check) for escaping round-trips and "never throws on any column name".
