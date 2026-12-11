# 0001: Module boundaries and typed contracts

Status: accepted
Date: 2026-12-11

## Context
D0 promises that every file is processed in the browser and that only the schema and aggregates
leave it. A promise like that survives refactors only if the code layout makes the wrong thing hard:
if the code that holds user rows cannot reach the network, no later change can leak rows by
accident, and only a small, named folder needs a privacy review. Interview 01 proposed the layout and
noted that `knowledge/software-architect/docs/module-boundaries.md` has no rules yet for `src/gen`,
`src/ui` and `src/contracts`. Interview 04 (R8, G4) asks that the network code, the payload builder
and the shared schemas be few, central and deny-listed from the Agent Console. D17 adds optional
accounts, so a Supabase client now exists in the browser and needs a fixed home. D9 fixes the stack
(Vite, TypeScript, React, DuckDB-WASM in a worker, SheetJS, ECharts). Several experts will start
building in parallel in Phase B, and they need the contracts before the code.

Clarifications after the Phase B build review (2026-12-11, keep the decision): (1) "types + zod only" in
`src/contracts` includes small pure functions that belong to a schema and import nothing but zod and other
contract files (as `hasDigitOutsidePlaceholders` in `insight.ts` already does). Rules that the browser and a
Function must apply identically go there, not into two copies: the copy in
`netlify/functions/_lib/insights-rules.ts` was accepted only until it moves into `src/contracts` (build
contract §8). (2) Under ADR 0003 path B, `src/app/account-main.tsx` and `src/app/account-router.tsx` are the
`account.html` entry; they belong to `src/app` and follow its rules, and public routes may import
`src/app/api/auth.ts` only for display helpers that never load supabase-js (the client is a dynamic import).

## Decision
We will split the code into the areas below and enforce the import and network rules in CI with the
boundary check (`scripts/check-boundaries.mjs`, grown from
`knowledge/software-architect/examples/01-check-boundaries.mjs`). A build that fails the check is
never published.

| Area | Holds | May import | Must not |
|---|---|---|---|
| `src/contracts/` | Versioned TypeScript types and zod schemas only | `zod` | Any other `src/` area, React, DOM or worker globals, network APIs, any runtime side effect |
| `src/engine/` | The worker: DuckDB-WASM, SheetJS, ingest, profiling, Health Score, recipe runner, facts, kit build | `src/contracts`, `src/gen`, `@duckdb/duckdb-wasm`, `xlsx` | React, `src/app`, `src/ui`, `src/agents`, network APIs |
| `src/gen/` | Pure emitters: SQL, Power Query M, DAX, Tableau, star schema notes, kit README | `src/contracts` | Everything else; network APIs; DuckDB; clocks and randomness (`Date.now`, `new Date()` without an argument, `Math.random`, `crypto.randomUUID`) |
| `src/insights/` | Payload builder (PII mask, small-cell drop), digit/placeholder validator, EN/VI templates | `src/contracts`, `src/locales` | `src/app`, `src/engine` runtime code (types only), network APIs |
| `src/charts/` | Chart auto-pick rules and ECharts option builders | `src/contracts`, `echarts` | `src/app`, network APIs |
| `src/ui/` | Presentational React components and design tokens | `react`, `src/locales` types | `src/app`, `src/engine`, `src/agents`, stores, network APIs |
| `src/app/` | Public routes, store, worker client, IndexedDB | everything in `src/` except `src/agents` | Network calls outside `src/app/api/` |
| `src/app/api/` | The only network code in the browser | `src/contracts`, `@supabase/supabase-js` (only in `auth.ts`) | Requests to any URL other than same-origin `/api/*` and the Supabase auth endpoint fixed by ADR 0003 |
| `src/agents/` | The `/agents` console UI (its own HTML entry, ADR 0003) | `src/ui`, `src/contracts`, `src/locales`, `src/app/api/agents.ts`, `src/app/api/auth.ts` | `src/engine`, `src/insights`, the public store; no public route imports it |
| `netlify/functions/` | Thin, validated Functions and `_lib/` helpers | their own helpers, SDKs, zod, and `src/contracts/**` only | Any other `src/` area |
| `src/locales/` (added in Phase B wave 0) | EN/VI JSON and the small typed `t()` with its React hook | `react`, `src/contracts` | Every other `src/` area, network APIs |
| `src/sw/` (added in Phase B wave 0) | Service worker source and its vite-plugin-pwa options (ADR 0005 deny path) | `workbox-*`, its own files | Every other `src/` area; it is the one place besides `src/app/api/` that may call `fetch`, to serve the app shell |

