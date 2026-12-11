# Interview 01: software-architect (Ines)

## Question

> @agent-software-architect Read docs/ and docs/expert-roster.md. Draw the Mise architecture as a simple text diagram (browser with DuckDB-WASM worker, service worker, Netlify Functions, World Bank API, Claude API, GitHub, Supabase, Netlify redeploy), list the folders and files you would create, and name the three biggest risks with how you would reduce each one.

## Answer

Ines (the software-architect agent) read `docs/decisions.md`, the research index, the expert roster and their knowledge folder. The design below stays within the owner's fixed decisions. No repo files were changed, and the working tree is clean.

## 1. Architecture

```
 USER'S DEVICE (all file processing happens here)
 +------------------------------------------------------------------------------------+
 | Browser / installed PWA  (one origin; CSP connect-src 'self' on the public app)     |
 |                                                                                    |
 |  File picker / share target                                                        |
 |       | raw file bytes (transferred ArrayBuffer, stays on the device)              |
 |       v                                                                            |
 |  +---------------------------+   Comlink    +---------------------------------+    |
 |  | React app  (src/app, ui)  |<------------>| Data worker  (src/engine)       |    |
 |  | /, /clean, /dashboard,    |  profile,    | SheetJS -> CSV/Arrow            |    |
 |  | /kit, /learn              |  issues,     | DuckDB-WASM (single-threaded)   |    |
 |  | ECharts (aggregates only) |  aggregates, | profile, Health Score, clean,   |    |
 |  | "What we send" + AI-off   |  preview     | recipe replay, star schema,     |    |
 |  | Kit zip built locally     |  rows        | insight facts + their SQL       |    |
 |  +-------------+-------------+              | NO network APIs (checked in CI) |    |
 |       | IndexedDB: recipes, dashboards,     +---------------------------------+    |
 |       | settings (no server copy)                                                  |
 |  +----+----------------------------+                                               |
 |  | Service worker (vite-plugin-pwa)| precaches app shell + DuckDB .wasm + SheetJS; |
 |  | /api/* = network-only, never    | never stores user files or /api responses     |
 |  | cached                          |                                               |
 |  +---------------------------------+                                               |
 |                                                                                    |
 |  /agents  (owner only, separate HTML entry; its CSP also allows the Supabase URL)  |
 +-----+-----------------------+---------------------------+---------------+----------+
       | (A) schema + masked   | (B) whitelisted indicator | (C) email +   | (D) Bearer JWT +
       |  aggregate facts,     |  id only, no user data    |  password ->  |  chat messages /
       |  zod-strict, <=16 KB  |                           |  JWT          |  proposal ids
       v                       v                           v               v
 +------------------- Netlify (Free plan) ------------+  +-----------+  +------------------------------+
 | /api/insights  (sync, rateLimit rule 1)            |  | Supabase  |  | /api/agents/{list,chat,jobs, |
 |   validate -> budget check -> Claude               |  | Auth      |  |  proposals,approve}          |
 | /api/worldbank (sync, Blobs per-IP counter)        |  | (login    |  | verify JWT (JWKS),           |
 |   whitelist -> Blobs cache 24 h -> World Bank      |  |  only)    |  | role == super_admin;         |
 +--+----------------------------+-------------------+  +-----------+  | Origin check; chat streams;  |
    | (A') same facts + cached   | (B') GET indicator                  | jobs = background Function   |
    |  prompt; returns           |  (public data)                      +---+---------------+----------+
    |  placeholder templates,    v                                         |               |
    |  NO digits         +----------------------+                          |               |
    v                    | World Bank API       |   (E) agent prompt +     |  (F) approved proposal
 +-----------------+     | (no key)             |   conversation + repo    |   only: Git Data API
 | Claude API      |     +----------------------+   files via allow-list   |   blobs->tree->commit->
 | insights wkspc: |                                (never user datasets)  |   PATCH heads/main
 | Haiku, Sonnet   |<-------------------------------------------------------+   force:false
 | fallback        |      separate console workspace + key, spend limit (D5)                  |
 | console wkspc:  |                                                                          v
 | per-agent model |                                                        +---------------------+
 +-----------------+                                                        | GitHub repo (main)  |
                                                                            | fine-grained PAT    |
 +--------------------------------------------------------------+           +----------+----------+
 | Netlify Blobs (only server state): ratelimit/, budget/,      |                      | push webhook
 | wb-cache/, jobs/, proposals/, chat checkpoints (no user rows)|                      v
 +--------------------------------------------------------------+   +------------------------------+
                                                                    | Netlify production build:    |
                                                                    | tests + secret scan +        |
                                                                    | boundary check -> deploy     |
                                                                    | (fails -> last good stays)   |
                                                                    +------------------------------+
```

- **Insight numbers:** Claude returns sentence templates with placeholders, and code in the browser puts the numbers in. The model never supplies a figure.
- **What never leaves the device:** raw files, rows, cells and sample values. None of them goes over arrows A to F.

## 2. Folders and files

