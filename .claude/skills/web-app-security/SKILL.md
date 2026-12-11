---
name: web-app-security
description: "Web application security for Mise: CSP, headers, Supabase JWT checks, CSRF, rate limiting, secrets never in the bundle."
when_to_use: "Use when reviewing or writing Functions, auth, headers, dependencies or anything touching secrets."
user-invocable: false
---

# Web application security

- **CSP** (netlify.toml): `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:;
  connect-src 'self' https://<project>.supabase.co; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline';
  frame-ancestors 'none'; base-uri 'self'; form-action 'self'`. No CDNs (self-host DuckDB, SheetJS).
- Headers: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`,
  `Permissions-Policy` minimal, HSTS.
- **Auth for `/api/agents/*` (D1, D17):** on every request verify the Supabase JWT server-side against the JWKS
  (ES256 pinned, `iss`, `aud: authenticated`, `exp`; `auth.getClaims` alone skips `iss`/`aud`), then require
  `super_admin` from `public.profiles.role` (own row under RLS, or the hook claim; VS2 decides). Never `user_metadata`.
  No secret / service-role key anywhere, browser or Functions. The UI route is not a security boundary.
  Details: skills `supabase-auth`, `row-level-security`.
- **CSRF / origin:** POSTs require `Origin` = site URL and a bearer token (not cookies).
- **Rate limits:** `config.rateLimit` (or Blobs counters) on `/api/insights`, `/api/worldbank`, `/api/agents/*`.
- **Secrets:** only in Netlify env vars (secret, Functions scope, production). Never `VITE_*`. CI
  scans `dist/` for key patterns. Rotate the PAT every 90 days.
- **Input validation:** zod on every Function input; size caps; no SSRF (whitelisted outbound hosts only).
- Dependencies: lockfile, `npm audit` in CI, minimal deps; SheetJS from the official CDN tarball.
- XSS: React escaping; never `dangerouslySetInnerHTML` with model output; render diffs as text.
