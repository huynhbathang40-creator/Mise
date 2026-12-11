# Phase B build contract

Owner: `software-architect` (Ines), 2026-12-11. Binding for Phase B together with ADRs 0001-0008;
[decisions.md](decisions.md) overrides it. Goal: several experts build at the same time and **no two agents edit the
same file in the same wave**. A change to this file goes through the orchestrator with an architect review.

## 1. Ownership rules
1. **Every file has one owner** (the folder table in §3). Only the owner edits it. Anyone else who needs a change
   writes it in their Handoff block "Next" for the owner.
2. **Only the orchestrator or frontend-engineer edits `package.json` and `package-lock.json`.** An agent that needs a
   dependency asks in its Handoff (name, version, why, which folder imports it). Security reviews every new runtime
   dependency. The same rule covers the root config files in §3.
3. **Registry files are written once, in wave 0, with every entry stubbed**: the router (all routes), the engine
   method table (all ADR 0002 methods) and `src/contracts/*`. Later waves fill the stub *files*; nobody re-edits a
   registry to add an entry without an orchestrator task.
4. **Contracts** (`src/contracts/**`): one content owner per file (§3). Every change needs an architect review;
   `insight.ts` also needs security-privacy-expert sign-off. A shape change to stored data bumps its version field.
5. Boundaries are ADR 0001 and run in CI as `npm run check:boundaries`. A failing check blocks the merge.
6. Tests live with their owner's folder in `tests/` (§3). **No test or helper file sits at the top level of
   `netlify/functions/`**: every top-level file there is deployed as a public Function.

## 2. Packages (pinned; the lockfile is committed)
| Package | Version | Imported only by |
|---|---|---|
| `react`, `react-dom` | ^19.3 | `src/app`, `src/ui`, `src/agents` |
| `react-router` | ^8.5 | `src/app/router.tsx`, `src/agents/` |
| `zod` | ^4.6 | `src/contracts` (others import the schemas, not zod, where they can) |
| `@duckdb/duckdb-wasm` | **1.32.0 exact** (all docs/02 measurements; npm `latest` is a dev build) | `src/engine` |
| `xlsx` (SheetJS) | **0.18.5 exact, from npm** (cdn.sheetjs.com is blocked here; see §7) | `src/engine/ingest/xlsx.ts` only |
| `echarts` | ^6.1 (modular imports) | `src/charts` |
| `fflate` | ^0.8 (**not jszip**: docs/04 §4 and docs/07 chose it; smaller, streaming) | `src/engine/kit/zip.ts` |
| `idb` | ^8.0 | `src/app/store/idb.ts` |
| `@supabase/supabase-js` | ^2.120 | `src/app/api/auth.ts` only (ADR 0001, 0008) |
| `@netlify/functions`, `@netlify/blobs` | ^7.0, ^11.1 | `netlify/functions` |
| `jose` | ^6.3 | `netlify/functions/_lib/auth.ts` |
| `@anthropic-ai/sdk` | ^1.20 | `netlify/functions/_lib/anthropic.ts` only (`apiKey: requireEnv(...)` always) |

Dev only: `vite` ^8.4, `@vitejs/plugin-react` ^6.3, `vite-plugin-pwa` ^2.0 (`injectManifest`), `typescript` ^7.0 plus
`typescript-api` = `npm:typescript@^5.9.3` (TS 7 has no JS compiler API; the boundary check needs it), `tsx`,
`@types/node`, `vitest` ^5.1, `@playwright/test` ^1.66, `@axe-core/playwright` ^4.14, `fast-check` ^4.11, `msw` ^3.0,
`@electric-sql/pglite` ^0.6.3, `@duckdb/node-api` (the release whose DuckDB core equals duckdb-wasm 1.32.0's; check
with `PRAGMA version` in both, docs/09 §1), `eslint` + `eslint-plugin-jsx-a11y`, `prettier`. No state library (React
context + `useSyncExternalStore`), no i18n library (`src/locales/index.ts` is a small typed `t()`), no CDN anything.

