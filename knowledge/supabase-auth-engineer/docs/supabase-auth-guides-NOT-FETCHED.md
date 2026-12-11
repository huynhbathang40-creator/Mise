# Supabase Auth guides: passwords, reset, sessions, redirect URLs, JWT signing keys, token hook, Google

Retrieved **2026-12-11**. **Status: NOT FETCHED.** supabase.com was blocked from this session (the proxy
returned HTTP 403 for `supabase.com`; WebFetch could not resolve the host). **Nothing below was read from
these pages on this date.** Each item is labelled:
- **[pkg]** confirmed by the supabase-js 2.120.0 package's own JSDoc or code (see `supabase-js-auth-api.md`);
- **[run]** proven by an example in `../examples/`;
- **[memory]** from the meta-agent's memory of these pages. **Unverified: re-check the page before relying on it.**

Official pages to fetch as soon as supabase.com is reachable (this note must then be rewritten from them):
| Topic | URL |
|---|---|
| Password-based auth (sign up, log in, reset) | https://supabase.com/docs/guides/auth/passwords |
| Sessions (access/refresh tokens, PKCE flow) | https://supabase.com/docs/guides/auth/sessions and https://supabase.com/docs/guides/auth/sessions/pkce-flow |
| Redirect URLs | https://supabase.com/docs/guides/auth/redirect-urls |
| JWTs | https://supabase.com/docs/guides/auth/jwts |
| JWT signing keys / JWKS | https://supabase.com/docs/guides/auth/signing-keys |
| API keys (publishable / secret) | https://supabase.com/docs/guides/api/api-keys |
| Custom access token hook | https://supabase.com/docs/guides/auth/auth-hooks/custom-access-token-hook |
| Login with Google | https://supabase.com/docs/guides/auth/social-login/auth-google |
| Managing user data (profiles + trigger) | https://supabase.com/docs/guides/auth/managing-user-data |
| Custom claims & RBAC | https://supabase.com/docs/guides/database/postgres/custom-claims-and-role-based-access-control-rbac |
| SMTP / email rate limits | https://supabase.com/docs/guides/auth/auth-smtp |

## Password auth and reset
- **[pkg]** Confirm email is on by default. `signUp` returns no session until the user confirms.
- **[pkg]** Reset = `resetPasswordForEmail(email, { redirectTo })` → link → `PASSWORD_RECOVERY` → `updateUser({ password })`.
- **[memory]** With PKCE, the email links carry `?code=`, which must be exchanged **in the same browser**. For
  links opened on another device, the guide shows changing the email templates to a `token_hash` link and
  calling `verifyOtp({ token_hash, type: 'recovery' | 'email' })` on the landing page. **[pkg]** `verifyOtp({ token_hash, type })` exists.
- **[memory]** Minimum password length and required characters are set in Auth → Providers → Email. Leaked-password
  protection may be limited to paid plans. Check the plan before promising it.
- **[memory] Owner question:** the built-in email sender is only for testing (very low hourly limit, possibly
  only to team addresses). Public sign-up and reset emails likely need **custom SMTP**, which is an outside email
  service. D17 does not say which. Raise it through the Orchestrator.

## Sessions
- **[pkg]** The access token is a JWT. Sign-out does not revoke it before `exp`. The refresh token is revoked.
- **[pkg]** supabase-js refreshes automatically (`autoRefreshToken`) and keeps the session in storage (browser: localStorage).
- **[memory]** The default access-token lifetime is 1 hour (configurable). Refresh tokens are single-use with
  rotation. Time-boxed sessions and inactivity timeouts may be paid-plan features.

## Redirect URLs
- **[pkg]** `redirectTo` / `emailRedirectTo` default to the **Site URL** and must be in the project's allowed list
  (Dashboard → Authentication → URL Configuration).
- **[memory]** Wildcards (`*`, `**`) are allowed but exact URLs are recommended in production. A `redirectTo` that
  is not allowed silently falls back to the Site URL. Mise list (settled in docs/11 §2, updated
  2026-12-11): Site URL `https://<site>/`, plus exactly `https://<site>/account/callback`, `/account/confirm` and
  `/account/reset`; `http://localhost:5173/account/...` only in dev.
  No Deploy Previews (D2), so no preview wildcards.

## JWTs, signing keys, JWKS
- **[pkg]** JWKS at `https://<ref>.supabase.co/auth/v1/.well-known/jwks.json`. supabase-js caches it for 10 min.
  ES256 and RS256 are verified locally; HS256 (legacy shared secret) needs a call to the Auth server.
- **[memory]** New projects use asymmetric signing keys (ECC P-256 / ES256 by default). Keys rotate (standby →
  current → previous → revoked). A verifier must accept every key in the JWKS by `kid` and re-fetch when a `kid` is
  unknown (jose's `createRemoteJWKSet` does this). **[run]** example 03.
- **[memory]** New API keys: `sb_publishable_…` (safe in the browser, RLS applies) and `sb_secret_…` (bypasses
  RLS, server only, like the legacy `service_role`). **[pkg]** both prefixes appear in the supabase-js code.
  **Mise never sets a secret key anywhere (D17).**

## Custom access token hook (role-check option B)
- **[memory]** A Postgres function (or HTTP endpoint) set in Dashboard → Authentication → Hooks. Input
  `{ user_id, claims, authentication_method }`, output `{ claims }`. Required claims must stay. It runs as
  `supabase_auth_admin`, which needs `execute` on the function, `select` on the tables it reads, and an RLS
  policy for that role. Revoke `execute` from `authenticated`, `anon`, `public`.
- **[run]** example 02: the hook adds `user_role` from `profiles`, ignores `user_metadata`, keeps `role =
  authenticated`, and only `supabase_auth_admin` can call it. A promotion appears only in the **next** token.
- **[pkg]** getClaims JSDoc: "The returned claims can be customized per project using the Custom Access Token Hook."

## Login with Google (Supabase side)
- **[memory]** Dashboard → Authentication → Providers → Google: enable it and paste the Google **client ID** and
  **client secret**. The Google secret lives only in the Supabase dashboard: never in the repo, Netlify or the browser.
- **[memory]** The redirect URI to register at Google is Supabase's callback:
  `https://<ref>.supabase.co/auth/v1/callback`. If VS1's same-site `/auth/v1/*` rewrite is adopted, check which
  callback host Supabase sends to Google (open question for VS1/SA1).
- See `google-oauth-client-NOT-FETCHED.md` for the Google Cloud side.
