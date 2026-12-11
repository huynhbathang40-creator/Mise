# 07: Architecture: static Netlify site + Netlify Functions

> Owner decisions: same site serves `/agents` (D1), Deploy Previews off (D2), **Netlify Free plan** (D10),
> security answers (D15), PWA (D16), optional accounts (D17). See [decisions.md](decisions.md).
> Revised 2026-12-11 by netlify-engineer for task NE1, then updated the same day with the settled results of
> VS1 ([08](08-agent-console-security.md) §5.3-5.5, §5.8-5.11; [ADR 0003](adr/0003-agents-entry-and-csp.md),
> [ADR 0004](adr/0004-agent-prompts-in-functions-bundle.md)). Updated again 2026-12-11 for [11](11-supabase-auth.md) §3 and §6 (Google
> under the rewrite, `bad_oauth_state`, `/account/*` routes, the optional account-deletion rewrite).
> Updated a third time 2026-12-11 for VS2 ([08](08-agent-console-security.md) §3.1, §5.3, §5.4, §5.13, §5.15): T6, T7(b), T9 and
> T12(d) pass criteria, the path-B triggers, exact-endpoint proxying instead of `/auth/v1/*` (proposed, Medium), the `/rest/*` guard
> always on, the `job-background` call and run-token rules, and anonymous public Functions (D19).
> **Text only: there is no real `netlify.toml` yet.**

**How to read the evidence tags.** Every fact that matters is tagged:
- **[V]** verified in `knowledge/netlify-engineer/` (official docs, retrieved 2026-12-10, or an example that was run and passes).
- **[M]** from memory of the Netlify docs. Not in the knowledge folder. Re-check before relying on it.
- **[U]** unverified and **must be tested** (a test is named).
- **[VS1]** a name, value or rule settled by `security-privacy-expert` in VS1 and copied here from docs/08 or the ADRs. It is a
  settled decision, not a Netlify fact: Netlify behaviour inside it keeps its own [V]/[M]/[U] tag. Still open on VS1's side:
  `AGENTS_MONTHLY_USD_CAP` (proposed) and the owner questions in docs/08. The role-check method (option A) and the `job-background`
  run-token rules are **settled in VS2** and tagged [VS2] below.
- **[VS2]** a rule settled by `security-privacy-expert` in VS2 and copied from docs/08. Same meaning as [VS1]: a decision, not a
  Netlify fact; the Netlify behaviour inside it keeps its own tag.
- **[SA1]** a route name, SQL fact or Supabase behaviour proposed by `supabase-auth-engineer` in [docs/11](11-supabase-auth.md)
  (a proposal for review, not yet settled; its own labels are [run], [pkg], [unverified]). Netlify behaviour inside it keeps my [V]/[M]/[U] tag.

