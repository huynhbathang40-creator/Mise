# 07: Architecture: static Netlify site + Netlify Functions

> Owner decisions: same site serves `/agents` (D1), Deploy Previews off (D2), **Netlify Free plan** (D10),
> security answers (D15), PWA (D16), optional accounts (D17). See [decisions.md](decisions.md).
> Revised 2026-12-11 by netlify-engineer for task NE1. **Text only: there is no real `netlify.toml` yet.**

**How to read the evidence tags.** Every fact that matters is tagged:
- **[V]** verified in `knowledge/netlify-engineer/` (official docs, retrieved 2026-12-10, or an example that was run and passes).
- **[M]** from memory of the Netlify docs. Not in the knowledge folder. Re-check before relying on it.
- **[U]** unverified and **must be tested** (a test is named).
- **[PENDING VS1]** a name or value that `security-privacy-expert` settles in task VS1 and sends later. Do not build on it.

> Note: `docs.netlify.com` could not be reached from this session (DNS failure), so nothing here was
> re-checked against the live docs today. Everything tagged [M] needs one pass against the official pages by someone with access.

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
| `/api/insights` | POST | sync, Haiku | none (D17 reading: public) | **`config.rateLimit` rule 1 of 2** | insights Anthropic key | `budget` → `insights/<UTC date>` |
| `/api/worldbank` | GET | sync, cached | none | Blobs per-IP counter | none | `ratelimit` → `wb/<ip-hash>/<minute>`, `wb-cache` → `<sample-id>` (24 h) |
| `/api/agents/list` | GET | sync | Supabase JWT + `super_admin` | Blobs counter | `GITHUB_TOKEN` | none |
| `/api/agents/chat` | POST | **streaming** | same | **`config.rateLimit` rule 2 of 2** | agent Anthropic key, `GITHUB_TOKEN` | `budget` → `agents/<UTC date>` |
| `/api/agents/jobs` | POST/GET | **background** (`config.background`) | same | Blobs counter | agent Anthropic key, `GITHUB_TOKEN` | `jobs`, `budget` |
| `/api/agents/proposals` | GET/POST | sync | same | Blobs counter | `GITHUB_TOKEN` | `proposals` |
| `/api/agents/approve` | POST | sync | same + `Origin` check + proposal still `pending` | Blobs counter | `GITHUB_TOKEN` | `proposals` (strong consistency) |
| `/auth/v1/*` | any | **rewrite (proxy) to Supabase**, not a Function | Supabase itself | none | none | none |

Notes:
- **Names:** the routes are `/api/agents/*` (decisions.md wins). The old `/api/chat`, `/api/jobs`, `/api/proposals`, `/api/approve` and `/api/agents` (list) names are gone.
- **Blobs store names cannot contain `/` [V].** `decisions.md` writes `budget/insights/<UTC date>`. In code that is **store `budget`, key `insights/<UTC date>`** (and `agents/<UTC date>`). Daily caps: 100,000 insights tokens and 300,000 agent tokens (D15), strong consistency with an `onlyIfMatch` ETag loop.
- **Only 2 rate-limit rules on Free [V]:** they go on the two Anthropic-spending public/console paths. Everything else uses Blobs counters plus the auth check and the workspace spend limit.
- Every Function sets its own `X-Content-Type-Options: nosniff`, `Cache-Control: no-store` (except `worldbank`) and `Referrer-Policy` headers **[V]**; the toml header rules do not reach them.
- `/api/agents/jobs`: confirm that a **background Function accepts a `config.path`** and still answers 202 **[U]** (docs say `config.background` and `path` can combine **[M]**). Test in the first deploy; if not, name the file `agents-jobs-background.mts` and use `/.netlify/functions/agents-jobs-background` behind an `/api/agents/jobs` rewrite.

## Secrets and variables

All values are set in the Netlify UI or CLI. **Nothing secret ever goes in `netlify.toml` (it is in a public repo)** and **no secret ever gets a `VITE_` name** (Vite inlines those into the bundle).
Mark each secret "Contains secret values" **[V]**. Because the Free plan has no scopes, "kept out of the build" is done by the empty-environment build command (next section), not by a setting.

