# Agent knowledge

Each agent in `.claude/agents/` has its own folder here. Every agent file tells it to **read its whole
folder before answering and to prefer it over memory**.

```
knowledge/<agent-name>/
  docs/       notes taken from the official documentation, each with its source link and retrieval date
  examples/   2-3 small worked examples that show what good looks like; every runnable one passes
knowledge/_harness/   shared test runner: node_modules, a static server, a DuckDB-WASM browser runner
```

All notes were retrieved on **2026-12-10**, except `supabase-auth-engineer`'s (**2026-12-11**; supabase.com and
developers.google.com were blocked from that session, so two of its notes are marked NOT FETCHED and must be
re-checked against the official pages). On 2026-12-11 (MA2) notes were updated for D12-D19 and ADRs 0001-0007;
`learn.microsoft.com` and `duckdb.org` were blocked, so `bi-expert/docs/m-functions-to-verify.md` is NOT FETCHED and
the new DuckDB section in `data-profiling-engineer/docs/duckdb-wasm.md` is backed by a measuring example instead. Only the `meta-agent` edits this folder (it is on the Agent
Console's deny list, like `.claude/`).

## Run the examples

```bash
node knowledge/_harness/setup.cjs              # once per clone: npm ci, Playwright Chromium, Python deps into _harness/.pydeps
node knowledge/_harness/run-all.cjs            # all 48 examples, about a minute
node knowledge/_harness/run-all.cjs qa-engineer  # one agent
(cd knowledge && node_modules/.bin/tsc -p .)   # typecheck the TypeScript examples
```

Needs Node 22 and Python 3 with pip; nothing is installed globally. `setup.cjs` installs the npm packages
from the lockfile, Playwright's Chromium, and the Python packages in `_harness/requirements.txt` (duckdb,
PyYAML) into the git-ignored `_harness/.pydeps`, which `run-all.cjs` puts on `PYTHONPATH`. `run-all.cjs` also
creates the git-ignored symlink `knowledge/node_modules` → `_harness/node_modules` when it is missing, so examples
under `knowledge/<agent>/examples/` resolve packages such as `picomatch` and `zod` from a fresh clone. Nothing calls a paid API: the Claude and GitHub examples use local
mock servers, and the World Bank examples use saved responses.

## Index

| Agent | Official sources in `docs/` | Examples (all run and pass) |
|---|---|---|
| orchestrator | Claude Code subagents (parallel runs, limits, fresh context) | handoff parser, parallel wave planner, commit-message check |
| meta-agent | Claude Code subagents + skills (frontmatter, preloading, silent failures) | team linter run on the real `.claude/`, linter catches 8 planted mistakes, a model agent + skill |
| software-architect | Nygard's ADR format; Mise module boundaries per ADR 0001 (TypeScript API) | boundary checker (contracts, engine, gen, insights, ui, app/api, agents, Functions), ADR linter with a worked ADR chain (skips README.md; the real `docs/adr` lints clean) |
| data-profiling-engineer | DuckDB-WASM, SheetJS; measured parity gotchas | profile a messy CSV, XLSX → DuckDB, recipe replay (ADR 0007 shape), engine gotchas (quantile on DOUBLE, DECIMAL via Arrow, trim set, TRY_CAST, date lists) |
| dataviz-designer | Apache ECharts handbook/API | modular ECharts with aria, auto-pick rules, DuckDB cross-filter |
| bi-expert | Microsoft DAX and Power Query M references; Tableau calculated fields; open M/DAX questions (NOT FETCHED) | DAX with expected values, IQR fences = Power Query, Tableau fields |
| insight-writer | MDN Intl.NumberFormat/DateTimeFormat; Claude structured outputs | placeholder + no-digit validator, en/vi formatting, Show-your-work SQL in DuckDB |
| worldbank-api-integrator | World Bank Indicators API v2 | all pages → CSV, cached proxy Function, pivot wide in DuckDB |
| pwa-mobile-expert | MDN + web.dev: manifest, installability, service workers, iOS/Android install | manifest check, offline shell on Pixel 7, install-UX decision |
| security-privacy-expert | OWASP CSP + LLM prompt injection; GitHub fine-grained PAT; Supabase JWT | strict CSP still runs DuckDB and blocks exfiltration, path guard (full docs/08 §5.8 deny list), JWT + owner pin + `profiles.role` check (401/403/503) |
| agent-console-engineer | Claude API (Messages, models, streaming, tools, caching); GitHub Git Data API | atomic Approve commit with race handling, streamed chat + tool + cache with the real SDK, agents index |
| netlify-engineer | Netlify Functions, limits, env vars, headers, Blobs, rate limits | job store with ETags on a real Blobs server, Function config + headers, netlify.toml check |
| frontend-engineer | Vite env and modes; MDN postMessage + transferables | worker RPC with transfer, real Vite build proves secrets stay out of the bundle |
| ui-designer-appleliquid-glass | Apple HIG Materials (Liquid Glass), Color, Typography, Accessibility | token contrast in 4 appearances, glass fallbacks on iPhone 13 |
| ux-designer-applehig | Apple HIG Accessibility, Layout | flow checker (no dead ends, undo, recovery copy), 44 pt targets + 200% text + Undo on phones |
| qa-engineer | Playwright emulation, axe-core | axe on iPhone/Pixel, vi-VN + dark + reduced motion, golden files |
| supabase-auth-engineer | supabase-js 2.120.0 auth API (from the npm package's JSDoc and code); RLS proven in PGlite. **Not fetched:** Supabase Auth guides (passwords, sessions, redirect URLs, signing keys, token hook, Google) and Google OAuth client docs | profiles + RLS in PGlite (user can't change their role), sign-up trigger ignores metadata + custom access token hook, JWKS ES256 token + `super_admin` check against a local Supabase mock (also shows `getClaims` skips iss/aud) |

