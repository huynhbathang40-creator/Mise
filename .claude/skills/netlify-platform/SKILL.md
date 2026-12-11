---
name: netlify-platform
description: "Netlify for Mise on the Free plan: static deploy, Functions (sync, streaming, background), Blobs, env vars, headers/CSP, rate limits."
when_to_use: "Use when writing netlify.toml, a Function, Blobs code, environment variables, headers or deploy settings."
user-invocable: false
---

# Netlify platform (docs/07)

Fixed: static site + Functions only for Claude, GitHub and the World Bank proxy; **Free plan (D10)**;
**Deploy Previews off (D2)**; production deploys from pushes to `main`.

| Thing | Limit / fact |
|---|---|
| Sync Function | 60 s, 6 MB buffered payload |
| Streaming Function | 60 s, 20 MB streamed |
| Background Function (`-background` suffix) | 15 min, returns 202, retried after 1 then 2 min on error |
| Scheduled Function | 30 s |
| Blobs | eventual consistency by default, `consistency: "strong"` opt-in; **store name ≤ 64 B with no `/` or `:`** (so `budget/insights/<date>` = store `budget`, key `insights/<date>`); keys ≤ 600 B, metadata ≤ 2 KB; every write replaces metadata; `onlyIfMatch`/`onlyIfNew` for safe writes |
| Env vars | **Free plan has no scopes:** every variable is visible to the build too. Secrets are kept out only by the **empty-environment build** |
| `config.rateLimit` | per-Function rate limit; Free plan: **2 rules per project**, per domain + IP, windowSize ≤ 180 s, enforcement can lag ~10 s. Use them on `/api/insights` and `/api/agents/chat`; other routes use Blobs counters (`knowledge/netlify-engineer/`) |
| `context.waitUntil` | finish logging after the response |

## Functions in Mise
`/api/insights` (sync, Haiku, anonymous, rate-limited) · `/api/worldbank` (sync, anonymous, whitelisted, cached 24 h) ·
`/api/agents/{list,chat,jobs,proposals,approve}` (Supabase `super_admin` only; chat is streaming,
jobs use a background Function).

## Rules
- Functions in `netlify/functions/*.mts` (modern `export default async (req, context)` + `export const config = { path, rateLimit }`).
- Secrets as env vars marked "Contains secret values": `ANTHROPIC_INSIGHTS_KEY`, `ANTHROPIC_AGENT_KEY`, `GITHUB_TOKEN`
  (D15, docs/08 §5.10). **Never set** `ANTHROPIC_API_KEY`, any Supabase secret/service-role key or JWT secret.
  Never `VITE_*` for secrets; the only public build values are `VITE_SUPABASE_URL` and
  `VITE_SUPABASE_PUBLISHABLE_KEY`.
- **Empty-environment build (interview 04 R1, docs/07):** the build command runs under `env -i` with only `PATH`,
  `HOME`, `CI`, `NODE_ENV` and the two public Supabase values; `scripts/assert-clean-env.mjs` fails the build
  otherwise. If `env -i` is ever lost, `npm test` can read every secret.
- Headers: **exactly one CSP per response** from non-overlapping `[[headers]]` rules, `connect-src 'self'`
  everywhere incl. `/assets/*` (ADR 0003; the Supabase origin only on `/account/*` and `/agents/*` in the fallback),
  `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`; long cache for hashed assets, no-cache for `sw.js`.
- Redirect order (docs/07, path A): exact `/auth/v1/<endpoint>` proxies (200, force) → `/auth/v1/*` 404 guard →
  [optional exact `/rest/v1/rpc/delete_my_account`] → **`/rest/*` 404 guard, always on** → `/api/*` 404 →
  `/agents`, `/agents/*` → `/agents.html` 200 → `/* /index.html 200` last. Proxies only to `<ref>.supabase.co`
  with the same path; no `/rest/` wildcard or `:splat`. Static check: `knowledge/netlify-engineer/examples/03`.
- Build command runs tests + boundary check + secret scan + `scripts/build-agents.ts` (writes
  `netlify/functions/_generated/agents.json`, never `dist/`; ADR 0004); a failed build never publishes.
- Rollback = Netlify instant rollback to the previous production deploy.
