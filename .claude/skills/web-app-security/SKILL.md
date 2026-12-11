---
name: web-app-security
description: "Web application security for Mise: CSP, headers, Supabase JWT checks, CSRF, rate limiting, secrets never in the bundle."
when_to_use: "Use when reviewing or writing Functions, auth, headers, dependencies or anything touching secrets."
user-invocable: false
---

# Web application security

- **CSP (ADR 0003, docs/08 §5.4, §5.9):** exactly **one** CSP header per response, from non-overlapping
  `[[headers]]` rules; a `curl -I` check per route fails on zero or two. Base policy: `default-src 'self';
  script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; img-src 'self' data: blob:;
  style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`. No CDNs.
  - **`connect-src 'self'` on every page and on `/assets/*`** (the DuckDB worker takes its CSP from its script).
    The only same-origin paths that leave Netlify are `/api/*` (our Functions) and `/auth/v1/*` (the tested
    same-site rewrite to Supabase Auth, accounts only; D15).
  - **Fallback if the rewrite fails T2, T5 or T7:** `https://<ref>.supabase.co` is added to `connect-src` **only**
    on `/account/*` and `/agents/*` (their own HTML entries); the data pages `/`, `/clean`, `/dashboard`, `/kit`,
    `/learn` keep exactly `'self'` and load no supabase-js. Supabase on every page needs an owner decision.
  - `/agents`: `frame-ancestors 'none'` required; `require-trusted-types-for 'script'` recommended.
- Headers: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`,
  `Permissions-Policy` minimal, HSTS.
- **Auth for `/api/agents/*` (D1, D17):** on every request verify the Supabase JWT server-side against the JWKS
  (ES256 pinned, `iss`, `aud: authenticated`, `exp`; `auth.getClaims` alone skips `iss`/`aud`), then pin
  `sub === AGENTS_OWNER_USER_ID` and require `super_admin` from **`public.profiles.role`** (own row under RLS with the
  caller's token + publishable key, or the hook claim; VS2 decides). Never `user_metadata`; `app_metadata` is no
  longer the source (D17).
  No secret / service-role key anywhere, browser or Functions. The UI route is not a security boundary.
  Details: skills `supabase-auth`, `row-level-security`.
- **CSRF / origin:** POSTs require `Origin` = site URL and a bearer token (not cookies).
- **Only `/api/agents/*` requires login (D19).** `/api/insights` and `/api/worldbank` stay anonymous, protected by
  per-IP rate limits and the daily Blobs budgets.
- **Rate limits:** Free plan has 2 `config.rateLimit` rules: `/api/insights` and `/api/agents/chat`; Blobs counters
  per IP on `/api/worldbank` and per user on the other console routes.
- **Secrets (D15, docs/08 §5.10):** only in Netlify env vars marked secret; the Free plan has **no scopes**, so the
  build runs in an **empty environment** to keep them out. Names: `ANTHROPIC_INSIGHTS_KEY`, `ANTHROPIC_AGENT_KEY`,
  `GITHUB_TOKEN`. **Never set** `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, any Supabase secret/service-role key or
  JWT secret; build every client as `new Anthropic({ apiKey: requireEnv(...) })`. Never `VITE_*` for secrets. The
  build scans `dist/` for `sk-ant-`, `github_pat_`, `ghp_`, `sb_secret_`, `service_role`, `GOCSPX-` and `agents.json`.
  The repo is public. Rotate the PAT every 90 days.
- **Input validation:** zod on every Function input; size caps; no SSRF (whitelisted outbound hosts only).
- Dependencies: lockfile, `npm audit` in CI, minimal deps; SheetJS from the official CDN tarball.
- XSS: React escaping; never `dangerouslySetInnerHTML` with model output; render diffs as text.