## 3. Layout and owners
| Path | Owner | Notes |
|---|---|---|
| `package.json`, lockfile, `tsconfig*.json`, `vite.config.ts`, `vitest.config.ts`, `eslint.config.js`, `index.html`, `agents.html` (+ `account.html` only under path B) | frontend-engineer | Vite multi-page input; `vite.config.ts` imports PWA options from `src/sw/pwa-options.ts` |
| `src/contracts/{profile,health-config,worker,recipe}.ts` | data-profiling-engineer | Wave 0 stubs by software-architect |
| `src/contracts/{dashboard,insight,kit,proposal}.ts` | dataviz-designer, insight-writer, bi-expert, agent-console-engineer | as listed, same order |
| `src/engine/{worker,handler,duckdb}.ts`, `ingest/`, `profile/`, `health/`, `recipe/`, `config/health-score.json`, `methods/` (one file per ADR 0002 method) | data-profiling-engineer | Handler table stubbed in wave 0 |
| `src/engine/methods/insightFacts.ts`, `src/engine/facts/` | insight-writer | Facts SQL; numbers come from DuckDB |
| `src/engine/methods/buildKit.ts`, `src/engine/kit/` (star schema build, CSV export with BOM, `zip.ts`) | bi-expert | |
| `src/engine/methods/aggregate.ts` | dataviz-designer | `DashboardSpec` in, aggregates out |
| `src/gen/sql/` | data-profiling-engineer | Pure; macros `mise_trim` etc. (docs/02) |
| `src/gen/{m,dax,tableau,kit}/` | bi-expert | Pure; `kit/` = README.txt, star_schema.md, data_dictionary |
| `src/insights/{payload,validator,templates}/` | insight-writer | `payload/` needs Security sign-off (deny-listed, ADR 0005) |
| `src/charts/` | dataviz-designer | Auto-pick + ECharts option builders |
| `src/ui/tokens/`, `src/ui/glass/` | ui-designer-appleliquid-glass | Tokens, materials, reduced-transparency fallbacks |
| `src/ui/components/` | frontend-engineer | Presentational; Wren reviews interaction and a11y |
| `src/app/{main.tsx,App.tsx,router.tsx,engine-client.ts}`, `store/`, `routes/` (except below) | frontend-engineer | Routes are lazy; one file per route |
| `src/app/routes/dashboard.tsx`, `src/app/features/dashboard/` | dataviz-designer | |
| `src/app/api/{insights,worldbank}.ts` | frontend-engineer (worldbank: worldbank-api-integrator) | Same-origin `/api/*` only; never attach the Supabase token |
| `src/app/api/auth.ts`, `src/app/routes/account/` | supabase-auth-engineer | The only supabase-js import |
| `src/app/account-main.tsx`, `src/app/account-router.tsx` | frontend-engineer | `account.html` entry (path B); supabase-auth-engineer reviews route changes |
| `src/app/api/agents.ts`, `src/agents/` (`gate.tsx`, `console/**`) | agent-console-engineer | Never imported by public code |
| `src/sw/` (`sw.ts`, `pwa-options.ts`), `public/manifest` icons | pwa-mobile-expert | Pins ADR 0005's service-worker deny path as `src/sw/**` |
| `src/locales/{en,vi}/<area>.json` | the area's owner drafts EN/VI keys; insight-writer edits wording in a later wave | `src/locales/index.ts`: frontend-engineer |
| `netlify/functions/insights.mts` | insight-writer | Haiku, template fallback, D20 refusal rule |
| `netlify/functions/worldbank.mts` | worldbank-api-integrator | Whitelist, 24 h Blobs cache |
| `netlify/functions/agents-{list,chat,jobs,proposals,approve}.mts`, `job-background.mts`, `_lib/{auth,paths,screen,github,agents,agents-data,console,console-store,deps,proposals,tools,generated.d}.ts`, `_lib/routes/` | agent-console-engineer | `_lib/auth.ts` per ADR 0008 |
| `netlify/functions/_lib/{insights-prompt,insights-rules}.ts` | insight-writer | `insights-rules.ts` is a temporary copy (§8) |
| `netlify/functions/_lib/worldbank.ts` | worldbank-api-integrator | |
| `netlify/functions/_lib/{env,anthropic,budget,ratelimit,http,blobs}.ts`, `netlify.toml`, `scripts/{build-agents.ts,assert-clean-env.mjs,scan-secrets.mjs,check-headers.sh,check-supabase-origin.mjs}` | netlify-engineer | `_generated/` is git-ignored (ADR 0004); agent-console-engineer may extend `build-agents.ts` only through an orchestrator task (§8) |
| `scripts/gen-icons.mjs`, `public/offline.html` | pwa-mobile-expert | |
| `scripts/check-boundaries.mjs` | software-architect | Grown from `knowledge/software-architect/examples/01` |
| `supabase/**` | supabase-auth-engineer | The owner runs the SQL; no agent applies it |
| `tests/unit/<area>/`, `tests/functions/<fn>/` | the owner of that area or Function | |
| `tests/golden/sales_messy/` / `tests/golden/parity/`, `tests/golden/kit/` | data-profiling-engineer / bi-expert | Updated only with a human-read diff |
| `tests/helpers/` | qa-engineer | Shared test helpers (real DuckDB-WASM in Node, golden compare); owners add helpers through QA |
| `tests/fixtures/`, `tests/e2e/`, `tests/functions/_kit/`, `tests/sql/`, `playwright.config.ts` | qa-engineer | |
| `tests/build/` | netlify-engineer | |
| `docs/adr/`, this file | software-architect | |

