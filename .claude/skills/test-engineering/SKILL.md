---
name: test-engineering
description: "Mise test strategy: Vitest unit and golden files, fast-check, MSW for Functions, Playwright on iPhone/Pixel with axe."
when_to_use: "Use when writing tests for any module, adding fixtures, or deciding what must be tested before merge."
user-invocable: false
---

# Test engineering (docs/09)

| Layer | Tool | Must cover |
|---|---|---|
| Unit | Vitest | profiling checks, score weights, recipe compile, chart rules, escaping, validators |
| Golden files | Vitest snapshots `tests/golden/<fixture>/` | `profile.json`, `score.json`, `recipe.sql`, `recipe.pq`, `measures.dax`, `calculated_fields.md`, `star_schema.md` |
| Property | fast-check | escaping never breaks, recipe replay is idempotent where expected |
| Functions | Vitest + MSW (mock Anthropic, GitHub, World Bank) | payload validation, size caps, digit validator, fallbacks, auth 401/403, path allow/deny, stale base sha |
| E2E | Playwright: iPhone 14, Pixel 7, desktop | upload → score → clean → dashboard → kit; sample dataset; offline mode; install hint |
| A11y | @axe-core/playwright on every route | zero serious/critical violations |
| Security | CI | `dist/` secret scan, one-CSP-per-route header test, empty-env build check, console Functions 401/403 negative tests (docs/08 §5.3, incl. self-promotion), canary test incl. `/auth/v1/*` bodies |

- Health Score goldens (`tests/golden/sales_messy/`, 86.1 → 98.3, ADR 0006) and SQL/M parity goldens
  (`tests/golden/parity/`, ADR 0007).
- Fixtures in `tests/fixtures/`: messy CSVs (semicolon + decimal comma, BOM, title rows, mixed
  dates, VI diacritics, duplicates, outliers), an XLSX with several sheets, a World Bank sample.
- **No paid LLM eval in CI (D4).** Mock the Anthropic client; test the validator and fallbacks.
- Pass `--trace off` to Playwright unless debugging a failure.
- Every emitter change ships with golden updates reviewed in the diff; every UI flow with an E2E + axe check.
