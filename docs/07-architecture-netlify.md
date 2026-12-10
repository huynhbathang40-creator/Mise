# 07: Architecture: static Netlify site + Netlify Functions

> Owner decisions: same site serves `/agents` (D1), Deploy Previews off (D2), **Netlify Free plan** (D10). See [decisions.md](decisions.md).

## Overview

```
┌──────────────────────────── Browser / installed PWA ────────────────────────────┐
│  React UI (Vite build)                                                          │
│   ├─ Upload / samples ─► Data Worker: SheetJS → DuckDB-WASM (profile, clean,    │
│   │                       recipe replay, star schema, aggregates)               │
│   ├─ Dashboard: ECharts (aggregates only)                                       │
│   ├─ Starter Kit: fflate zip (local)                                            │
│   ├─ IndexedDB: recipes, dashboards, settings · OPFS: optional working data     │
│   └─ Service worker (Workbox): app shell + Wasm precached, offline              │
└───────────────┬───────────────────────────────┬─────────────────────────────────┘
                │ aggregates only (JSON ≤ 20 KB) │ admin only (logged in)
                ▼                               ▼
   Netlify Functions (public)          Netlify Functions (Agent Console, see 08)
   /api/insights  → Claude Haiku       /api/agents, /api/chat (streaming)
   /api/worldbank → World Bank API     /api/jobs (background) · /api/proposals · /api/approve
                │                               │            │
                ▼                               ▼            ▼
          Netlify Blobs: ratelimit, budget, jobs, proposals, wb-cache   GitHub REST API → push → Netlify build
```

There is no database and no user accounts for end users. Everything user-specific lives in the browser.

## Netlify platform facts (docs, Dec 2026)

| Item | Value |
|---|---|
| Function signature | `export default async (req: Request, context: Context) => Response`, plus `export const config: Config = { path, method, rateLimit, background, memory, ... }` |
| Synchronous execution limit | **60 s** (default and not configurable) |
| Streaming responses | Return a `ReadableStream` body. **60 s** execution limit, **20 MB** response. |
| Background functions | `config.background = true` (or a `-background` filename suffix). The client gets **202** immediately and the function runs for up to **15 minutes**. On error it is retried after 1 min, then 2 min. No response body, so write results somewhere else (Blobs). |
| Scheduled functions | `config.schedule` (cron). 30 s limit. |
| Payload | Buffered request/response **6 MB** (binary about 4.5 MB after base64). Streamed response 20 MB. |
| Memory | 1024 MB default, configurable 1024–4096 MB (`memory` or `vcpu` 0.5–2) |
| `context.waitUntil()` | Finish async work after responding, within the execution limit |
| Rate limiting (code) | `config.rateLimit = { windowLimit, windowSize (s), aggregateBy: 'ip' \| 'domain' \| both, action: 'rate_limit' \| 'rewrite', to }` |
| `context.user` | The Netlify user when the project is private or uses **team login protection** (functions deployed on or after 2026-10-05). It cannot be spoofed by request headers. |
| Env vars | `Netlify.env.get('NAME')` / `process.env`. Set in the UI, CLI or API. Mark secrets as **secret values** and scope them to **Functions** only, never to builds that inline them into client bundles. |
| Build hooks | Unique URL. `POST` triggers a build and deploy (`?trigger_branch=`, `trigger_title=`, `clear_cache=`). |
| Blobs | `getStore(name)` (site-wide, default region `us-east-2`) or `getDeployStore`. Eventual consistency by default (edge propagation ≤ 60 s). Opt in with `consistency: "strong"`. Object ≤ 5 GB, key ≤ 600 bytes, metadata ≤ 2 KB. Last write wins. Conditional writes with `onlyIfMatch` / `onlyIfNew` (ETag). Encrypted at rest. |

## Repo layout (proposed)

```
/                      Vite app
├─ src/
│  ├─ app/             UI (routes: /, /clean, /dashboard, /kit, /learn, /agents)
│  ├─ engine/          worker: duckdb, sheetjs, profiler, score, recipe (ops → SQL / M), starschema, dax, tableau
│  ├─ insights/        candidate queries, validator, templates (en, vi)
│  ├─ charts/          rules + ECharts option builders
│  └─ i18n/            en.json, vi.json
├─ netlify/functions/
│  ├─ insights.mts     public, rate-limited, Haiku
│  ├─ worldbank.mts    public, cached proxy
│  └─ agents/          owner only, Supabase super_admin (08): agents.mts, chat.mts, job-background.mts, proposals.mts, approve.mts
├─ .claude/agents/*.md agent definitions (read at build into agents.json)
├─ tests/              vitest, golden/, e2e/ (playwright)
├─ docs/               this research
└─ netlify.toml
```