> Note: `docs.netlify.com` could not be reached from this session (DNS failure, tried again on 2026-12-11), so nothing here was
> re-checked against the live docs today. Everything tagged [M] needs one pass against the official pages by someone with access
> (the network allow-list of the session needs `docs.netlify.com`).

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
└───────┬─────────────────────┬──────────────────────────┬────────────────────────┘
        │ aggregates only     │ whitelisted sample id    │ optional login / admin
        │ (JSON ≤ 16 KB)      │                          │ (Supabase, same origin)
        ▼                     ▼                          ▼
 /api/insights           /api/worldbank          /auth/v1/*  ──rewrite──► Supabase Auth (D16 plan)
   → Claude Haiku          → World Bank API      /api/agents/{list,chat,jobs,proposals,approve}
                                                   → Claude (agent models), GitHub REST (08)
        │                     │                          │
        ▼                     ▼                          ▼
   Netlify Blobs: ratelimit, budget, wb-cache, jobs, proposals        GitHub → push → Netlify build
```

There is no database of our own. **Accounts are optional (D17)** and live in Supabase Auth only
(`auth.users` + `public.profiles`). No user files or rows go to any server. Everything user-specific
lives in the browser.

## Netlify platform facts (docs, retrieved 2026-12-10)

All rows are **[V]** from `knowledge/netlify-engineer/docs/` unless tagged.

| Item | Value |
|---|---|
| Function signature | `export default async (req: Request, context: Context) => Response`, plus `export const config: Config = { path, method, rateLimit, background, memory, ... }` |
| Synchronous execution limit | **60 s**, not configurable |
| Streaming responses | `ReadableStream` body. **60 s**, **20 MB** response. |
| Background functions | `config.background = true` (or `-background` suffix). Client gets **202**; runs up to **15 min**; retried after 1 min, then 2 min on error. Request/response payload **256 KB**. No response body, so results go to Blobs. |
| Scheduled functions | `config.schedule`. 30 s. |
| Payload | Buffered request/response **6 MB** (about 4.5 MB for binary). Streamed 20 MB. |
| Memory | 1024 MB default, 1024–4096 MB configurable |
| `context.waitUntil()` | Finish async work after responding, within the execution limit |
| Rate limiting (code) | `config.rateLimit = { windowLimit, windowSize (≤ 180 s), aggregateBy, action }`. **Free: 2 rules per project**, per domain + IP only. Enforcement can lag about 10 s. **Not settable in `netlify.toml`.** |
| `context.user` | Netlify login users only. **Not Supabase**, never use it for `/agents`. |
| Env vars | `Netlify.env.get('NAME')`. **On the Free plan every variable is available to every scope, including the build** (scopes are Pro/Enterprise). Variables in `netlify.toml` are committed and are not available to Functions. |
| Blobs | `getStore(name)`; eventual consistency by default (updates up to 60 s); `consistency: "strong"` opt-in; store name ≤ 64 B with **no `/` or `:`**; key ≤ 600 B; metadata ≤ 2 KB; `onlyIfMatch` / `onlyIfNew`; every write replaces metadata. |
| Custom headers | Apply **only to files Netlify serves**, **not to Function responses** (so each Function sets its own security headers; example 02). `Set-Cookie`, `Content-Encoding`, `Content-Length`, `Location` and others are ignored if set. Multi-value headers are joined with commas. |
| Function `path` | A Function with `config.path` is available only there, not at `/.netlify/functions/<name>`. Functions directory stays outside `publish`. |

**Where memory and the knowledge folder differ.** The `netlify-platform` skill says secrets use
"Functions scope". On the Free plan that scope does not exist **[V]**, so a secret is readable by
`npm run build`. That is why the empty-environment build below is mandatory (interview 04, R1 and G2).

## Routes

| Route | Method | Kind | Auth | Rate limit | Reads secrets | Blobs (store → key) |
|---|---|---|---|---|---|---|
| `/api/insights` | POST | sync, Haiku | none, anonymous (D19); **ignores an `Authorization` header** and never logs it [VS2] | **`config.rateLimit` rule 1 of 2** | insights Anthropic key | `budget` → `insights/<UTC date>` |
| `/api/worldbank` | GET | sync, cached | none, anonymous (D19); **ignores an `Authorization` header** and never logs it [VS2] | Blobs per-IP counter | none | `ratelimit` → `wb/<ip-hash>/<minute>`, `wb-cache` → `<sample-id>` (24 h) |
| `/api/agents/list` | GET | sync | Supabase JWT + `super_admin` | Blobs counter | `GITHUB_TOKEN` | none |
| `/api/agents/chat` | POST | **streaming** | same | **`config.rateLimit` rule 2 of 2** | agent Anthropic key, `GITHUB_TOKEN` | `budget` → `agents/<UTC date>` |
| `/api/agents/jobs` (POST create) and `/api/agents/jobs/:id` (GET poll) | POST / GET | **sync** (`agents-jobs`): login check, writes `jobs`, then starts `job-background` | same | Blobs counter | none (the key is read by `job-background`) | `jobs` (strong) |
| `job-background` (no public route; `/.netlify/functions/job-background`) | POST, from `agents-jobs` only | **background** (`config.background`, 15 min, 202) | run token in the body, rules in the notes [VS2] | none | agent Anthropic key, `GITHUB_TOKEN` | `jobs`, `budget` (reserve per turn) |
| `/api/agents/proposals` | GET/POST | sync | same | Blobs counter | `GITHUB_TOKEN` | `proposals` |
| `/api/agents/approve` | POST | sync | same + `Origin` check + proposal still `pending` + fresh login (§5.6) | Blobs counter | `GITHUB_TOKEN` | `proposals` (strong consistency) |
| `/auth/v1/<endpoint>` for the nine endpoints supabase-js uses (proposed, see the redirects section; the fallback is the single `/auth/v1/*` rule) | any | **rewrite (proxy) to Supabase**, not a Function | Supabase itself | none (Supabase's own limits, T7) | none | none |
| `/rest/*` (**always on**, every path A deploy) | any | **real 404** (`/api-not-found`), never proxied, never HTML 200 | none | none | none | none |
| `/rest/v1/rpc/delete_my_account` (**optional**, path A only, only if the owner accepts account deletion, docs/11 Q3) | POST | **exact-path rewrite (proxy) to Supabase PostgREST**, not a Function | the caller's Supabase access token; the SQL function deletes only `auth.uid()` and refuses the owner [SA1] | none (T12) | none | none |
| `/account/callback`, `/account/confirm`, `/account/reset` [SA1] | GET (navigation) | **client routes**, not Functions, not proxied. Path A: served by `index.html` through the SPA rule. Path B: `account.html` through `/account/*` | none (the pages call Supabase Auth) | none | none | none |

Notes:
- **Names:** the routes are `/api/agents/*` (decisions.md wins). The old `/api/chat`, `/api/jobs`, `/api/proposals`, `/api/approve` and `/api/agents` (list) names are gone.
- **Blobs store names cannot contain `/` [V].** `decisions.md` writes `budget/insights/<UTC date>`. In code that is **store `budget`, key `insights/<UTC date>`** (and `agents/<UTC date>`). The same applies to docs/08 §5.11's monthly console counter `spend/agents/<YYYY-MM>` (proposed): **store `spend`, key `agents/<YYYY-MM>`**. How the counters work (reserve, settle, ETag) is in "Cost and abuse controls" below **[VS1]**.
- **Only 2 rate-limit rules on Free [V]:** they go on the two Anthropic-spending public/console paths. Everything else uses Blobs counters plus the auth check and the workspace spend limit.
- Every Function sets its own `X-Content-Type-Options: nosniff`, `Cache-Control: no-store` (except `worldbank`) and `Referrer-Policy` headers **[V]**; the toml header rules do not reach them.
- **Jobs are two Functions (docs/08 §3 [VS1]).** A background Function answers only 202 and no body **[V]**, so it cannot serve the status poll. `agents-jobs` (sync) checks login and role, creates `jobs/<id>` with `onlyIfNew`, and starts `job-background`; the browser polls `GET /api/agents/jobs/:id` (a sync route, login checked on every poll). This replaces my NE1 question about a background Function with a `config.path`, which is no longer needed: `job-background` has no `path`, so it exists only at `/.netlify/functions/job-background` **[V: a custom path removes that URL; no path keeps it]**.
- **`job-background` is a public URL [V: every Function is an HTTP endpoint] and no user token reaches it, so it authenticates its caller with a per-job run token. Settled in VS2 (docs/08 §3.1) [VS2]:**
  1. **Generate:** `agents-jobs` makes 32 random bytes (`crypto.randomBytes(32)`, base64url), not `randomUUID()`.
  2. **Store only the hash:** `runTokenHash = sha256(runToken)` and `queuedUntil = now + 2 min` go in `jobs/<id>`. The poll response is built from an explicit allow list (a zod output schema) and never contains `runTokenHash`; a test asserts the key is absent.
  3. **Trust nothing else in the body:** `job-background` accepts a strict zod body `{jobId, runToken}` (≤ 1 KB, no other keys; the 256 KB background payload cap is **[V]** and far above this). Agent, task, model, `sub` and limits come only from the Blobs record `agents-jobs` wrote after the full login check.
  4. **Check, then claim atomically:** read the record with `consistency: "strong"` **[V]**, compare `sha256(runToken)` with `crypto.timingSafeEqual`, accept only (a) `queued` and `now < queuedUntil`, or (b) `running` with an expired lease (`leaseUntil < now`: the Netlify retry after a crash, retried after 1 then 2 min **[V]**). Then write `status: running, leaseUntil: now + 15 min` with `onlyIfMatch: <etag>` **[V: example 01 pattern]**. A lost race or any mismatch stops at once, spends no tokens and logs `job_auth_rejected` (a counter, never the token). A background Function always answers 202 **[V]**, so the caller learns nothing.
  5. **One token per invocation chain:** a continuation past 15 min writes a new `runTokenHash` with `onlyIfMatch` before it starts the next invocation; the old token stops working. Status `done`, `failed`, `cancelled` and `budget_exhausted` accept no token.
  6. **Call our own site only:** `agents-jobs` (and a continuing `job-background`) calls `` `${process.env.URL}/.netlify/functions/job-background` `` with **`redirect: "error"`**. It **never** builds that URL from the request's `Host`, `X-Forwarded-Host` or `req.url`: a spoofed host would make the Function POST a valid run token to an attacker's server. `URL` is the same variable the `Origin` check uses; it is set by Netlify **[M]**, so the first deploy logs (once, no secret) that it is the production origin **[U]**. The sync caller awaits only the 202 (`AbortSignal.timeout(5000)`); a non-202, a timeout or a redirect marks the job `failed` with reason `start_failed` instead of leaving it `queued`.
  7. **Never log** `runToken` or the body, and never store the owner's access token in the job (a bearer credential does not belong in Blobs).
  - Residual (accepted, Low, VS2): a demotion between creation and the run does not stop a queued job; it only produces proposals and Approve re-checks everything.
  - Tests (QA1): no token, wrong token, right token for another job id, replay after `running` with a live lease, replay after `done`, token after `queuedUntil` and extra body keys all change nothing in Blobs and reserve no budget; a retry after a crash (expired lease) continues; a poll never contains `runTokenHash`; `agents-jobs` with a forged `Host` / `X-Forwarded-Host` still calls `URL`; a 3xx from the target is refused by `redirect: "error"`. **[U]** to test in the first deploy: the 202 returns fast, and `fetch` to our own site's `/.netlify/functions/…` is allowed from a Function.

## Secrets and variables

All values are set in the Netlify UI or CLI. **Nothing secret ever goes in `netlify.toml` (it is in a public repo)** and **no secret ever gets a `VITE_` name** (Vite inlines those into the bundle).
Mark each secret "Contains secret values" **[V]**. Because the Free plan has no scopes, "kept out of the build" is done by the empty-environment build command (next section), not by a setting.

Names and rules below are **[VS1]** (docs/08 §5.10, 2026-12-11). Netlify-side facts keep their own tags.

| Name | Secret | Read by | Notes |
|---|---|---|---|
| `ANTHROPIC_INSIGHTS_KEY` | **yes** | `insights` only | API key #1 in the one workspace (D15). Rotate every 90 days, at once if it may have leaked |
| `ANTHROPIC_AGENT_KEY` | **yes** | `agents-chat`, `job-background` only | API key #2, same workspace. Two keys give separate revocation and per-key usage in the Anthropic Console |
| `GITHUB_TOKEN` | **yes** | `agents-*`, `job-background` | Fine-grained PAT, this repo only, Contents read/write, 90-day expiry (D3) |
| `GITHUB_TOKEN_EXPIRES_AT` | no | `agents-list` | Banner and reminder 2 weeks before expiry; update at each rotation |
| `GITHUB_REPO` | no | `agents-*` | `owner/repo` |
| `VITE_SUPABASE_URL` | no (public) | Functions (JWKS URL, `iss`, `/rest/v1` role lookup); the browser **only under path B** | `https://<ref>.supabase.co`. One variable for both readers so they cannot drift. **Reconciled with docs/08 §5.4:** with the rewrite the browser builds its client from `location.origin`, so browser code does not read it; Functions call `https://<ref>.supabase.co` directly (they are not under the CSP). `src/app/api/auth.ts` picks the base URL (origin under path A, this variable under path B); it is a build-time choice made after the rewrite tests |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | no (public by design) | Browser (login); Functions (`apikey` header on the role lookup) | The only Supabase key anywhere (D17); RLS protects every table |
| `AGENTS_OWNER_USER_ID` | no | login check, every `/api/agents/*` call | The owner's Supabase user id, `sub` must match. **Recommended, not optional** (open sign-up). The owner reads it from the Supabase dashboard after the first Google sign-in |
| `INSIGHTS_DAILY_TOKEN_BUDGET` | no | `insights` | `100000` (D15); default in code, env overrides |
| `AGENTS_DAILY_TOKEN_BUDGET` | no | `agents-chat`, `job-background` | `300000` (D15) |
| `AGENTS_MONTHLY_USD_CAP` (**proposed**) | no | `agents-chat`, `job-background` | The console's share of the $10 workspace limit, e.g. `8` (owner question, docs/08 §5.11). Do not create it until the owner answers |
| `URL` | no | every POST Function | Set by Netlify **[M]**. The `Origin` check compares against it |

Only the two `VITE_` rows are allowed into the build environment (next section); every other row is read at run time by Functions.

**Never set** (not in Netlify, not in the repo, not in `netlify.toml`) **[VS1]**:
- `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_PROFILE` and any Anthropic federation variable. The SDK reads them silently, so a Function that forgot its key would bill the wrong path and skip its budget counter. Every client is built as `new Anthropic({ apiKey: requireEnv("ANTHROPIC_INSIGHTS_KEY") })` (or the agent key); a CI grep fails on `new Anthropic()` without `apiKey` (`scripts/scan-secrets.mjs`).
- `SUPABASE_SERVICE_ROLE_KEY`, any `sb_secret_…` key, `SUPABASE_JWT_SECRET` (tokens are checked with the public JWKS).
- `SUPABASE_JWKS_URL`: derived from `VITE_SUPABASE_URL`.
- **The Google OAuth client secret** (`GOCSPX-…`): it lives only in the Supabase dashboard (Auth → Providers → Google). Never in Netlify, never in the repo.
- Any secret in `netlify.toml`.

**Where docs/08 and the Free plan differ.** docs/08 says the secret rows are "kept out of the build". On Free there is no scope setting that does that **[V]**; it is done only by the empty-environment build below. If the build command ever loses `env -i`, those secrets are visible to `npm test`.

**Role-read method and `SUPABASE_JWKS_URL`:** settled (VS2) as derived (above). The role check is option A (own `profiles` row under RLS, via `GET <url>/rest/v1/profiles` from the Function with the caller's token and the publishable key) **[VS2]**: no custom access token hook in v1, no secret key; it needs no extra variable, only the two Supabase values already listed.

## Build: the empty environment (interview 04, R1)

**Risk.** On Free every env var is visible to the build **[V]**, and the build runs `npm test`. A test or script approved from `/agents` could send `GITHUB_TOKEN` to an outside site. `netlify.toml` is on the Agent Console deny list (D3, Vera R4), so an agent cannot weaken this.

**Design (draft, not yet tested):**

```toml
[build]
  publish = "dist"
  # env -i removes everything, then passes only what the build needs.
  # The two VITE_ names are public by design and are the only variables passed [VS1].
  command = """
    env -i PATH="$PATH" HOME="$HOME" CI=true NODE_ENV=production \
      VITE_SUPABASE_URL="$VITE_SUPABASE_URL" \
      VITE_SUPABASE_PUBLISHABLE_KEY="$VITE_SUPABASE_PUBLISHABLE_KEY" \
      sh -c 'node scripts/assert-clean-env.mjs && npm run build:ci'
  """

[build.environment]
  # Stops dependency install scripts from running with the full environment. [M] NPM_FLAGS is
  # read by Netlify's install step; [U] confirm esbuild/vite/DuckDB still install without scripts.
  NPM_FLAGS = "--ignore-scripts"

[functions]
  directory = "netlify/functions"   # outside publish [V]
  node_bundler = "esbuild"
```

`build:ci` = lint, typecheck, tests, boundary check, `vite build`, **secret scan of `dist/`**, all inside the empty environment. `scripts/assert-clean-env.mjs` fails the build if any variable other than the allowed list (`PATH`, `HOME`, `CI`, `NODE_ENV`, the two public Supabase values, and the few the shell adds such as `PWD`, `SHLVL`, `_`) is present, or if a name matches `ANTHROPIC|GITHUB|SECRET|TOKEN|KEY|GOCSPX|SUPABASE_(SERVICE|JWT)` (except `VITE_SUPABASE_PUBLISHABLE_KEY`).

Gaps to be aware of (all **[U]**, test in the first build):
1. **The install step runs before the build command**, with the full environment. A dependency's `postinstall` could read secrets. Mitigations: `--ignore-scripts` above, a committed lockfile with `npm ci`, and `package*.json` on the deny list (already so in the console).
2. Netlify's own steps after the command (Functions bundling with esbuild) run outside `env -i`. They do not execute repo scripts, but check that no build plugin or `esbuild` config file is in the repo.
3. `env -i` drops `NODE_VERSION`-style helpers; if Node is found through a version manager the `PATH` pass-through covers it. If `HOME` is read-only, `npm` cache writes may fail; set `npm_config_cache` under `$TMPDIR`.
4. Test the control: temporarily add a fake `ANTHROPIC_TEST_FAKE=x` to the site env and confirm the build **fails at `assert-clean-env`**; add a planted `sk-ant-fake` string to a fixture and confirm the **dist scan** fails.

**Scan patterns for `dist/` [VS1, docs/08 §5.10; ADR 0004]:** `sk-ant-`, `github_pat_`, `ghp_`, `sb_secret_`, `service_role`, **`GOCSPX-`** (new: the Google OAuth client secret prefix), a file named `agents.json`, any `prompt_sha` value, the sentinel line `## Before you answer`, and any `.claude/agents` text. `scripts/scan-secrets.mjs` also holds the source-side rule: fail on `new Anthropic()` without `apiKey`. The scan walks every file under `dist/`, including `.map` files and the service worker. Test it with planted strings for each pattern (extends gap 4).

## Agent prompts live in the Functions bundle, never in `dist/` (D15)

The old plan wrote `dist/agents.json`, which anyone can download. Replace it:
- `scripts/build-agents.ts` writes **`netlify/functions/_generated/agents.json`** (git-ignored, outside `publish`).
- Functions import it (`import agents from './_generated/agents.json'`) so esbuild bundles it into the Function **[M]**; confirm with `netlify deploy --build` locally that it works without `included_files` **[U]**.
- The `dist/` scan fails on any file named `agents.json`, any `prompt_sha` value, the sentinel `## Before you answer` and any `.claude/agents` text (ADR 0004 **[VS1]**). `GET /api/agents/list` returns names, descriptions, models and personalities only, never the full prompt.
- Honest limit: **the repo is public (D15), so `.claude/agents/*.md` is readable on GitHub anyway.** Bundling stops the site from *serving* the prompts and keeps the public client bundle free of owner-only code; it does not make the prompts secret. Do not put anything sensitive in an agent prompt.

## `netlify.toml`: headers (draft text)

Rule: **exactly one `Content-Security-Policy` per route.** Two enforced policies intersect, and when several Netlify header rules match one path their values for the same header name are **comma-joined [V: "multi-value headers are joined with commas"]**, which browsers read as two policies. So:
- **Path A (the rewrite is adopted, ADR 0003):** the CSP lives in **one** `for = "/*"` rule only. No other rule may set `Content-Security-Policy`. `/agents` and every account screen use this same policy.
- **Path B (the rewrite failed a test):** `/*` can no longer carry the CSP; see "Fallback" in the rewrite section, where each path is in exactly one list.
- No `<meta http-equiv="Content-Security-Policy">` in any HTML file (it would be a second policy). The CI check greps for it.
- Other rules (`/assets/*`, `/sw.js`, `/auth/v1/*`, `/account/*`, the one rpc path, …) set only `Cache-Control` or `Content-Type`, so they never collide with the `/*` rule.
- `/*` also covers `/assets/*`, which matters: the **DuckDB worker takes its CSP from its own script response** **[M]**, so `connect-src 'self'` must be on the worker file too (interview 04, R7). `/assets/*` keeps the strict policy in **both** paths **[VS1]**.
- Headers do not apply to Function responses [V], so `/api/*` JSON carries only what each Function sets. **The same note says they are not applied to proxied responses either [V]**: the `/auth/v1/*` replies (Supabase JSON) will probably carry neither our CSP nor our `Cache-Control`. That is why the no-store rule below is a belt, and T6 and T9 are the proof [VS2]. The same gap means proxied replies carry **no CSP and no `nosniff` from us**: a proxied `text/html` reply would run in our origin without our CSP, so T9 fails on any HTML reply from `/auth/v1/*`.
- `frame-ancestors 'none'` is **required** on `/agents` (clickjacking on Approve) **[VS1]**; with path A it comes from `/*`, with path B it is in both CSP variants.

```toml
# ---- Public CSP: one rule, whole site, assets included ------------------------------
[[headers]]
  for = "/*"
  [headers.values]
    Content-Security-Policy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; manifest-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests"
    Strict-Transport-Security = "max-age=31536000; includeSubDomains"
    X-Content-Type-Options = "nosniff"
    Referrer-Policy = "strict-origin-when-cross-origin"
    Permissions-Policy = "camera=(), microphone=(), geolocation=(), payment=()"
    # No COOP/COEP: not needed for single-threaded DuckDB, and COOP same-origin can break OAuth popups.

# ---- Supabase Auth proxy: never cache. Cache-Control only, so no CSP collision. KEEP, but it is NOT a control ---
# [V] says header rules are not applied to proxied responses, so this is probably inert. No test may pass
# because of it and no doc may cite it as the protection [VS2]. The proof is T6 (outcome: no shared-cache
# hit, Age absent or 0, two tokens never share a /user body). A shared-cache hit on token/user/verify =
# path B; there is no fix in our rules, and a Function to rewrite headers would be a new server path (D0).
[[headers]]
  for = "/auth/v1/*"
  [headers.values]
    Cache-Control = "no-store"

# ---- OPTIONAL, only together with the rpc rewrite below (docs/11 §6). Same reasoning: Cache-Control only ----
[[headers]]
  for = "/rest/v1/rpc/delete_my_account"
  [headers.values]
    Cache-Control = "no-store"

# ---- Account screens (path A: client routes inside index.html). The confirm and reset links carry a
#      one-time token_hash in the query [SA1]; never cache these HTML responses. Cache-Control only. ----
[[headers]]
  for = "/account/*"
  [headers.values]
    Cache-Control = "no-store"

# ---- Hashed build output: cache for a year -------------------------------------------
[[headers]]
  for = "/assets/*"
  [headers.values]
    Cache-Control = "public, max-age=31536000, immutable"

# ---- Service worker files: never cached, or users never get updates ------------------
[[headers]]
  for = "/sw.js"
  [headers.values]
    Cache-Control = "no-cache"

[[headers]]
  for = "/registerSW.js"
  [headers.values]
    Cache-Control = "no-cache"

# ---- Manifest ------------------------------------------------------------------------
[[headers]]
  for = "/manifest.webmanifest"
  [headers.values]
    Content-Type = "application/manifest+json"
    Cache-Control = "no-cache"
```

Why each CSP directive, and how sure we are:

| Directive | Why | Status |
|---|---|---|
| `connect-src 'self'` | Browser can reach only our own site: the Privacy Mode backstop. Applies to `/assets/*` through `/*`. | **[V]** (example 03 checker requires it) |
| `script-src 'self' 'wasm-unsafe-eval'` | DuckDB-WASM compiles WebAssembly; no `'unsafe-eval'`, no CDN (self-host the bundles) | string is **[V]** (example 03); **that DuckDB-WASM actually starts under exactly this CSP is [U]**. Test in Playwright (Chromium + WebKit) with the real bundle. |
| `worker-src 'self' blob:` | DuckDB's usual bootstrap makes a `blob:` worker that `importScripts` the real worker. If our self-hosted setup creates the worker straight from `/assets/…js`, drop `blob:` and use `'self'` only | **[U]**: test with and without `blob:`; keep the tightest that passes |
| `manifest-src 'self'` | Explicit, although `default-src` would cover it | **[M]** |
| `img-src 'self' data:` | Icons, `data:` chart exports. `blob:` was in the older draft and is removed; add it back only if a test shows an image from a blob URL | **[U]** |
| `style-src 'self' 'unsafe-inline'` | React inline style attributes and ECharts. Scripts stay strict | **[M]**; try nonces later |
| `font-src 'self'` | Self-hosted fonts only; no font CDN | **[VS1]** (the `/*` rule already carries it) |
| `form-action 'self'` | Blocks a form that posts elsewhere. **"Continue with Google" must be a button that runs JS, not a `<form>` submit**: Chromium applies `form-action` to the redirects after a submit, so a form would be blocked at the Google redirect (docs/08 §5.5). The email form uses `preventDefault()` and supabase-js `fetch` | **[VS1]**; Chromium redirect behaviour **[U]**, caught by T4 |
| `upgrade-insecure-requests` | Any `http:` subresource is fetched as `https:` | **[VS1]** |
| `frame-ancestors 'none'` | No framing at all (clickjacking on Approve) | **[V]** (checker requires it) |
| `base-uri 'self'`, `object-src 'none'` | Standard hardening | **[V]** |
| `Strict-Transport-Security: max-age=31536000; includeSubDomains` | HTTPS only for a year. No `preload` | string **[VS1]**; whether Netlify already adds its own HSTS on the default domain, and what happens to a duplicate, is **[U]**: `check-headers.sh` counts it |
| `Cache-Control: no-store` on `/auth/v1/*` | Tokens and codes are never cached by the CDN, the browser or the service worker | **[VS1]**; effect on a proxied response **[U]** (T6) |

**What the `/*` rule does not give us:** a different CSP for `/agents`. That is intentional under path A: `connect-src 'self'` everywhere, Supabase reached through the same-site rewrite (next section). **R7, restated [VS1]:** `connect-src 'self'` on every page and on `/assets/*`; **the only same-origin paths that leave Netlify are `/api/*` (our Functions) and `/auth/v1/*` (Supabase Auth)**, plus **one optional exact path, `/rest/v1/rpc/delete_my_account`** (account deletion, docs/11 §6, only if T12 passes and the owner accepts it). The browser never calls any other `/rest/v1/*` path, `/storage/v1` or `/realtime/v1`: there is **never** a `/rest/v1/*` rewrite, because it would expose every table the publishable key can reach. Functions call Supabase directly, and they are not under the CSP. The fallback if the rewrite fails is described below.

**Open question [U]:** do header rules match the **request path** (`/clean`) or the rewritten `/index.html` when a `200` rewrite serves the page? With a single `/*` rule it does not matter. It matters for the fallback (separate CSP per route). Test it in the prototype.

## `netlify.toml`: redirects and the SPA catch-all (draft text)

Netlify processes redirect rules **top to bottom, first match wins [M]**. The catch-all must be last, and must never turn an `/api/*` or `/auth/v1/*` miss into an HTML 200 (which would make a broken Function look like success and would feed `index.html` to a JSON client).

Order **[VS1, docs/08 §5.9]**, extended for docs/11 and VS2: the auth proxy rules (200, force) first, then a 404 guard for every other `/auth/v1/*` path; then, **only if the owner accepts account deletion**, the exact path `/rest/v1/rpc/delete_my_account` (200, force); then the **`/rest/*` 404 guard, always on, whether or not the delete rule exists** [VS2: the guard is what keeps `/rest/v1/*` from ever answering with the SPA's HTML 200 or reaching Supabase]; then `/agents` (the separate HTML entry, ADR 0003); then the SPA fallback last. **There is no `/api/*` redirect** (a forced one shadowed the Functions in production, 2026-12-11): unknown `/api/*` paths are answered by the `api-fallback` Function, see rule 2. The three account routes (`/account/callback`, `/account/confirm`, `/account/reset` [SA1]) need **no rule of their own under path A**: they are SPA routes and fall to the last rule. Under path B `/account/*` joins the list as its own HTML entry (`account.html`).

```toml
# 1. Same-site Supabase Auth proxy (D15/D16 plan). Placeholder: real project ref goes here by the owner.
#    Before /agents/* and before the SPA fallback, so no HTML rule can ever answer an auth call.
#    RECOMMENDED (Medium if not done, VS2; not a release blocker if T9 passes): one EXACT rule per endpoint
#    supabase-js 2.120.0 uses, instead of /auth/v1/*. Less proxied surface, fewer chances of a proxied HTML
#    page, and the admin, SSO, MFA and settings endpoints are not reachable through our origin. 9 rules, same shape:
#      signup  token  logout  user  recover  verify  resend  authorize  health        (health = smoke test only)
#    (`otp` only if a code is ever SENT by API: v1 does not.) Query strings (?grant_type=pkce, ?provider=...,
#    ?redirect_to=...) must reach Supabase unchanged: a rule with no query in `from` matches any query [M]; T1, T2, T4 prove it [U].
[[redirects]]
  from = "/auth/v1/token"
  to = "https://<PROJECT-REF>.supabase.co/auth/v1/token"
  status = 200
  force = true
# ...the same block, with its own `from` and the identical path in `to`, for each of:
#    /auth/v1/signup /auth/v1/logout /auth/v1/user /auth/v1/recover /auth/v1/verify /auth/v1/resend
#    /auth/v1/authorize /auth/v1/health
#    Whether a trailing slash (/auth/v1/token/) also matches is [M]; record it in T9. Netlify does not filter
#    by method [M], so each rule proxies every method; Supabase answers 405 where needed.

# 1a. Guard (needed only with the exact rules above): every OTHER /auth/v1/* path is a real 404, never proxied and
#     never the SPA's HTML 200. After the nine exact rules (first match wins [M]).
[[redirects]]
  from = "/auth/v1/*"
  to = "/api-not-found"
  status = 404
  force = true

#    FALLBACK if the exact rules cannot be made to work (a supabase-js endpoint is missing, or T1/T2/T4 fail only
#    because of the narrowing): replace rules 1 and 1a by the single wide rule below, and re-run T1-T10.
#    [[redirects]]
#      from = "/auth/v1/*"
#      to = "https://<PROJECT-REF>.supabase.co/auth/v1/:splat"
#      status = 200
#      force = true

# 1b. OPTIONAL (path A only; omit it, and its header rule and the delete part of T12, if the owner declines account
#     deletion or T12 fails). EXACT path: no splat, so no other /rest/v1/* path can ever reach Supabase.
#     Right after rule 1/1a and before every HTML rule, for the same reason. Netlify does not filter by HTTP
#     method [M], so a GET reaches Supabase too; T12(d) is a pass/fail row: a GET or HEAD deletes nothing
#     (PostgREST runs GET in a read-only transaction and the function is `volatile`, docs/08 §5.15).
[[redirects]]
  from = "/rest/v1/rpc/delete_my_account"
  to = "https://<PROJECT-REF>.supabase.co/rest/v1/rpc/delete_my_account"
  status = 200
  force = true

# 1c. ALWAYS ON (VS2), even when rule 1b is absent: every /rest/* path is a real 404, never the SPA's HTML 200
#     and never proxied. With 1b present it sits after it (first match wins [M]), so the exact rule still matches first.
[[redirects]]
  from = "/rest/*"
  to = "/api-not-found"
  status = 404
  force = true

# 2. NO /api/* rule (fixed 2026-12-11). A forced /api/* 404 matched BEFORE the Functions' config.path routes in production
#    (every /api/* call 404'd, has_function_invocation=false). Netlify's docs do not say how redirects rank against Function paths,
#    so the two must never overlap. Unknown /api/* paths go to netlify/functions/api-fallback.mts (path "/api/*", JSON 404 with its
#    own nosniff/no-store), whose `excludedPath` lists every real Function path (documented option). tests/build/function-paths.test.ts
#    reads every Function config and fails if any redirect covers a Function path or the exclusion list drifts.

# 3. Agent Console entry (ADR 0003): its own HTML entry, not the public index.html. Both lines: whether
#    "/agents/*" also matches the bare "/agents" is [U]; the bare line makes it certain.
[[redirects]]
  from = "/agents"
  to = "/agents.html"
  status = 200
[[redirects]]
  from = "/agents/*"
  to = "/agents.html"
  status = 200

# 4. SPA fallback: last rule, client routes only (/clean, /dashboard, /kit, /learn, and the account
#    routes /account/callback, /account/confirm, /account/reset under path A). No separate account rules.
[[redirects]]
  from = "/*"
  to = "/index.html"
  status = 200
```

- `force = true` on the proxy and 404 rules (1, 1a, 1b, 1c, 2) makes them win even if a static file with that name exists. The agents and SPA rules have no `force`, so real files (`/assets/*`, `/sw.js`, `/manifest.webmanifest`, `/agents.html` itself) are served as files **[M]**.
- A missing `/assets/x.js` must be a 404, not `index.html`: add `from = "/assets/*"`, `status = 404` before rule 4 if the test shows it falls through **[U]**.
- **Service worker side (hand to pwa-mobile-expert, PW1):** Workbox `navigateFallbackDenylist` must include `/^\/api\//`, `/^\/auth\//`, `/^\/rest\//`, `/^\/agents/` and `/^\/account/` **in both paths** (the account routes are now the same in A and B, so the list no longer changes); it must never answer `/agents/*` or `/account/*` with a precached public `index.html`. The `/api/agents/*` routes stay NetworkOnly, and so does the rpc path. A stale precached `index.html` with an old `?code` or `?token_hash` is exactly what T8 checks.
- **Account routes [SA1, docs/11 §2.2].** The placeholder `/auth/callback` and `/auth/reset` are replaced everywhere by **`/account/callback`** (Google return), **`/account/confirm`** (sign-up link) and **`/account/reset`** (recovery link). They are exact entries on Supabase's allow list, **no wildcards** [VS1]. They are not under `/auth/v1/*`, so they never enter the proxy.
  - **Path A:** `/account/*` is not a separate HTML entry. The three routes are served by `index.html` through the last rule (`/*`), under the single `/*` CSP, plus the `Cache-Control: no-store` rule above.
  - **Path B:** `/account/*` is its own entry, `account.html` (rule in the fallback section). Same three URLs, so **the Supabase allow list and the Google redirect URI do not change** when we switch path; only who serves the HTML and which CSP it gets changes. That is deliberate (docs/11 §2.2).
  - The links in the emails are `<Site URL>/account/confirm?token_hash=…&type=email` and `…/account/reset?token_hash=…&type=recovery` [SA1]: one-time tokens in the query string. Netlify serves the HTML for any query string, so no rule may depend on it; the pages remove the parameters with `history.replaceState` (SA1). Keep `Referrer-Policy: strict-origin-when-cross-origin` and add no third-party resource to these pages.

## Same-site `/auth/v1/*` rewrite to Supabase: prototype and test plan (D15, G1)

**Why.** `/agents` login and the optional accounts (D17) need the browser to call Supabase Auth. With `connect-src 'self'` that call is blocked, and a second CSP header would still be enforced as an intersection. D15 accepts a same-site rewrite **if tested**. If the rewrite works, the whole site keeps one strict CSP.

**Nothing below has been run.** All rewrite behaviour is **[M]/[U]**.

### Setup (owner steps; nothing touches production)

1. Create a **throwaway Netlify site** (Free plan, no repo link). Deploy a minimal Vite page that imports `@supabase/supabase-js` and builds its client like the real wrapper will (`createClient(location.origin, publishableKey, { auth: { flowType: "pkce" } })`), with stub pages at `/`, `/agents` (served from `agents.html`) and the three account routes `/account/callback`, `/account/confirm`, `/account/reset` (each a stub inside `index.html`, as in path A), and **the real headers and redirects blocks from this document**, so rule order and the one-CSP check are tested too. Use `netlify deploy --prod` from the CLI. This keeps prototype traffic and credits away from the real site.
2. Create a **test Supabase project** (not the real one): email+password on with **Confirm email on**, the Google provider on. Site URL = the throwaway site. Redirect URLs = exact entries `https://<site>/account/callback`, `https://<site>/account/confirm` and `https://<site>/account/reset`, **no `**` wildcards** [VS1, SA1]. For T12 also apply docs/11 `0002_delete_my_account.sql` to this test project (never to the real one from here). Supabase's built-in email sender may only reach the project team's addresses (docs/08 §5.2, verify), so use a team address for the email tests.
3. In Google Cloud, create a *Web application* OAuth client for the test project. **Authorized redirect URI: exactly `https://<ref>.supabase.co/auth/v1/callback`**; leave Authorized JavaScript origins empty; scopes `openid email profile` [VS1]. Paste the client id and **client secret into the test Supabase dashboard only** (Auth → Providers → Google). The secret never goes into Netlify env vars, the repo or a chat.
4. Use a Google account that is a test user, and a test email you control.

### Tests (one list: VS1's T1-T11 as tightened in VS2, docs/08 §5.4, plus T12 added here for docs/11 §6 and tightened in VS2 (docs/08 §5.15); QA1 owns the tests, netlify-engineer prototypes them)

Run in this order. T1 to T10 must pass to adopt the rewrite. Run them with the exact-endpoint rules (the recommended layout); if the owner keeps the single `/auth/v1/*` rule, run them again against that. My earlier NE1 tests are folded into these rows, not repeated.

| # | Check | How | Pass |
|---|---|---|---|
| T1 | Proxy forwards `apikey` and `Authorization` headers and the JSON body | First by hand: `curl -si https://<site>/auth/v1/health` and `…/auth/v1/user -H "apikey: <publishable>"` (Supabase JSON, never HTML; `/auth/v1/settings` is **not** proxied under the exact rules and must be a 404 from rule 1a; query strings pass). Then Playwright: email sign-up, log in, `getUser`, refresh, log out through `/auth/v1/*`, plus the sign-up confirmation and forgot-password emails | All succeed; zero CSP violations; zero requests to `*.supabase.co` from the page. **Record, not pass/fail:** proxy timeout and any size limit seen on Free **[U]** |
| T2 | **PKCE code exchange** works through the proxy | Password reset and the Google flow (T4) end with `POST /auth/v1/token?grant_type=pkce` on our origin | 200 and a session; `?code` removed from the URL afterwards |
| T3 | `iss` in tokens is unchanged | Decode an access token obtained via the proxy | `iss === https://<ref>.supabase.co/auth/v1` (the Functions pin this), `aud` contains `authenticated` |
| T4 | **Google OAuth** end to end. **Watch for `bad_oauth_state`: that result means path B** | Playwright headed, owner completes the Google consent once: `signInWithOAuth({ provider: "google", options: { redirectTo: "https://<site>/account/callback" } })` from a **button**, not a form. Log every navigation and every response header on the way (`Set-Cookie` on the proxied `/auth/v1/authorize` reply included). The failure shows where Google sends the browser back: `https://<ref>.supabase.co/auth/v1/callback` (not through our proxy), so Playwright records the final URL and, on failure, the `error`, `error_code` and `error_description` in the query of `/account/callback`, or the JSON page Supabase shows [U: which of the two] | Lands on `/account/callback`, `?code` exchanged, session created; no CSP violation; **no `bad_oauth_state`**; `redirect_uri` seen in T5 is the `supabase.co` address. **Fail with `error_code=bad_oauth_state`** (or the same text anywhere in the flow): stop, do not retry with tweaks, adopt path B (see the decision rule). Likely cause [U, docs/11 §3.4]: Supabase keeps the OAuth state in a cookie set on the proxied `authorize` reply, so it sits on our host and is not sent when Google returns the browser to `supabase.co`; a `Set-Cookie` on that reply in T6 is the early warning. Any other T4 failure (CSP violation, wrong landing page, no session): report, not a path switch |
| T5 | 3xx from Supabase are passed to the browser, not followed by the proxy | `curl -sI "https://<site>/auth/v1/authorize?provider=google&redirect_to=https://<site>/account/callback"` | `302` (or `303`) with `Location: https://accounts.google.com/…`. **Record the `redirect_uri` inside it.** If it shows our host instead of `<ref>.supabase.co`, stop and report: the Google client would need a second redirect URI, which is a VS1 decision |
| T6 | Proxied auth responses are never cached, and the test proves the **outcome, not the header** [VS2] | Headers of `/auth/v1/token` (POST), `/auth/v1/user` (GET with `Authorization`), `/auth/v1/verify` and `/auth/v1/authorize`, plus Netlify's cache status header **[U: name]**. Then `GET /auth/v1/user` with token A, then token B, twice each (A, B, A, B), same URL, different `Authorization` | **No shared-cache hit** (cache status never a hit), **`Age` absent or 0**, and **two tokens never share a `/user` body** (B never gets A's body, nor A B's). **Record** on every reply: `Cache-Control`, `ETag` / `Last-Modified`, `Set-Cookie`, `Age`, the cache status, and whether our `no-store` appears. Our `no-store` rule is probably inert on proxied replies (see the headers section): **no pass may rest on it**. If Supabase sends no `Cache-Control` and no hit is ever seen, that passes (record it; re-run T6 after any Netlify or Supabase change). **A cache hit on a token, user or verify reply = fail, path B** (no fix inside our rules: a Function to rewrite headers would be a new server path, D0, and needs an owner decision) |
| T7 | Supabase auth **rate limits per IP** still apply per user, not to Netlify's egress IPs, **and cannot be reset by the client** [VS2] | (a) Failed logins / `verifyOtp` with wrong codes from IP A (a phone hotspot or a second network) until limited, then 1 attempt from IP B. (b) **Forged header case:** from IP A, repeat the failing attempts while sending a different forged `X-Forwarded-For: 203.0.113.<n>` (and `X-Real-IP`) on **every** request | (a) B is not blocked. (b) A **stays** blocked. If (a) fails, one attacker locks everyone out (all users share Netlify's egress bucket), unless Supabase honours `X-Forwarded-For` from the proxy (verify). If (b) fails, an attacker resets the limit per request and can **brute-force the typed email code** (docs/08 §5.5) and passwords. **Either = fail, path B** |
| T8 | The service worker never touches `/auth/v1/*`, `/rest/*` or `/account/*` (`/account/callback`, `/account/confirm`, `/account/reset`) | DevTools → Network "from ServiceWorker" column; offline reload of each of the three account routes with a stale `?code=` or `?token_hash=` | Network-only; no navigation fallback to a cached `index.html` with a stale `?code` or `?token_hash` |
| T9 | Exactly one CSP header on every route, and **no proxied response is HTML** [VS2] | `scripts/check-headers.sh` (below): `curl` GET headers on `/`, `/agents`, `/agents/x`, `/account/callback`, `/assets/<worker>.js`, then on `/auth/v1/health`, `/auth/v1/nope`, `/auth/v1/verify?type=x`, `/auth/v1/authorize` with a bad `redirect_to`, and `/auth/v1/token/` (trailing slash) | One CSP on every page and asset. **T9 fails if any proxied `/auth/v1/*` reply has `Content-Type: text/html`** (a proxied HTML page would run on our origin with no CSP and could read the session in localStorage); every such reply is JSON or a 3xx. Under the exact rules `/auth/v1/nope` is a 404 from rule 1a (JSON-ish or empty, never the SPA). An HTML reply = narrow the rewrite to the exact endpoints and re-run, else path B |
| T10 | Canary (R8) covers auth traffic | Canary file loaded, then sign up / log in | No canary marker in any `/auth/v1/*` request body |
| T11 | Real phones | iPhone Safari, iPhone installed PWA, Android Chrome, Android installed PWA | Email login and Google login complete. iPhone caveat (docs/08 §5.5): PKCE needs the same browser storage at both ends, and mail links open in Safari, not the installed PWA, so confirmation and recovery may need the 6-digit email code. A launch gate, not a rewrite gate |
| T12 | **Optional exact-path rewrite `/rest/v1/rpc/delete_my_account`** (docs/11 §6, docs/08 §5.15). Run only if the owner accepts account deletion (docs/11 Q3). Needs rule 1b and the migration on the test project. **Parts (c) and (e) apply even without 1b**, because rule 1c is always on | (a) Hand: `curl -si -X POST https://<site>/rest/v1/rpc/delete_my_account -H "content-type: application/json" -d '{}'` with **no** key, then with `apikey` only: JSON from Supabase (401/403 or `42501`), never HTML, nothing deleted. (b) Playwright with a throwaway user: sign up, confirm, log in, then `rpc('delete_my_account')` from the wrapper: the page's only requests are same-origin, one `POST /rest/v1/rpc/delete_my_account`, `apikey` and `Authorization` forwarded, then `signOut({scope:'local'})`; the user and profile are gone in the test dashboard, and the old token now gets **403** from a console Function (docs/11 N29). (c) **Exactness:** `GET` and `POST` on `/rest/v1/profiles`, `/rest/v1/rpc/handle_new_user`, `/rest/v1/rpc/delete_my_account/x` and `/rest/v1/` each return **404 from rule 1c** (our `/api-not-found`), with no Supabase header and no HTML 200. (d) **Method, pass/fail [VS2]:** a `GET` and a `HEAD` on the exact path delete **nothing** (PostgREST runs GET in a read-only transaction and the function is `volatile`): create a throwaway user, send `GET` and `HEAD` with that user's token, then check the user and profile still exist in the test dashboard and that the reply is an error, not a 2xx success body. (e) Record: proxied `Set-Cookie`; trailing-slash behaviour (`…/delete_my_account/`); `-d '{"x":"canary"}'` returns an error and stores nothing | (a)-(d) pass; zero requests to `*.supabase.co`; no CSP violation; the owner account is refused (docs/11 §6.2) when the owner's session calls it on the test project. **If (c) fails, remove rule 1b at once**: a rewrite that is not exact is the `/rest/v1/*` hole we refuse. **A failed (d) fails only the deletion feature, not the path** |

**Decision rule [VS1, confirmed and tightened in VS2, docs/08 §5.4].**
- **T1 to T10 pass: adopt the rewrite (path A)**; keep one CSP with `connect-src 'self'` on every route. Record the result in decisions.md (via the Orchestrator). T11 is checked before launch.
- **Path B if any of: T2, T5, T6 (a shared-cache hit on a token, user or verify reply), T7 (a or b), or T4 with `bad_oauth_state`.** The account URLs do not change, so nothing on Google's or Supabase's side moves. `bad_oauth_state` is the specific, expected way the split "authorize through the proxy, callback direct to supabase.co" breaks; do not retry with tweaks.
- **T3 failing** (an `iss` that is not `https://<ref>.supabase.co/auth/v1`) stops the test and goes back to security-privacy-expert: never "fix" it by pinning our own host as the issuer.
- **T9 failing** (a proxied reply is HTML): first narrow the rewrite to the exact endpoints (rules 1 and 1a above) and re-run, else path B.
- **T12 is not a gate for the path.** It decides only whether the in-app "Delete my account" ships under path A. If T12 (a, b, c or d) fails, delete rule 1b and the rpc header rule (**rule 1c stays**) and the deletion button is not shipped (the owner decides the alternative: docs/11 Q3). Under path B no rule is needed (the `/account` entry calls Supabase directly).
- Any other row fails: report it to the Orchestrator for VS/SA1 (T10 points to a bug or a design change, not to a path switch). I will not pick between adopting and falling back on a row VS did not name.
- Last resort, owner decision only: add the Supabase origin to `connect-src` on every page.

**What the tests settle (all [U]):**
- **Does a `status = 200` proxy rewrite work for the Google OAuth redirect flow?** The expected mechanics **[M]**: the browser navigates to `<our origin>/auth/v1/authorize`, Netlify proxies it, Supabase answers `302` to Google, Netlify passes the `302` through, Google redirects back to Supabase's own `…supabase.co/auth/v1/callback`, and Supabase redirects to our `redirect_to`. PKCE keeps the verifier in browser storage on our origin and no cookie is needed, so this should work. It breaks if Netlify follows the redirect itself, if Supabase builds `redirect_uri` from the forwarded host, or if an auth cookie is set on the Supabase domain and lost. T5 (curl), T4 and T6 settle each.
- **Only the `/auth/v1/*` endpoints supabase-js uses are proxied (nine exact rules, proposed; the single `/auth/v1/*` rule is the fallback), plus (optional, T12) the one exact path `/rest/v1/rpc/delete_my_account`.** The browser never calls `/rest/v1/profiles`; the Functions do the role check (D17, docs/08 §5.3). The rpc path stays exact for a reason: the publishable key reaches every exposed table, so a `/rest/v1/*` rewrite would open them all to same-origin script; `src/app/api/auth.ts` must expose `rpc('delete_my_account')` and no other `.rpc()` or `.from()` (lint rule, proposal for Tam/Rhea). The UI learns whether to show the "Agents" link from `GET /api/agents/list` (403 for everyone but the owner). Any rewrite beyond these two needs T1-T10 again and an owner decision.
- **Bandwidth:** every login call counts as proxied traffic on the Free plan's credits; negligible for one admin plus optional accounts, but watch the Netlify usage page.
- **Abuse surface:** the rewrite exposes Supabase Auth under our domain, as the public Supabase URL already does. Both Netlify rate-limit rules on Free are spent on Anthropic paths, so Supabase's own limits are the only brake (T7 a and b decide if that is enough: per user, and not resettable with a forged `X-Forwarded-For`). Exact-endpoint proxying also removes the admin, SSO, MFA and settings endpoints from our origin.
- **The residual risk is the same under A and B** (docs/08 §5.4): script already in our origin could write file contents into `user_metadata`. Our side of it is in the layout: all Supabase calls live in `src/app/api/auth.ts`, which is on the console deny list, and the canary (T10).

### Fallback (path B, ADR 0003): separate CSP for `/account/*` and `/agents/*`

Used only if T2, T5, T6 (a shared-cache hit) or T7 (a or b) fails, or T4 fails with `bad_oauth_state` (docs/11 §3.4); or T9 fails and narrowing the rewrite does not fix it. Data pages (`/`, `/clean`, `/dashboard`, `/kit`, `/learn`) and **`/assets/*`** keep exactly `connect-src 'self'` **[VS1]**. Every Supabase-calling screen lives in its own entry: `agents.html` at `/agents/*` and **`account.html` at `/account/*`** (sign-up, log-in, log-out, forgot password, and the three return routes **`/account/callback`**, **`/account/confirm`** and **`/account/reset`** [SA1], which are the same URLs as under path A, so the Supabase allow list and the Google redirect URI are untouched by the switch). Public pages link to `/account` and make no Supabase request; `account.html` never imports the data engine. Google needs nothing in the CSP (top-level navigation).

`/*` cannot carry the CSP any more, because Netlify cannot exclude a path from `/*` **[M]** and a second matching rule would comma-join a second policy **[V]**. So **every path is in exactly one list**, and the SPA fallback shrinks too, because an HTML answer on an unlisted path would have no CSP at all:

```toml
# Two policies. They differ only in connect-src.
#   PUBLIC  = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; manifest-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests"
#   ACCOUNT = same string with  connect-src 'self' https://<PROJECT-REF>.supabase.co

# ---- PUBLIC list: one [[headers]] rule per path, all with the PUBLIC value ----------
[[headers]]
  for = "/"
  [headers.values]
    Content-Security-Policy = "<PUBLIC>"
    Strict-Transport-Security = "max-age=31536000; includeSubDomains"
    X-Content-Type-Options = "nosniff"
    Referrer-Policy = "strict-origin-when-cross-origin"
    Permissions-Policy = "camera=(), microphone=(), geolocation=(), payment=()"
# ...the same block for: /index.html /clean /clean/* /dashboard /dashboard/* /kit /kit/* /learn /learn/*
#    /assets/* /sw.js /registerSW.js /manifest.webmanifest /404.html
#    (the Cache-Control rules for /assets/*, /sw.js ... stay separate rules and set only Cache-Control)

# ---- ACCOUNT list: one rule per path, all with the ACCOUNT value --------------------
[[headers]]
  for = "/agents"
  [headers.values]
    Content-Security-Policy = "<ACCOUNT>"
    Strict-Transport-Security = "max-age=31536000; includeSubDomains"
    X-Content-Type-Options = "nosniff"
    Referrer-Policy = "strict-origin-when-cross-origin"
    Permissions-Policy = "camera=(), microphone=(), geolocation=(), payment=()"
# ...the same block for: /agents/* /agents.html /account /account/* /account.html
#    (/account/* already covers /account/callback, /account/confirm and /account/reset; no separate rule needed)
#    The path-A rule  [[headers]] for = "/account/*"  with Cache-Control: no-store stays: it sets no CSP, so it cannot collide.

# ---- /auth/v1/* keeps its Cache-Control: no-store rule (it is in neither list) ------
# ---- The proxy is gone in path B: the browser (account.html, agents.html only) calls
#      https://<ref>.supabase.co directly, so DELETE redirect rules 1, 1a and 1b and the rpc header rule. KEEP rule 1c (`/rest/*` -> 404): it is always on [VS2], and in path B it keeps `/rest/*` a real 404 too.
#      account deletion then needs no rewrite: rpc('delete_my_account') is called directly from account.html
#      (docs/11 §6.3), which the ACCOUNT CSP already allows. ---------------------------------------------

# ---- Redirects: order  /auth/v1/*  >  /api/*  >  /agents, /account  >  explicit public routes ----
# /rest/* -> 404 (rule 1c) and /api/* exactly as in path A (the /auth/v1/* proxy rules, 1 and 1a, and rule 1b are not carried over), then:
[[redirects]]
  from = "/agents/*"
  to = "/agents.html"
  status = 200
[[redirects]]
  from = "/account/*"
  to = "/account.html"
  status = 200
# ...plus the bare /agents and /account lines, then one 200 rewrite to /index.html for each of
#    /clean /clean/* /dashboard /dashboard/* /kit /kit/* /learn /learn/*  (the router's public routes; no
#    /auth/* HTML page exists in path B: callback, confirm and reset are /account/callback, /account/confirm, /account/reset).
# NO "/* -> /index.html" line. Unknown paths get Netlify's own 404 page [M] (a static, script-free 404.html).
```

Costs and what must be true **[U]**: the lists must match the router exactly (a route in neither list serves HTML with no CSP; a route in both gets two). `scripts/check-headers.sh` requests an unknown path (`/zzz-unknown`) and expects **404**, and a static test reads `netlify.toml` and fails if any path matches more than one CSP rule. Supabase's origin becomes reachable from `/agents/*` and `/account/*`. And the question below must be answered first: **do header rules match the request path (`/agents/x`) or the rewritten `/agents.html`?** With one `/*` rule it does not matter; here it decides everything. `/assets/*` keeps the public CSP, which is fine because a Worker uses its own script's CSP and the account pages load the same assets.

## Service worker, manifest and cache files

| File | Header | Why | Status |
|---|---|---|---|
| `/sw.js` | `Cache-Control: no-cache` | A cached service worker means users never get updates | **[V]** (example 03 checker requires it) |
| `/registerSW.js` | `Cache-Control: no-cache` | vite-plugin-pwa's registration script can be cached by the browser and delay updates | **[M]** |
| `/manifest.webmanifest` | `Content-Type: application/manifest+json`, `Cache-Control: no-cache` | Wrong type or HTML returned instead = Chrome silently offers no install (interview 05) | content type **[V]** (example toml); no-cache **[M]** |
| `/assets/*` | `Cache-Control: public, max-age=31536000, immutable` | Filenames are content-hashed | **[V]** |
| `/index.html` and route HTML | Netlify default (revalidate) **[M]**; do not set a long cache | New deploys must reach users | **[U]** check with `curl -I` |
| `/workbox-*.js` | hashed name; may use the `/assets` rule only if emitted under `/assets` | | **[U]** check where vite-plugin-pwa emits it |

## Checks to run against a deployed URL

**Exactly one CSP per route, and the other headers VS1 requires.** `curl -I` follows HEAD; some Functions answer HEAD differently, so use GET headers with `-D -`. Run after every deploy and in the smoke step. This is the implementation of T9 and part of T6 in the rewrite list (not a second test list). Path A is the default; run `MODE=B` for the fallback layout.

```bash
#!/usr/bin/env bash
# scripts/check-headers.sh <base-url> [A|B] [https://<ref>.supabase.co]   (draft text; not yet run)
# RPC=1 in the environment adds the checks for the optional delete_my_account rewrite (path A only). The /rest/* 404 guard is checked ALWAYS.
# EXACT_AUTH=0 if the single wide /auth/v1/* rule is in use instead of the nine exact rules.
set -u; BASE="${1:?base url}"; MODE="${2:-A}"; SUPA="${3:-}"; FAIL=0; RPC="${RPC:-0}"
PUBLIC="/ /index.html /clean /dashboard /kit /learn /manifest.webmanifest /sw.js /registerSW.js"
ACCOUNT="/agents /agents/x"                       # path A: same policy as public
# the three account routes, with the one-time query the email links carry (the query must not change the answer)
ACCT_ROUTES="/account/callback?code=x /account/confirm?token_hash=x&type=email /account/reset?token_hash=x&type=recovery"
[ "$MODE" = A ] && PUBLIC="$PUBLIC $ACCT_ROUTES"
[ "$MODE" = B ] && ACCOUNT="/agents /agents/x /account $ACCT_ROUTES"
ASSET=$(curl -s "$BASE/" | grep -o '/assets/[^"]*\.js' | head -1)   # one real hashed asset
hdr() { curl -s -o /dev/null -D - "$BASE$1"; }
count() { printf '%s' "$1" | grep -ic "$2"; }
check() {  # $1=route $2=expected connect-src value
  local r="$1" want="$2" H N V
  H=$(hdr "$r"); V=$(printf '%s' "$H" | grep -i '^content-security-policy:' | head -1)
  N=$(count "$H" '^content-security-policy:')
  [ "$N" -eq 1 ] || { echo "FAIL $r: $N CSP headers"; FAIL=1; }
  [ "$(count "$H" '^content-security-policy-report-only:')" -eq 0 ] || { echo "FAIL $r: report-only CSP present"; FAIL=1; }
  case "$V" in *"connect-src $want;"*) ;; *) echo "FAIL $r: connect-src is not [$want]"; FAIL=1;; esac
  case "$V" in *,*) echo "FAIL $r: comma in CSP (two joined policies?)"; FAIL=1;; esac
  for d in "font-src 'self'" "form-action 'self'" "frame-ancestors 'none'" "upgrade-insecure-requests"; do
    case "$V" in *"$d"*) ;; *) echo "FAIL $r: CSP lacks $d"; FAIL=1;; esac
  done
  [ "$(count "$H" '^strict-transport-security:')" -ge 1 ] || { echo "FAIL $r: no HSTS"; FAIL=1; }
  [ "$(count "$H" '^x-content-type-options: *nosniff')" -ge 1 ] || { echo "FAIL $r: no nosniff"; FAIL=1; }
}
for r in $PUBLIC $ASSET; do check "$r" "'self'"; done
for r in $ACCOUNT; do
  if [ "$MODE" = B ]; then check "$r" "'self' $SUPA"; else check "$r" "'self'"; fi
done
# Cache and type checks
curl -sI "$BASE/sw.js"                | grep -qi '^cache-control:.*no-cache'          || { echo "FAIL sw.js cache"; FAIL=1; }
curl -sI "$BASE/registerSW.js"        | grep -qi '^cache-control:.*no-cache'          || { echo "FAIL registerSW.js cache"; FAIL=1; }
curl -sI "$BASE/manifest.webmanifest" | grep -qi '^content-type: application/manifest+json' || { echo "FAIL manifest type"; FAIL=1; }
curl -sI "$BASE$ASSET"                | grep -qi '^cache-control:.*immutable'         || { echo "FAIL asset immutable"; FAIL=1; }
# /auth/v1/*: T9 FAILS if ANY proxied reply is text/html; never two CSPs; never publicly cacheable (T6). VS2.
# GET for every path, plus POST for the endpoints supabase-js POSTs to. The apikey is only needed for a few; none is sent here.
for p in /auth/v1/health /auth/v1/nope /auth/v1/settings "/auth/v1/verify?type=x" "/auth/v1/authorize?provider=google&redirect_to=https://evil.example/" /auth/v1/token/ /auth/v1/user; do
  A=$(curl -s -o /dev/null -D - "$BASE$p")
  [ "$(count "$A" '^content-type: *text/html')" -eq 0 ] || { echo "FAIL $p returned HTML (T9)"; FAIL=1; }
  [ "$(count "$A" '^content-security-policy:')" -le 1 ] || { echo "FAIL $p: two CSP headers"; FAIL=1; }
  [ "$(count "$A" '^cache-control:.*public')" -eq 0 ] || { echo "FAIL $p is publicly cacheable"; FAIL=1; }
  [ "$(count "$A" '^age: *[1-9]')" -eq 0 ] || { echo "FAIL $p has Age > 0: a shared-cache hit (T6, path B)"; FAIL=1; }
  # record, not pass/fail (T6): what Supabase and Netlify actually send
  printf 'RECORD %s: %s\n' "$p" "$(printf '%s' "$A" | grep -iE '^(cache-control|etag|last-modified|set-cookie|age|x-nf-|cache-status)' | tr -d '\r' | tr '\n' '|')"
done
for p in /auth/v1/token /auth/v1/signup /auth/v1/logout /auth/v1/recover /auth/v1/resend /auth/v1/verify; do
  A=$(curl -s -o /dev/null -D - -X POST "$BASE$p" -H 'content-type: application/json' -d '{}')
  [ "$(count "$A" '^content-type: *text/html')" -eq 0 ] || { echo "FAIL POST $p returned HTML (T9)"; FAIL=1; }
done
# exact-endpoint layout: an endpoint supabase-js does not use must be a 404 from rule 1a, not proxied (skip if the single wide rule is in use)
[ "${EXACT_AUTH:-1}" = 1 ] && { [ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/auth/v1/admin/users")" = 404 ] || { echo "FAIL /auth/v1/admin/users is not 404 (rule 1a missing, or the wide rule is in use: set EXACT_AUTH=0)"; FAIL=1; }; }
# T6 two-token test is manual or in Playwright (it needs two real access tokens); this script never holds a token.
# Always-on /rest/* guard (VS2): runs in path A and B, with or without the delete rule. No token is ever sent.
for p in /rest/v1/profiles /rest/v1/ /rest/v1/rpc/handle_new_user /rest/v1/rpc/other /rest/anything; do
  for m in GET POST; do
    C=$(curl -s -o /dev/null -w '%{http_code}' -X $m "$BASE$p" -H 'content-type: application/json' -d '{}')
    [ "$C" = 404 ] || { echo "FAIL $m $p: $C (expected 404 from the always-on /rest/* guard)"; FAIL=1; }
  done
done
# The SPA catch-all must not swallow API or auth paths: expect NOT text/html
for p in /api/insights /api/worldbank /api/agents/list /api/agents/chat /api/agents/jobs /api/agents/proposals /api/agents/approve /api/nope /auth/v1/health; do
  CT=$(curl -s -o /dev/null -w '%{content_type} %{http_code}' -X POST "$BASE$p" -H 'content-type: application/json' -d '{}')
  case "$CT" in text/html*) echo "FAIL $p returned HTML ($CT)"; FAIL=1;; esac
done
[ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/nope")" = 404 ] || { echo "FAIL /api/nope is not 404"; FAIL=1; }
[ "$MODE" = B ] && { [ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/zzz-unknown")" = 404 ] || { echo "FAIL path B: unknown path is not 404"; FAIL=1; }; }
# Account routes are never cached (the links carry one-time tokens) and are HTML pages
for r in $ACCT_ROUTES; do
  curl -s -o /dev/null -D - "$BASE$r" | grep -qi '^cache-control:.*no-store' || { echo "FAIL $r: not no-store"; FAIL=1; }
done
# Optional account-deletion rewrite: exact path only, never /rest/v1/*  (T12). No real token is ever sent here.
if [ "$MODE" = A ] && [ "$RPC" = 1 ]; then
  R=$(curl -s -o /dev/null -w '%{content_type}' -X POST "$BASE/rest/v1/rpc/delete_my_account" -H 'content-type: application/json' -d '{}')
  case "$R" in text/html*) echo "FAIL rpc path returned HTML"; FAIL=1;; esac
  # exactness (T12c): a sub-path of the exact path is still a 404 from the guard
  for m in GET POST; do
    C=$(curl -s -o /dev/null -w '%{http_code}' -X $m "$BASE/rest/v1/rpc/delete_my_account/x" -H 'content-type: application/json' -d '{}')
    [ "$C" = 404 ] || { echo "FAIL $m /rest/v1/rpc/delete_my_account/x: $C (expected 404; the rewrite is not exact)"; FAIL=1; }
  done
  # T12(d) (GET/HEAD deletes nothing) needs a throwaway user and the test dashboard: manual, not in this script.
fi
# With the rewrite absent (RPC=0 or path B) the exact path must not reach Supabase either
[ "$RPC" = 1 ] && [ "$MODE" = A ] || { [ "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/rest/v1/rpc/delete_my_account" -d '{}')" != 204 ] || { echo "FAIL rpc path answers 204 although the rewrite is off"; FAIL=1; }; }
exit $FAIL
```

Pass conditions: every page route (path A: including the three `/account/*` routes with their query strings; path B: they are in the ACCOUNT list with the Supabase origin) and one real `/assets/*.js` has exactly one CSP header with the expected `connect-src`, plus `font-src 'self'`, `form-action 'self'`, `frame-ancestors 'none'`, `upgrade-insecure-requests`, HSTS and `nosniff`; `/api/*` never returns `text/html` and **no `/auth/v1/*` reply is `text/html`, whatever the path or method (T9)** (expect 401/403/400/405/404 JSON or Supabase JSON, never the app shell); `/api/nope` is 404; `/auth/v1/*` is never publicly cacheable and never has `Age` above 0 (the script records `Cache-Control`, validators, `Set-Cookie` and `Age` for T6; the two-token test is not scriptable without tokens); the three account routes are `no-store`; **every `/rest/*` path is 404 in every run, with or without `RPC=1`** (the guard is always on; `RPC=1` adds the exactness check on `/rest/v1/rpc/delete_my_account/x`), and without `RPC=1` the exact path never answers 204 (`curl -X POST`, no token, so nothing can be deleted). A duplicated HSTS (Netlify's own plus ours) is not caught by the `-ge 1` test; read the output once by eye on the first deploy **[U]**. Add the script to the post-deploy smoke test; add a unit check that greps the repo for `http-equiv="Content-Security-Policy"`.
The same check **before** deploy: a static test reads `netlify.toml` and fails if any path matches more than one `[[headers]]` rule that sets `Content-Security-Policy`, or none (extend example 03's checker; meta-agent owns `knowledge/`). Static rules for the same test [VS2]: **a `[[redirects]]` whose `from` contains `/rest/` may have a `*` only if its `status` is 404 and its `to` is local (the always-on guard), and never `:splat`**; **the `/rest/*` 404 guard must exist in every `netlify.toml`, with or without the delete rule**; every redirect whose `to` starts with `https://` must have `to` host `<PROJECT-REF>.supabase.co` and a path equal to `from` (only the fallback wide rule `/auth/v1/*` may use `:splat`, and only for `/auth/v1/`); and **each `/auth/v1/<endpoint>` proxy rule must be exact (no `*`)** unless the fallback is chosen on purpose. That makes a wider `/rest/v1/*` rewrite impossible to merge by accident.

## Repo layout (proposed; the binding Phase B layout is [build-contract.md](build-contract.md))

```
/                      Vite app
├─ index.html          public HTML entry (denied to the console)
├─ agents.html         Agent Console entry, served at /agents and /agents/* (ADR 0003; denied to the console)
├─ account.html        account entry at /account/*: built ONLY if the rewrite fails and path B is used (ADR 0003)
├─ src/
│  ├─ app/             UI (public routes: /, /clean, /dashboard, /kit, /learn; account routes /account/callback, /account/confirm, /account/reset, which live in account.html under path B)
│  │  └─ api/          the only fetch() code; auth.ts = the only Supabase client wrapper (never sends options.data;
│  │                   base URL = location.origin under path A). On the console deny list [VS1]
│  ├─ agents/          Agent Console UI, imported only by agents.html (ADR 0001/0003)
│  ├─ engine/          worker: duckdb, sheetjs, profiler, score, recipe runner, starschema (runs SQL from gen/; ADR 0001)
│  ├─ gen/             pure emitters (sql, m, dax, tableau, kit)
│  ├─ insights/        payload builder, validator, templates (en, vi)
│  ├─ charts/ · ui/ · locales/ (names follow ADR 0001)
├─ supabase/           SQL migrations: profiles, RLS, triggers (SA1 owns; denied to the console, never run by the build)
├─ netlify/functions/
│  ├─ insights.mts · worldbank.mts
│  ├─ agents-list.mts · agents-chat.mts (streaming) · agents-jobs.mts (sync: create + poll) · agents-proposals.mts · agents-approve.mts
│  ├─ job-background.mts    background Function, no public path, started by agents-jobs
│  ├─ _lib/            auth, paths, github, blobs, budget (reserve/settle), prices (denied path)
│  └─ _generated/agents.json   built by scripts/build-agents.ts, git-ignored, bundled, never in dist/ (ADR 0004)
├─ scripts/            build-agents.ts, assert-clean-env.mjs, check-boundaries.mjs, scan-secrets.mjs, check-headers.sh
├─ .claude/agents/*.md agent definitions (public repo; read at build)
├─ tests/ · docs/
└─ netlify.toml        build (empty env), headers, redirects. On the console deny list.
```

The service worker source (`src/sw/`, name set by PW1) is on the console deny list too. If it lives elsewhere, the deny list in docs/08 §5.8 changes with it.

## Cost and abuse controls for public Functions

1. `config.rateLimit` (per domain + IP) on `/api/insights` and `/api/agents/chat`: Free allows **2 code-based rules** **[V]**. `/api/worldbank` gets a per-IP Blobs counter plus its 24 h cache; the other `/api/agents/*` routes are behind the Supabase `super_admin` check plus a Blobs counter. `/auth/v1/*` has no Netlify rule (both are spent); Supabase's own limits apply (T7).
2. Payload validation with zod and a 16 KB cap before any Claude call.
3. **Daily budgets in Blobs, reserve then settle [VS1, docs/08 §5.11]:** store `budget`, keys `insights/<UTC date>` (default 100,000 tokens, `INSIGHTS_DAILY_TOKEN_BUDGET`) and `agents/<UTC date>` (default 300,000, `AGENTS_DAILY_TOKEN_BUDGET`). A store name cannot hold `/` **[V]**, so the slash is in the key. A new UTC day is a new key, created with `onlyIfNew`. Value: `{ "used": <tokens, reservations included> }`. Reads use `consistency: "strong"` and `getWithMetadata` for the ETag; writes use `onlyIfMatch` **[V: example 01 runs this pattern, including a stale writer being rejected]**.
   - **Reserve before the call:** `reserve = ceil(input bytes / 3) + max_tokens`. If `used + reserve > budget`, refuse: insights return `{fallback: true}` (templates), chat answers 429 "daily budget used up", a job ends as `budget_exhausted`. Otherwise write `used + reserve` with `onlyIfMatch`. On a lost race (`modified: false`) read again and retry, **at most 5 times, then refuse** (fail closed).
   - **Settle after the call:** `used = used - reserve + actual`, same loop, where `actual = input + cache_creation + cache_read + output` tokens at full weight (the owner may later choose 10 % for cache reads, docs/08 question 3). Run it in `context.waitUntil` for the sync Function and in a `finally` when the stream ends for chat **[V: `waitUntil` exists]**. A crash or the 60 s cut between reserve and settle leaves the reservation counted, which fails safe.
   - Haiku and the Sonnet fallback share the insights counter; each background-job turn reserves on its own, so the budget is checked at every turn.
   - **Monthly console cap (proposed, docs/08 layer 2):** store `spend`, key `agents/<YYYY-MM>`, micro-dollars, same reserve/settle loop, price table in `netlify/functions/_lib/prices` (a denied path). Stops at `AGENTS_MONTHLY_USD_CAP`. Not built until the owner answers the split question.
   - **Contention [U]:** at one owner and a rate-limited public insights path, a conflict is rare; measure retries in the first week. ETag writes are per key, so the two counters never block each other.
4. **One Anthropic workspace** with a **$10 monthly spend limit** (D15; the owner sets it in the Claude Console), and **two keys** in it: `ANTHROPIC_INSIGHTS_KEY` and `ANTHROPIC_AGENT_KEY` **[VS1]**. The workspace limit cannot tell the keys apart, which is why layer 2 above exists: a full console day on Opus is about $2, so the console alone could use the $10 in about five days (docs/08 §5.11, docs/05 prices to re-check).
5. Bot friction (Turnstile-style) only if abuse appears. v1 relies on rate limits.

## Environments

| Context | Purpose | Secrets |
|---|---|---|
| Production (`main`) | Public app and Agent Console | Set secrets for the **Production context only** [V: contextual values exist on all plans]: `ANTHROPIC_INSIGHTS_KEY`, `ANTHROPIC_AGENT_KEY`, `GITHUB_TOKEN`, then the non-secret rows (budgets, owner id, Supabase values) |
| Deploy previews | **Off (D2).** Approve commits straight to `main`. | none |
| Branch deploys | Off (turn them off in the UI so nothing but `main` builds) | none |

## Owner-only steps (written for the owner)

1. Netlify: create the site from the GitHub repo, production branch `main`.
2. Site configuration → Build & deploy: **turn Deploy Previews off** and **Branch deploys off** (D2).
3. Anthropic Console: in the one workspace, **create two API keys** named for their use (insights, agent) and set the **$10 monthly spend limit** (D15). Decide the console's share of it (proposed $8, `AGENTS_MONTHLY_USD_CAP`).
4. Site configuration → Environment variables, **Production context**, one entry at a time, "Contains secret values" ticked for the first three:
   `ANTHROPIC_INSIGHTS_KEY`, `ANTHROPIC_AGENT_KEY`, `GITHUB_TOKEN`; then `GITHUB_TOKEN_EXPIRES_AT`, `GITHUB_REPO`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `INSIGHTS_DAILY_TOKEN_BUDGET=100000`, `AGENTS_DAILY_TOKEN_BUDGET=300000`, and (after your answer) `AGENTS_MONTHLY_USD_CAP`.
   The only `VITE_` names are the two public Supabase ones; a secret never gets a `VITE_` name. **Do not create** `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, any Supabase secret/service-role key, `SUPABASE_JWT_SECRET`, `SUPABASE_JWKS_URL` or the Google client secret.
5. Supabase dashboard: paste the **Google OAuth client secret** into Auth → Providers → Google and nowhere else. After your first Google sign-in, copy your user id into `AGENTS_OWNER_USER_ID` (Netlify) and run the one SQL line that makes you `super_admin` (docs/08 §5.2). Site URL = the production origin; Redirect URLs = exactly three entries, no wildcards: `https://<site>/account/callback`, `https://<site>/account/confirm`, `https://<site>/account/reset`.
6. GitHub: turn on **secret scanning push protection** and Dependabot alerts for the repo (docs/08 §5.12).
7. Create the throwaway Netlify site and test Supabase project for the `/auth/v1/*` prototype (section above) and run T1-T11 with Nash and QA (T4 first, because `bad_oauth_state` decides the path). T6 needs two real access tokens (two test users) and T7 needs a second network (a phone hotspot) and a way to send a forged `X-Forwarded-For`; line those up before the session. Tell Nash whether you accept narrowing the rewrite to the nine exact endpoints (recommended, Medium). Run T12 only if you accept account deletion (docs/11 Q3); it also needs docs/11 `0002_delete_my_account.sql` applied on the **test** project.

## Decisions

- Static Vite build + Functions under `/api/*`, plus a same-site rewrite of the supabase-js auth endpoints to Supabase if T1-T10 pass (path A). **Proposed (Medium, recommended, VS2):** nine exact `/auth/v1/<endpoint>` rules plus a 404 guard instead of one `/auth/v1/*` splat rule; the `/rest/*` 404 guard is always on and, **optionally**, one exact-path rewrite `/rest/v1/rpc/delete_my_account` for account deletion if T12 passes and the owner accepts it (never `/rest/v1/*`). No server-side data processing.
- **R7:** only `/api/*` and the `/auth/v1/*` endpoints leave Netlify, plus the one optional exact path above; `connect-src 'self'` on every page and `/assets/*`; the browser calls no other `/rest/v1` path **[VS1, SA1]**.
- **Path switch:** T2, T5, T6 (a shared-cache hit), T7 (a or b), or T4 with `bad_oauth_state`, means path B; T9 (proxied HTML) means narrow the rewrite first, then path B [VS2]. The account URLs (`/account/callback`, `/account/confirm`, `/account/reset`) are the same in A and B.
- Netlify Blobs for rate and budget counters, the World Bank cache, agent jobs and proposals. Counters are reserve-then-settle with strong consistency and ETags; store `budget`, keys `insights/<date>` and `agents/<date>` **[VS1]**.
- **One CSP per route.** Path A: one `/*` rule. Path B (only if T2, T5, T6, T7 or T4 `bad_oauth_state` fail): non-overlapping path lists, `/account/*` and `/agents/*` with the Supabase origin, everything else `'self'`, and no catch-all rewrite **[VS1, ADR 0003]**.
- Redirect order (path A): the nine exact `/auth/v1/<endpoint>` proxy rules (200, force; proposed, recommended) then `/auth/v1/*` (404 guard), [optional: `/rest/v1/rpc/delete_my_account` exact (200, force)], then `/rest/*` (404, **always on**), `/agents`, SPA fallback last. Path B drops the proxy rules (not the `/rest/*` guard) and adds `/account/*` after `/agents`, with no catch-all [VS2].
- Key names: `ANTHROPIC_INSIGHTS_KEY`, `ANTHROPIC_AGENT_KEY`; `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` are never set; Supabase names `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` **[VS1]**.
- Secrets live only in Netlify env vars (the Google client secret only in the Supabase dashboard). Because Free has no scopes, **the build runs in an empty environment**.
- Agent prompts are bundled into Functions, never into `dist/` (ADR 0004).
- Rollback = Netlify instant rollback to the previous production deploy; a rehearsal is part of release sign-off.

## Sources

Verified in the knowledge folder (retrieved 2026-12-10):
- Functions overview: https://docs.netlify.com/build/functions/overview/
- Functions API reference: https://docs.netlify.com/build/functions/api/
- Functions configuration: https://docs.netlify.com/build/functions/configuration/
- Background Functions: https://docs.netlify.com/build/functions/background-functions/
- Scheduled Functions: https://docs.netlify.com/build/functions/scheduled-functions/
- Environment variables overview: https://docs.netlify.com/build/environment-variables/overview/
- Environment variables and functions: https://docs.netlify.com/build/functions/environment-variables/
- Netlify Blobs: https://docs.netlify.com/build/data-and-storage/netlify-blobs/
- Build hooks: https://docs.netlify.com/build/configure-builds/build-hooks/
- Custom headers: https://docs.netlify.com/manage/routing/headers/
- Rate limiting: https://docs.netlify.com/manage/security/secure-access-to-sites/rate-limiting/
- DuckDB-WASM deploy / cross-origin isolation: https://duckdb.org/docs/2.0/clients/wasm/deploying_duckdb_wasm

Not yet retrieved (used from memory, tagged [M]/[U]; check before relying on them):
- Redirects and rewrites, proxying to external URLs (cited by docs/08 and ADR 0003 for the `/auth/v1/*` rewrite; tried again on 2026-12-11, `docs.netlify.com` still does not resolve from this session): https://docs.netlify.com/manage/routing/redirects/rewrites-proxies/
- Redirect rule order, `force`, splats: https://docs.netlify.com/manage/routing/redirects/overview/
- File-based build configuration (`NPM_FLAGS`, build command shell): https://docs.netlify.com/build/configure-builds/file-based-configuration/
- Supabase redirect URLs and Google login: https://supabase.com/docs/guides/auth/redirect-urls , https://supabase.com/docs/guides/auth/social-login/auth-google