| Name | Status | Secret | Read by | Notes |
|---|---|---|---|---|
| Anthropic key for insights | **[PENDING VS1]** — interview 04 proposed `ANTHROPIC_INSIGHTS_KEY`, but D15 moved to **one Anthropic workspace** ($10/month limit), so VS1 decides whether there are one or two keys and the final names | yes | `insights` | Keep the rule: **never set `ANTHROPIC_API_KEY`** (the SDK would pick it up silently) **[M]** |
| Anthropic key for the console | **[PENDING VS1]** — proposed `ANTHROPIC_AGENT_KEY`. Two keys in one workspace is still possible (separate revocation); VS1 decides | yes | `agents-chat`, `agents-jobs` | same rule |
| `GITHUB_TOKEN` | settled (D3) | yes | `agents-*` | Fine-grained PAT, this repo only, Contents read/write, 90-day expiry |
| `GITHUB_TOKEN_EXPIRES_AT` | proposed by interview 04 | no | `agents-list` | Banner and reminder 2 weeks before expiry |
| `GITHUB_REPO` | proposed by interview 04 | no | `agents-*` | `owner/repo` |
| Supabase project URL (browser) | **[PENDING VS1/SA1]** — interview 04 proposed `VITE_SUPABASE_URL` | no (public) | browser, build | **With the `/auth/v1/*` rewrite the browser should use the site's own origin**, while Functions need the real `https://<ref>.supabase.co` for the JWKS and issuer. One variable may not serve both; VS1/SA1 decide the names. |
| Supabase publishable key (browser) | **[PENDING VS1/SA1]** — proposed `VITE_SUPABASE_PUBLISHABLE_KEY` | no (public by design) | browser, build | The only Supabase key anywhere (D17). No service-role/secret key is ever set. |
| `AGENTS_OWNER_USER_ID` | optional, **[PENDING VS1]** | no | login check | Extra check on top of the role |
| `INSIGHTS_DAILY_TOKEN_BUDGET`, `AGENTS_DAILY_TOKEN_BUDGET` | values settled by D15 (100,000 / 300,000); **names [PENDING VS1]** | no | `insights`, `agents-chat/jobs` | Defaults in code, override in env |
| `URL` | set by Netlify **[M]** | no | POST Functions | The `Origin` check compares against it |

**Never set:** `ANTHROPIC_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY` or any `sb_secret_…`, `SUPABASE_JWT_SECRET`, any secret in `netlify.toml`.

> **Placeholder for security-privacy-expert (docs/08 changes):** the table above is the place to drop in the final key names, the role-read method (D17: `profiles` row under RLS vs a token claim) and whether `SUPABASE_JWKS_URL` is derived or set. Netlify-engineer will not rename these until VS1 lands.

## Build: the empty environment (interview 04, R1)

**Risk.** On Free every env var is visible to the build **[V]**, and the build runs `npm test`. A test or script approved from `/agents` could send `GITHUB_TOKEN` to an outside site. `netlify.toml` is on the Agent Console deny list (D3, Vera R4), so an agent cannot weaken this.

**Design (draft, not yet tested):**