## netlify.toml essentials

```toml
[build]
  command = "npm run build"        # also runs scripts/build-agents.ts → dist/agents.json (08)
  publish = "dist"

[functions]
  node_bundler = "esbuild"

[[headers]]
  for = "/*"
  [headers.values]
    Content-Security-Policy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    Referrer-Policy = "strict-origin-when-cross-origin"
    X-Content-Type-Options = "nosniff"
    Permissions-Policy = "camera=(), microphone=(), geolocation=()"

[[headers]]
  for = "/assets/*"
  [headers.values]
    Cache-Control = "public, max-age=31536000, immutable"

[[redirects]]
  from = "/*"
  to = "/index.html"
  status = 200
```
- `connect-src 'self'`: the browser only talks to our own Functions. Claude, GitHub and the World
  Bank API are reached server-side. This **enforces Privacy Mode at the browser level**: even a bug
  cannot post data to a third party.
- `'wasm-unsafe-eval'` is needed to compile DuckDB-WASM. Self-host the DuckDB bundles (no jsDelivr),
  so `script-src` stays `'self'`.
- Do **not** set COOP/COEP (cross-origin isolation) unless we adopt the experimental threaded
  DuckDB bundle. It is not needed for the single-threaded build.

## Cost and abuse controls for public Functions

1. `config.rateLimit` (per domain + IP) on `/api/insights` and `/api/agents/chat`: the Free plan allows
   **2 code-based rules per project**, so they go on the two paths that spend Anthropic money.
   `/api/worldbank` gets a per-IP counter in Blobs plus its 24 h cache; the other `/api/agents/*`
   routes are behind the Supabase `super_admin` check (verified 2026-12-10, see
   `knowledge/netlify-engineer/docs/functions-limits-config.md`).
2. Payload validation with zod and a size cap (about 20 KB) before any Claude call.
3. **Daily global budget** in Blobs (`budget/2026-12-10` → tokens used, strong consistency,
   `onlyIfMatch` ETag loop). When exceeded, return `{fallback: true}`, which means template insights.
4. A dedicated **Anthropic workspace + API key** for Mise with a **monthly spend limit** set in the
   Claude Console, and a separate workspace/key for the Agent Console (08).
5. Bot friction is optional (for example a Turnstile-style challenge) only if abuse appears.
   v1 relies on rate limits.

## Environments

| Context | Purpose | Secrets |
|---|---|---|
| Production (`main`) | Public app | `ANTHROPIC_API_KEY` (insights workspace) |
| Deploy previews | **Turned off (D2).** Approve commits straight to `main`. | none |
| Agent Console | Admin functions | `ANTHROPIC_AGENT_KEY`, `GITHUB_TOKEN`, `SUPABASE_URL`, `SUPABASE_JWKS_URL` (or anon key for `getUser`). **Production context only.** |

## Decisions

- Static Vite build + Functions under `/api/*`. No server-side data processing.
- Netlify Blobs for rate and budget counters, the World Bank cache, agent jobs and proposals.
- Strict CSP with `connect-src 'self'`, so all third-party calls go through Functions.
- Secrets live only in Netlify env vars, scoped to Functions and to the production context.

## Sources

- Netlify Functions overview: https://docs.netlify.com/build/functions/overview/
- Functions API reference (Context, config, rateLimit, streaming 60 s / 20 MB, waitUntil, user): https://docs.netlify.com/build/functions/api/
- Functions configuration (default limits table: sync 60 s, background 15 min, 6 MB payload, memory): https://docs.netlify.com/build/functions/configuration/
- Background Functions: https://docs.netlify.com/build/functions/background-functions/
- Scheduled Functions: https://docs.netlify.com/build/functions/scheduled-functions/
- Environment variables overview: https://docs.netlify.com/build/environment-variables/overview/
- Environment variables and functions: https://docs.netlify.com/build/functions/environment-variables/
- Netlify Blobs: https://docs.netlify.com/build/data-and-storage/netlify-blobs/
- Build hooks: https://docs.netlify.com/build/configure-builds/build-hooks/
- Custom headers: https://docs.netlify.com/manage/routing/headers/
- Rate limiting: https://ntl.fyi/rate-limiting-code
- DuckDB-WASM deploy / cross-origin isolation: https://duckdb.org/docs/2.0/clients/wasm/deploying_duckdb_wasm
