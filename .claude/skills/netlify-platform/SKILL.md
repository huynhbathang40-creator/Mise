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
| Blobs | eventual consistency by default, `consistency: "strong"` opt-in; keys ≤ 600 B, metadata ≤ 2 KB; `onlyIfMatch`/`onlyIfNew` for safe writes |
| `config.rateLimit` | per-Function rate limit; Free plan: **2 rules per project**, per domain + IP, windowSize ≤ 180 s, enforcement can lag ~10 s. Use them on `/api/insights` and `/api/agents/chat`; other routes use Blobs counters (`knowledge/netlify-engineer/`) |
| `context.waitUntil` | finish logging after the response |

## Functions in Mise
`/api/insights` (sync, Haiku, rate-limited) · `/api/worldbank` (sync, whitelisted, cached 24 h) ·
`/api/agents/{list,chat,jobs,proposals,approve}` (Supabase `super_admin` only; chat is streaming,
jobs use a background Function).

## Rules
- Functions in `netlify/functions/*.mts` (modern `export default async (req, context)` + `export const config = { path, rateLimit }`).
- Secrets as env vars marked secret, **Functions scope, production context**: `ANTHROPIC_INSIGHTS_KEY`,
  `ANTHROPIC_AGENT_KEY`, `GITHUB_TOKEN`. Never `VITE_*`.
- `netlify.toml` headers: strict CSP (`default-src 'self'; script-src 'self' 'wasm-unsafe-eval';
  worker-src 'self' blob:; connect-src 'self' <supabase-url>; ...`), `X-Content-Type-Options`,
  `Referrer-Policy`, `Permissions-Policy`; long cache for hashed assets, no-cache for `sw.js`.
- SPA fallback redirect `/* /index.html 200` after the `/api/*` rules.
- Build command runs tests + secret scan + `scripts/build-agents.ts`; a failed build never publishes.
- Rollback = Netlify instant rollback to the previous production deploy.