```
/
├─ index.html                 public app entry
├─ agents.html                separate /agents entry (owner code out of the public bundle, own CSP)
├─ vite.config.ts             React + vite-plugin-pwa; manual chunks for DuckDB, SheetJS, ECharts
├─ netlify.toml               build, headers/CSP per entry, /api/* rules, SPA fallbacks
├─ public/                    manifest icons, self-hosted DuckDB-WASM bundles, World Bank attribution
├─ src/
│  ├─ contracts/              versioned TS types + zod: profile, issue, recipe, dashboard, insight payload, proposal
│  ├─ engine/                 WORKER ONLY, no React, no network
│  │  ├─ worker.ts  duckdb.ts
│  │  ├─ ingest/              SheetJS XLSX→CSV, CSV sniffing, size checks
│  │  ├─ profile/             SUMMARIZE + checks → issues; score.ts (Health Score)
│  │  ├─ recipe/              op runner, replay schema check, undo
│  │  └─ facts/               insight candidate queries + their SQL ("Show your work")
│  ├─ gen/                    PURE emitters, golden-tested: sql/, m/, dax/, tableau/, starschema/, kit/
│  ├─ insights/               payload builder (PII mask, small-cell drop), digit validator, EN/VI templates
│  ├─ charts/                 rule-based chart picker + ECharts option builders
│  ├─ app/                    routes, store, worker client
│  │  ├─ api/                 the ONLY fetch() code (insights.ts, worldbank.ts)
│  │  └─ agents/              /agents UI (Supabase login, chat, jobs, diff, Approve)
│  ├─ ui/                     Liquid Glass components + tokens
│  └─ locales/                en.json, vi.json
├─ netlify/functions/         insights.mts, worldbank.mts, agents-*.mts, _lib/ (auth, paths, github, blobs, budget)
├─ scripts/                   build-agents.ts, check-boundaries.mjs, scan-secrets.mjs
├─ tests/                     unit/, golden/, fixtures/ (incl. EN/VI PII), e2e/ (iPhone + Pixel + axe)
└─ docs/adr/
```

## 3. Three biggest risks

**1. The phone runs out of memory, especially in iPhone Safari.** XLSX parsing plus DuckDB tables can push the tab over its memory limit. Safari then kills the tab without warning and the user loses their work.
- Check the 50 MB / 10 MB size limits before the file is read.
- Convert XLSX to CSV in one pass, then drop the workbook from memory.
- Keep only the current and previous step tables. Older steps are rebuilt from the recipe when the user undoes.
- Save the recipe to IndexedDB after every step, so a crash only costs a replay.
- Detect when the worker dies and show a plain message.
- Gate each release on end-to-end tests at the size limits.

**2. User data leaks into the AI payload.** A later refactor or a new insight could start sending labels or rows to the AI.
- Enforce the rule in code: a CI check blocks network calls from `engine/` and `gen/`, and `app/api/` is the only place allowed to call `fetch`.
- One strict zod schema, shared by the browser and the Function, rejects extra fields and anything over the size cap.
- A golden test runs a PII fixture through the payload builder.
- "What we send" shows the exact bytes that are posted.
- The `connect-src 'self'` CSP is a backstop.

**3. Approve commits straight to `main` with no preview.** A bad or prompt-injected proposal could break production or weaken its own safeguards.
- The deny list is fixed in code. It covers Functions, `netlify.toml`, `package*.json`, `scripts/`, `.claude/`, `knowledge/` and `.env*`.
- Paths are cleaned up before they are checked: `..`, absolute paths and backslashes are rejected, and matching ignores case. The check runs both when a proposal is stored and at Approve.
- Commits are fast-forward only, against the base commit the proposal was made on.
- A build that fails tests, the boundary check or the secret scan is never published.
- Practise a rollback once before launch.

## Inconsistencies Ines found in the docs
- **Login is blocked by the CSP.** `connect-src 'self'` blocks the Supabase login that `/agents` needs. Ines's fix is to make `/agents` a separate HTML entry with its own CSP.
- **Agent prompts would be public.** docs/07 puts them in `dist/agents.json`, which anyone can download, and docs/08 says not to do that. They should be bundled into the Functions instead.
- **Two names for the Anthropic key.** It is `ANTHROPIC_API_KEY` in one place and `ANTHROPIC_INSIGHTS_KEY` in another.
- **API route names disagree.** docs/07 uses `/api/chat`, while `decisions.md` has `/api/agents/*`. `decisions.md` wins.
- **Out-of-date knowledge note.** `module-boundaries.md` has no rules for `src/gen`, `src/ui` or `src/contracts`.
- **Harness check fails on a fresh clone.** The boundary-check example fails until you create the `knowledge/node_modules` symlink by hand. With the symlink, both of Ines's examples passed.

## Suggested next steps (all can run in parallel)
- **software-architect:** write ADRs 0001–0005 (boundaries and contracts, worker API, `/agents` entry and CSP, where agent prompts live, Approve guardrails).
- **security-privacy-expert:** review the `/agents` CSP split and what goes on the deny list.
- **netlify-engineer:** settle the secret and route names and draft the `netlify.toml` header blocks.
- **frontend-engineer:** set up the folder structure once ADR 0001 is accepted.
- **meta-agent:** update `module-boundaries.md` and fix the harness symlink step.

Should I hand these next steps to the orchestrator to run?