## Things the examples found (now written into the notes)

- DuckDB-WASM: without `'wasm-unsafe-eval'` in the CSP, instantiation **hangs** rather than throws;
  `SUMMARIZE` percentages are DECIMAL and arrive as unscaled integers unless cast to DOUBLE.
- The npm `@duckdb/duckdb-wasm` used here is 1.32.0 while duckdb.org lists 2.0.1 as stable: check before pinning.
- Claude TypeScript SDK 1.20.0 sends the key as `authorization: Bearer`, not `x-api-key`: redact both in logs.
- Netlify Blobs: every write replaces metadata (carry it forward); Free plan has 2 rate-limit rules;
  env-var scopes are Pro-only, so on Free every env var is visible to the build.
- Insight validator: placeholder names (`{p1}`) contain digits, so strip them before checking for
  numbers; Vietnamese "không", "một", "năm", "ba" are everyday words and must not count as numbers.
- Liquid Glass-style surfaces: at 72% opacity secondary labels fall to about 3.1:1 over contrasting
  content; Mise's regular glass is 85%. Playwright's `emulateMedia` can't emulate reduced transparency
  (use CDP `Emulation.setEmulatedMedia`).
- TypeScript 7 (native) has no JS compiler API; tools that read imports use TypeScript 5 under the
  alias `typescript-api`.
- Claude Code silently ignores unknown frontmatter fields and missing preloaded skills: the
  meta-agent's linter catches both.
- Agent Console deny list now also covers `CLAUDE.md`, `knowledge/**`, `docs/decisions.md` and (VS1, ADR 0005)
  `src/contracts/**`, `src/insights/payload/**`, `src/app/api/**`, `src/agents/**`, `src/sw/**`, `supabase/**`,
  `**/_headers`, `**/_redirects`, `index.html`, `agents.html`.
- DuckDB (example 04): `quantile_cont` on DECIMAL rounds the quartile; `trim(x)` keeps tab/LF/CR and 5 more white-space
  characters; `TRY_CAST('2.5' AS BIGINT)` is 3; `try_strptime` with a list returns the first match.
- supabase-js 2.120.0: the default `flowType` is `'implicit'` (set `'pkce'`), and `auth.getClaims()` checks only the
  signature and `exp`, **not `iss` or `aud`**. Check those yourself. `signOut()` defaults to the `global` scope.
- Postgres RLS (PGlite): a guard trigger on `profiles.role` does not stop a `security definer` function, which runs
  as the owner, so the sign-up trigger must never read `raw_user_meta_data`. Functions are executable by PUBLIC until revoked.