```toml
[build]
  publish = "dist"
  # env -i removes everything, then passes only what the build needs.
  # The two VITE_ names are public by design; names are [PENDING VS1/SA1].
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

`build:ci` = lint, typecheck, tests, boundary check, `vite build`, **secret scan of `dist/`**, all inside the empty environment. `scripts/assert-clean-env.mjs` fails the build if any variable other than the allowed list (`PATH`, `HOME`, `CI`, `NODE_ENV`, the two public Supabase values, and the few the shell adds such as `PWD`, `SHLVL`, `_`) is present, or if a name matches `ANTHROPIC|GITHUB|SECRET|TOKEN|KEY` (except the publishable key).

Gaps to be aware of (all **[U]**, test in the first build):
1. **The install step runs before the build command**, with the full environment. A dependency's `postinstall` could read secrets. Mitigations: `--ignore-scripts` above, a committed lockfile with `npm ci`, and `package*.json` on the deny list (already so in the console).
2. Netlify's own steps after the command (Functions bundling with esbuild) run outside `env -i`. They do not execute repo scripts, but check that no build plugin or `esbuild` config file is in the repo.
3. `env -i` drops `NODE_VERSION`-style helpers; if Node is found through a version manager the `PATH` pass-through covers it. If `HOME` is read-only, `npm` cache writes may fail; set `npm_config_cache` under `$TMPDIR`.
4. Test the control: temporarily add a fake `ANTHROPIC_TEST_FAKE=x` to the site env and confirm the build **fails at `assert-clean-env`**; add a planted `sk-ant-fake` string to a fixture and confirm the **dist scan** fails.

Scan patterns for `dist/` (from interview 04): `sk-ant-`, `github_pat_`, `ghp_`, `sb_secret_`, `service_role`, and the file name `agents.json`.

## Agent prompts live in the Functions bundle, never in `dist/` (D15)

The old plan wrote `dist/agents.json`, which anyone can download. Replace it:
- `scripts/build-agents.ts` writes **`netlify/functions/_generated/agents.json`** (git-ignored, outside `publish`).
- Functions import it (`import agents from './_generated/agents.json'`) so esbuild bundles it into the Function **[M]**; confirm with `netlify deploy --build` locally that it works without `included_files` **[U]**.
- The `dist/` scan fails on any file named `agents.json` and on any `.claude/agents` text.
- Honest limit: **the repo is public (D15), so `.claude/agents/*.md` is readable on GitHub anyway.** Bundling stops the site from *serving* the prompts and keeps the public client bundle free of owner-only code; it does not make the prompts secret. Do not put anything sensitive in an agent prompt.

## `netlify.toml`: headers (draft text)

Rule: **exactly one `Content-Security-Policy` per route.** Two enforced policies intersect, and when several Netlify header rules match one path their values for the same header name are **comma-joined [V: "multi-value headers are joined with commas"]**, which browsers read as two policies. So:
- The CSP lives in **one** `for = "/*"` rule only. No other rule may set `Content-Security-Policy`.
- No `<meta http-equiv="Content-Security-Policy">` in any HTML file (it would be a second policy). The CI check greps for it.
- Other rules (`/assets/*`, `/sw.js`, …) set only `Cache-Control` or `Content-Type`, so they never collide with the `/*` rule.
- `/*` also covers `/assets/*`, which matters: the **DuckDB worker takes its CSP from its own script response** **[M]**, so `connect-src 'self'` must be on the worker file too (interview 04, R7).
- Headers do not apply to Function responses [V], so `/api/*` JSON carries only what each Function sets.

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
| `frame-ancestors 'none'`, `base-uri`, `form-action`, `object-src 'none'` | Standard hardening | **[V]** (checker requires `frame-ancestors`) |

**What the `/*` rule does not give us:** a different CSP for `/agents`. That is intentional: the plan is to keep `connect-src 'self'` everywhere and reach Supabase through the same-site rewrite (next section). The fallback if the rewrite fails is described there.

**Open question [U]:** do header rules match the **request path** (`/clean`) or the rewritten `/index.html` when a `200` rewrite serves the page? With a single `/*` rule it does not matter. It matters for the fallback (separate CSP per route). Test it in the prototype.

## `netlify.toml`: redirects and the SPA catch-all (draft text)

Netlify processes redirect rules **top to bottom, first match wins [M]**. The catch-all must be last, and must never turn an `/api/*` or `/auth/v1/*` miss into an HTML 200 (which would make a broken Function look like success and would feed `index.html` to a JSON client).

```toml
# 1. Same-site Supabase Auth proxy (D15/D16 plan). Placeholder: real project ref goes here by the owner.
[[redirects]]
  from = "/auth/v1/*"
  to = "https://<PROJECT-REF>.supabase.co/auth/v1/:splat"
  status = 200
  force = true

# 2. API misses are real 404s, never HTML. Functions with a custom `path` are matched before redirects [M],
#    so this rule only fires for unknown /api/* paths. [U] verify with the route checks below.
[[redirects]]
  from = "/api/*"
  to = "/api-not-found"          # a tiny static JSON-ish file or a 404 page in public/
  status = 404
  force = true

# 3. SPA fallback: last rule, client routes only (/clean, /dashboard, /kit, /learn, /agents, /auth/callback ...)
[[redirects]]
  from = "/*"
  to = "/index.html"
  status = 200
```

- `force = true` on the first two makes them win even if a static file with that name exists. The SPA rule has no `force`, so real files (`/assets/*`, `/sw.js`, `/manifest.webmanifest`) are served as files **[M]**.
- A missing `/assets/x.js` must be a 404, not `index.html`: add `from = "/assets/*"`, `status = 404` before rule 3 if the test shows it falls through **[U]**.
- **Service worker side (hand to pwa-mobile-expert):** Workbox `navigateFallbackDenylist` must include `/^\/api\//` and `/^\/auth\//`, and the OAuth callback route must never be answered from the precache.
- `/auth/callback` (our own client route for the OAuth return, name pending SA1) is **not** under `/auth/v1/*`, so it falls through to the SPA rule correctly.

## Same-site `/auth/v1/*` rewrite to Supabase: prototype and test plan (D15, G1)

**Why.** `/agents` login and the optional accounts (D17) need the browser to call Supabase Auth. With `connect-src 'self'` that call is blocked, and a second CSP header would still be enforced as an intersection. D15 accepts a same-site rewrite **if tested**. If the rewrite works, the whole site keeps one strict CSP.

**Nothing below has been run.** All rewrite behaviour is **[M]/[U]**.

### Setup (owner steps; nothing touches production)

1. Create a **throwaway Netlify site** (Free plan, no repo link) and deploy a folder with only `index.html`, `callback.html` and a `_redirects`/`netlify.toml` containing the rewrite rule above. Use `netlify deploy --prod` from the CLI. This keeps prototype traffic and credits away from the real site.
2. Create a **test Supabase project** (not the real one), with email+password and the Google provider on. Put the throwaway site's URL in its Site URL and redirect allow-list.
3. In Google Cloud, create an OAuth client for the test project and register the redirect URI Google will actually receive (see T3: probably `https://<ref>.supabase.co/auth/v1/callback`).
4. Use a Google account that is a test user. Use a test email you control.

### Tests (run in this order; stop at the first hard failure)

| # | Test | Pass condition | What it proves |
|---|---|---|---|
| T1 | `curl -si https://<site>/auth/v1/health` and `/auth/v1/settings -H "apikey: <publishable>"` | `200`, Supabase JSON body, no HTML | The 200 proxy works at all, `:splat` and query strings pass |
| T2 | `POST /auth/v1/token?grant_type=password` with `apikey` header and JSON body, then `GET /auth/v1/user` with `Authorization: Bearer` | token returned, user returned; custom headers and bodies pass | Email + password login works through the rewrite |
| T3 | `curl -si "https://<site>/auth/v1/authorize?provider=google&redirect_to=https://<site>/callback.html"` | `302` (or `303`) **returned to the client as a redirect**, `Location` is `accounts.google.com/...`; **record the `redirect_uri` inside it**. | Whether a proxy rewrite passes a `3xx` through untouched, and **which host Supabase puts in `redirect_uri`** |
| T4 | Browser run (Playwright headed, owner completes Google consent once): `createClient(origin, publishableKey)` → `signInWithOAuth({provider:'google', options:{redirectTo}})` | Lands on `/callback.html`; the PKCE exchange `POST /auth/v1/token?grant_type=pkce` goes to **our origin** and succeeds; session in storage; no CSP violation in the console | **The Google OAuth redirect flow end to end through the 200 rewrite** |
| T5 | Page served with the final CSP (`connect-src 'self'`) during T2 and T4 | zero CSP violations; no request leaves our origin except top-level navigation to Google and back | CSP stays strict |
| T6 | Sign-up confirmation and forgot-password emails | links work; they point to the Supabase host (its API URL) and then redirect to our `redirect_to`; the new-password page can call `/auth/v1/user` same-origin | Email flows |
| T7 | Token check: decode the access token from T4 | `iss` is `https://<ref>.supabase.co/auth/v1` (not our origin), `aud` is `authenticated` | The Function's issuer/JWKS check from decisions.md still matches |
| T8 | Hammer `/auth/v1/token` with wrong passwords from two IPs | Does Supabase's per-IP rate limit see **our proxy's IP or the caller's**? Check for `X-Forwarded-For` handling | **Risk:** if Supabase sees one Netlify IP, all users share one rate-limit bucket and one attacker can lock everyone out |
| T9 | Large and slow cases: one long request, response over 6 MB (not expected) | note the proxy timeout and size behaviour | Free-plan proxy limits |

**Open questions the tests settle (all [U]):**
- **Does a `status = 200` proxy rewrite work for the Google OAuth redirect flow?** The expected mechanics **[M]**: the browser navigates to `<our origin>/auth/v1/authorize`, Netlify proxies it, Supabase answers `302` to Google, Netlify passes the `302` through, Google redirects back to Supabase's own `…supabase.co/auth/v1/callback` (the registered `redirect_uri`), and Supabase redirects to our `redirect_to`. Since PKCE keeps the verifier in browser storage on our origin and no cookie is needed, this should work. It breaks if: Netlify follows the redirect itself instead of passing it on; Supabase builds `redirect_uri` from the forwarded host (then register `https://<our site>/auth/v1/callback` in Google too, which also goes through the rewrite); or an auth cookie is set on the Supabase domain and is lost. T3 and T4 settle each of these.
- **`Set-Cookie` on proxied responses:** record whether any cookie appears in T3/T4.
- **Only `/auth/v1/*` is proxied.** The UI must not call `/rest/v1/profiles`. Role checks go through our own `/api/agents/*` Functions (decisions.md, D17), so no second rewrite is needed. If SA1 decides the browser must read `profiles`, a `/rest/v1/*` rewrite is needed and the same tests repeat for it.
- **Bandwidth:** every login call counts as proxied traffic on the Free plan's credits; negligible for one admin plus optional accounts, but watch it in the Netlify usage page.
- **Abuse surface:** the rewrite exposes Supabase Auth under our domain, as the public Supabase URL already does. Only 2 Netlify rate-limit rules exist on Free (both used), so rely on Supabase's own limits (T8 decides if that is enough).

**Decision rule.**
- T1, T2, T4, T5, T6, T7 all pass and T8 is acceptable: **adopt the rewrite**; keep the single `/*` CSP. Record the result in decisions.md (via the Orchestrator).
- Any of T3/T4 fails (OAuth cannot pass through the rewrite) but email+password passes: ship email+password through the rewrite and use the fallback only for Google, or drop to the fallback below.
- Otherwise: **fallback = separate CSP for the account routes.**

### Fallback: separate CSP for `/agents` (and account routes)

Because of D17 the account UI is not only on `/agents`. The fallback must keep Supabase out of the public pages, so every Supabase-calling route moves to its own entry (Ines's separate `agents.html` idea, widened to `/account`, `/auth/callback`).
`/*` can no longer carry the CSP, because Netlify cannot exclude a path from `/*` **[M]**; each group lists its own paths so that **no path matches two CSP rules**:

```toml
# PUBLIC routes: strict, connect-src 'self'
[[headers]]
  for = "/"
  [headers.values]
    Content-Security-Policy = "<public CSP as above>"
# ...repeat for /index.html, /clean, /dashboard, /kit, /learn, /assets/*, /sw.js, /registerSW.js, /manifest.webmanifest

# ACCOUNT routes only: same policy plus the Supabase origin in connect-src
[[headers]]
  for = "/agents"
  [headers.values]
    Content-Security-Policy = "<same, with connect-src 'self' https://<PROJECT-REF>.supabase.co>"
# ...repeat for /agents/*, /account, /account/*, /auth/callback
```

Costs: a long list that must be kept in step with the router (the one-CSP check below catches a route that gets none or two); Supabase's origin becomes reachable from those pages; and the headers-match-request-path question above must be answered first **[U]**. `/assets/*` keeps the public CSP, which is fine because a Worker uses its own script's CSP and the account pages load the same assets.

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

**Exactly one CSP per route.** `curl -I` follows HEAD; some Functions answer HEAD differently, so use GET headers with `-D -`. Run after every deploy and in the smoke step:

```bash
#!/usr/bin/env bash
# scripts/check-headers.sh <base-url>   (draft text; not yet run)
set -u; BASE="${1:?base url}"; FAIL=0
ROUTES="/ /index.html /clean /dashboard /kit /learn /agents /auth/callback /manifest.webmanifest /sw.js /registerSW.js"
ASSET=$(curl -s "$BASE/" | grep -o '/assets/[^"]*\.js' | head -1)   # one real hashed asset
for r in $ROUTES $ASSET; do
  H=$(curl -s -o /dev/null -D - "$BASE$r")
  N=$(printf '%s' "$H" | grep -ic '^content-security-policy:')
  RO=$(printf '%s' "$H" | grep -ic '^content-security-policy-report-only:')
  V=$(printf '%s' "$H" | grep -i '^content-security-policy:' | head -1)
  [ "$N" -eq 1 ] || { echo "FAIL $r: $N CSP headers"; FAIL=1; }
  [ "$RO" -eq 0 ] || { echo "FAIL $r: report-only CSP present"; FAIL=1; }
  case "$V" in *"connect-src 'self'"*) ;; *) echo "FAIL $r: connect-src not 'self'"; FAIL=1;; esac
  case "$V" in *,*) echo "FAIL $r: comma in CSP (two joined policies?)"; FAIL=1;; esac
done
# Cache and type checks
curl -sI "$BASE/sw.js"                | grep -qi '^cache-control:.*no-cache'          || { echo "FAIL sw.js cache"; FAIL=1; }
curl -sI "$BASE/registerSW.js"        | grep -qi '^cache-control:.*no-cache'          || { echo "FAIL registerSW.js cache"; FAIL=1; }
curl -sI "$BASE/manifest.webmanifest" | grep -qi '^content-type: application/manifest+json' || { echo "FAIL manifest type"; FAIL=1; }
curl -sI "$BASE$ASSET"                | grep -qi '^cache-control:.*immutable'         || { echo "FAIL asset immutable"; FAIL=1; }
# The SPA catch-all must not swallow API or auth paths: expect NOT text/html
for p in /api/insights /api/worldbank /api/agents/list /api/agents/chat /api/agents/jobs /api/agents/proposals /api/agents/approve /api/nope /auth/v1/health; do
  CT=$(curl -s -o /dev/null -w '%{content_type} %{http_code}' -X POST "$BASE$p" -H 'content-type: application/json' -d '{}')
  case "$CT" in text/html*) echo "FAIL $p returned HTML ($CT)"; FAIL=1;; esac
done
exit $FAIL
```

Pass conditions: each page route has exactly one CSP header that contains `connect-src 'self'`; `/api/*` and `/auth/v1/*` never return `text/html` (expect 401/403/400/405/404 JSON or Supabase JSON, never the app shell); unknown `/api/nope` is 404. Add the script to the post-deploy smoke test; add a unit check that greps the repo for `http-equiv="Content-Security-Policy"`.
The same check **before** deploy: a static test reads `netlify.toml` and fails if more than one `[[headers]]` rule that matches a path sets `Content-Security-Policy` (extend example 03's checker; meta-agent owns `knowledge/`).

## Repo layout (proposed)

```
/                      Vite app
├─ src/
│  ├─ app/             UI (routes: /, /clean, /dashboard, /kit, /learn, /agents, /auth/callback); app/api/ is the only fetch() code
│  ├─ engine/          worker: duckdb, sheetjs, profiler, score, recipe (ops → SQL / M), starschema
│  ├─ gen/             pure emitters (sql, m, dax, tableau, kit)
│  ├─ insights/        payload builder, validator, templates (en, vi)
│  ├─ charts/ · ui/ · locales/ (names follow ADR 0001)
├─ netlify/functions/
│  ├─ insights.mts · worldbank.mts
│  ├─ agents-list.mts · agents-chat.mts · agents-jobs.mts (background) · agents-proposals.mts · agents-approve.mts
│  ├─ _lib/            auth, paths, github, blobs, budget
│  └─ _generated/agents.json   built by scripts/build-agents.ts, git-ignored, bundled, never in dist/
├─ scripts/            build-agents.ts, assert-clean-env.mjs, check-boundaries.mjs, scan-secrets.mjs, check-headers.sh
├─ .claude/agents/*.md agent definitions (public repo; read at build)
├─ tests/ · docs/
└─ netlify.toml        build (empty env), headers, redirects. On the console deny list.
```

## Cost and abuse controls for public Functions

1. `config.rateLimit` (per domain + IP) on `/api/insights` and `/api/agents/chat`: Free allows **2 code-based rules** **[V]**. `/api/worldbank` gets a per-IP Blobs counter plus its 24 h cache; the other `/api/agents/*` routes are behind the Supabase `super_admin` check plus a Blobs counter.
2. Payload validation with zod and a 16 KB cap before any Claude call.
3. **Daily budgets in Blobs (D15):** store `budget`, keys `insights/<UTC date>` (100,000 tokens) and `agents/<UTC date>` (300,000 tokens), strong consistency, `onlyIfMatch` ETag loop. When exceeded: insights return `{fallback: true}` (templates); chat stops with a clear message.
4. **One Anthropic workspace** with a **$10 monthly spend limit** (D15; the owner sets it in the Anthropic Console). Key names **[PENDING VS1]**.
5. Bot friction (Turnstile-style) only if abuse appears. v1 relies on rate limits.

## Environments

| Context | Purpose | Secrets |
|---|---|---|
| Production (`main`) | Public app and Agent Console | Set secrets for the **Production context only** [V: contextual values exist on all plans]; Anthropic key(s) **[PENDING VS1]**, `GITHUB_TOKEN`, budgets |
| Deploy previews | **Off (D2).** Approve commits straight to `main`. | none |
| Branch deploys | Off (turn them off in the UI so nothing but `main` builds) | none |

## Owner-only steps (written for the owner)

1. Netlify: create the site from the GitHub repo, production branch `main`.
2. Site configuration → Build & deploy: **turn Deploy Previews off** and **Branch deploys off** (D2).
3. Site configuration → Environment variables: add each secret from the table once the names are final **[PENDING VS1]**, tick "Contains secret values", choose the **Production** context, never use a `VITE_` name.
4. Create the throwaway Netlify site and test Supabase project for the `/auth/v1/*` prototype (section above) and run T1-T9 with Nash.
5. In the Anthropic Console, set the $10 monthly limit on the one workspace (D15).

## Decisions

- Static Vite build + Functions under `/api/*`, plus a possible `/auth/v1/*` rewrite to Supabase (pending test). No server-side data processing.
- Netlify Blobs for rate and budget counters, the World Bank cache, agent jobs and proposals.
- **One CSP per route, `connect-src 'self'`**, so all third-party calls go through Functions. If the rewrite fails, a separate CSP for the account routes with a path list that never overlaps.
- Secrets live only in Netlify env vars. Because Free has no scopes, **the build runs in an empty environment**.
- Agent prompts are bundled into Functions, never into `dist/`.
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
- Redirects and rewrites, proxying to external URLs: https://docs.netlify.com/manage/routing/redirects/rewrites-proxies/
- Redirect rule order, `force`, splats: https://docs.netlify.com/manage/routing/redirects/overview/
- File-based build configuration (`NPM_FLAGS`, build command shell): https://docs.netlify.com/build/configure-builds/file-based-configuration/
- Supabase redirect URLs and Google login: https://supabase.com/docs/guides/auth/redirect-urls , https://supabase.com/docs/guides/auth/social-login/auth-google