Any other folder directly under `src/` fails the check until this table lists it. Package homes follow build
contract §2 (for example `xlsx` only in `src/engine/ingest/xlsx.ts`), and test files are not scanned.

`src/gen` is deterministic: the same contract input gives byte-identical output, and any timestamp is
passed in as an argument. That is what makes golden files possible. `src/engine` may call `src/gen`
(the recipe runner executes the SQL that `src/gen/sql` emits); `src/gen` never calls back.
`src/contracts` is the single exception to "Functions import nothing from `src/`", because one zod
schema for the insights payload must be checked in the browser and in the Function (interview 04, R8).
It stays importable from both sides only while it has no dependency other than `zod`.

The contracts live in `src/contracts/`, one file each, and every persisted or transmitted contract
carries a version field: `profile.ts` (column profile, `Issue`, Health Score breakdown, ADR 0006),
`recipe.ts` (`mise_recipe: 1`, ADR 0007), `dashboard.ts` (`mise_dashboard: 1`), `insight.ts`
(`InsightFact` with its SQL text, and the strict `InsightPayload` with a 16 KB cap), `kit.ts`
(`KitManifest`), `proposal.ts` (Agent Console proposal, ADR 0005), `worker.ts` (worker RPC, ADR 0002)
and `health-config.ts` (the config schema, ADR 0006). Every zod object used at a trust boundary is
`.strict()`. A shape change that alters stored or replayed data bumps the version and ships a
migration; nothing has shipped yet, so the version 1 shapes may still change during Phase A.

## Consequences
The privacy review shrinks to `src/app/api/`, `src/insights/` and `src/contracts/insight.ts`, and
ADR 0005 puts all three on the Agent Console deny list. Builders can start in parallel against
`src/contracts` stubs. Emitters can be golden-tested in Node with no browser and no DuckDB. The
Supabase client is confined to `src/app/api/auth.ts`, so the data pages do not load it unless a
screen needs it.

The cost is ceremony: a few more files and imports, and type-only imports where code would be
shorter. The regex network scan cannot see a library that calls `fetch` internally, so the rule for
third-party packages is that only `src/app/api/` may import a package that does network I/O (today
only `@supabase/supabase-js`); the boundary check keeps an explicit list. The CSP (ADR 0003) is the
runtime backstop for what the static check misses.

Follow-ups: meta-agent updates `knowledge/software-architect/docs/module-boundaries.md` and example
01 with the `src/contracts`, `src/gen`, `src/ui` and `src/agents` rules (build plan MA2). frontend-engineer
creates the folders and `src/contracts` stubs in Phase B. Research docs that still show the older
layout (docs/07 "Repo layout", where `src/engine` holds the emitters) follow this ADR once accepted.

## Alternatives considered
Emitters inside `src/engine` (docs/07's first layout) were rejected because they would then be
reachable only through the worker and could not be golden-tested as pure functions. A shared
`packages/` monorepo was rejected as more tooling than a single Vite app needs. Copying the payload
schema into the Function instead of importing `src/contracts` was rejected because two copies drift,
and drift in that schema is a privacy bug. Lint-only enforcement (ESLint import rules) was considered
and may be added for editor feedback, but the CI check stays the gate because it also scans for
network calls.