## 4. npm scripts (frontend-engineer writes them in wave 0)
| Script | Runs |
|---|---|
| `dev` | `vite` |
| `build` | `tsx scripts/build-agents.ts && vite build` (writes `netlify/functions/_generated/agents.json`, never `dist/`) |
| `test` | `vitest run` (unit, golden, parity, property, Functions, SQL) |
| `test:golden` | `vitest run tests/golden` |
| `e2e` | `playwright test` |
| `check:boundaries` | `node scripts/check-boundaries.mjs .` |
| `check:secrets` | `node scripts/scan-secrets.mjs dist` (and the source rules of docs/09 B4) |
| `typecheck`, `lint` | `tsc --noEmit`, `eslint .` |
| `build:ci` | `typecheck`, `lint`, `check:boundaries`, `test`, `build`, `check:secrets`: the Netlify command runs it under `env -i` (docs/07) |

## 5. Routes and entries
| URL | Entry | Code | CSP `connect-src` |
|---|---|---|---|
| `/`, `/clean`, `/dashboard`, `/kit`, `/learn`, `/how-it-works`, `/resources` | `index.html` | `src/app/routes/*.tsx` | `'self'` only, both paths |
| `/account/*` (sign-up, log-in, forgot, `callback`, `confirm`, `reset`) | path A: `index.html`; path B: `account.html` | `src/app/routes/account/` | A: `'self'`; B: `'self'` + Supabase origin |
| `/agents`, `/agents/*` | `agents.html` (ADR 0003) | `src/agents/` | A: `'self'`; B: `'self'` + Supabase origin |

`/how-it-works` and `/resources` are static content pages: no engine, no network, strict CSP, and they get the same
a11y spec as the other routes. Redirect order (netlify-engineer): Function paths, `/auth/v1/<endpoint>` rewrites,
the always-on `/rest/*` 404, `/agents/*` → `/agents.html` 200, (`/account/*` → `/account.html` 200 in path B),
`/*` → `/index.html` 200.

## 6. Functions (`netlify/functions/*.mts`, `export const config = { path }`)
| Path | File | Kind | Auth | Limit |
|---|---|---|---|---|
| `POST /api/insights` | `insights.mts` | sync | anonymous (D19) | `rateLimit` rule 1; budget `insights/<date>` |
| `GET /api/worldbank` | `worldbank.mts` | sync | anonymous | Blobs per-IP counter; 24 h cache |
| `GET /api/agents/list` | `agents-list.mts` | sync | `requireOwner` | Blobs counter |
| `POST /api/agents/chat` | `agents-chat.mts` | streaming | `requireOwner` + `getUser` | `rateLimit` rule 2; budget `agents/<date>` |
| `POST /api/agents/jobs`, `GET /api/agents/jobs/:id` | `agents-jobs.mts` | sync, starts `job-background.mts` (no path, run token) | `requireOwner` | Blobs counter |
| `GET/POST /api/agents/proposals` | `agents-proposals.mts` | sync | `requireOwner` | Blobs counter |
| `POST /api/agents/approve` | `agents-approve.mts` | sync | `requireOwner` + `getUser` + 12 h fresh login | Blobs counter |

Functions import only `src/contracts/**` from `src/` (ADR 0001); each sets its own `nosniff`, `no-store` and
`Referrer-Policy` headers.

## 7. Waves and open risks
- **Wave 0 (parallel, two agents):** software-architect writes `src/contracts/*` stubs and `scripts/check-boundaries.mjs`;
  frontend-engineer writes the root configs, `package.json` with §2 and §4, both HTML entries, the router with every
  route stubbed, and empty owner folders. data-profiling-engineer then stubs the engine handler table (wave 0b).
- **Wave 1 (parallel):** every row of §3 against the stubs. **Wave 2:** integration (frontend, dataviz), copy pass
  (insight-writer), then QA and Security gates, then netlify-engineer deploys.
- **SheetJS risk.** `npm audit` reports **high** advisories for `xlsx` 0.18.5 (prototype pollution, fixed in 0.19.3;
  ReDoS, fixed in 0.20.2), so docs/09 B11 fails while it is installed. It is accepted for development only, isolated in
  `src/engine/ingest/xlsx.ts`, and parses only the user's own file in the worker. **Release blocker:** replace it with
  the official 0.20.x tarball vendored as `vendor/xlsx-0.20.x.tgz` (`"xlsx": "file:vendor/..."`, checksum recorded,
  `vendor/**` added to the Approve deny list), or another owner decision.
- `@duckdb/node-api` and `@duckdb/duckdb-wasm` must report the same DuckDB core version, or CI goldens may disagree with
  the browser. **Resolved in wave 4:** the two report different cores, so goldens run the real DuckDB-WASM 1.32.0 build in Node
  (`tests/helpers/node-db.ts`); `@duckdb/node-api` is not used for goldens.

## 8. Accepted deviations (architect review of waves 3-7, 2026-12-11)
Recorded so later waves treat them as the contract. Each has an owner follow-up in the review findings.
1. **`ColumnProfile.hints`** (`profile.ts`, data-profiling-engineer): accepted. Counts, flags and strptime patterns only,
   optional, local only; it must never be copied into an `InsightPayload` (the strict payload schema enforces it).
2. **`BLANK_LABEL` / `OTHER_LABEL`** (`dashboard.ts`, dataviz-designer): accepted as display constants, **not** as
   in-band row values. Follow-up: aggregate rows mark NULL and "everything else" out of band, so a real category
   named `Other` or `(blank)` stays filterable and is not merged with NULL.
3. **Console request/response schemas** (`proposal.ts`, agent-console-engineer): accepted. Requests are strict and carry
   no file, row or URL field; responses are allow lists. Follow-up: bound the unbounded response strings and arrays.
4. **`netlify/functions/_lib/insights-rules.ts`**: accepted as a temporary copy guarded by
   `tests/unit/insights/parity.test.ts`. Follow-up: move the pure rules into `src/contracts/insight-rules.ts` (ADR 0001
   clarification; Security signs off as for `insight.ts`) and import them from both sides.
5. **`scripts/build-agents.ts` `knowledgeText`**: accepted (ADR 0004 clarification, 96 KB cap per agent).
6. **`account.html` entry** (path B): accepted; rows added in §3. Public routes import only supabase-js-free helpers from
   `src/app/api/auth.ts`.
7. **Precache only the DuckDB `eh` bundle** (`src/sw/routes.ts`): accepted. Every supported browser (iOS Safari and
   Chrome on Android, current versions) has WebAssembly exception handling, so `selectBundle` picks `eh`; `mvp` is
   still deployed and fetched online if ever selected, but is not available offline. Precaching both would be ~73 MB.

