---
name: supabase-auth
description: "Mise's optional Supabase Auth accounts (D17): email+password sign up, log in, log out, forgot password, Continue with Google, PKCE sessions, redirect URLs, and the super_admin check every /api/agents/* Function runs on every request. Only the project URL and publishable key; never a secret or service-role key."
when_to_use: "Use when writing or reviewing login screens, supabase-js calls, redirect URL lists, the Google provider setup, JWT/JWKS verification in Functions, or anything about who may open /agents."
user-invocable: false
---

# Supabase Auth in Mise (D17)

Detail and sources: `knowledge/supabase-auth-engineer/` (read the NOT-FETCHED labels: some notes are
from memory until supabase.com can be fetched). Decisions: `docs/decisions.md` D15, D17.

## Fixed rules
- **Accounts are optional.** Upload, clean, dashboard, insights and Starter Kit never ask for a login.
  Login is offered, never required, and never blocks a core flow.
- **Supabase holds accounts only** (`auth.users`, `public.profiles`). No files, datasets, rows, recipes, dashboards or insights (D19).
- **Keys:** the browser and Functions use only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`
  (public by design). **Never** set `sb_secret_…`, `service_role`, `SUPABASE_JWT_SECRET` or the Google client
  secret in the repo, Netlify or the browser. The Google client secret lives only in the Supabase dashboard.
- **The role never comes from `user_metadata`** (the user edits it with `updateUser({ data })`) or from anything
  the browser sends. It comes from `public.profiles.role` (see `row-level-security`).

## Client (browser)
```ts
createClient(url, publishableKey, { auth: { flowType: 'pkce' } })  // default in supabase-js 2.120 is 'implicit'
```
| Flow | Call | Notes |
|---|---|---|
| Sign up | `auth.signUp({ email, password, options: { emailRedirectTo: origin + '/account/confirm' } })` | Confirm email on: no session until confirmed. Same "check your email" message for new and existing emails |
| Log in | `auth.signInWithPassword({ email, password })` | Branch on `error.code` (`invalid_credentials`, `email_not_confirmed`) |
| Google | `auth.signInWithOAuth({ provider: 'google', options: { redirectTo: origin + '/account/callback' } })` | No extra scopes; never store `provider_token` |
| Callback (`/account/callback?code=`) | `auth.exchangeCodeForSession(code)` (auto with `detectSessionInUrl`) | Same browser only; the SW must never cache the callback |
| Confirm (`/account/confirm?token_hash=…&type=email`) | on a tap: `auth.verifyOtp({ token_hash, type: 'email' })` | Email templates carry `token_hash`, not `ConfirmationURL` (docs/11 §2.4) |
| Forgot password | `auth.resetPasswordForEmail(email, { redirectTo: origin + '/account/reset' })` | Same reset wording for every outcome |
| Reset (`/account/reset?token_hash=…&type=recovery`) | `verifyOtp({ token_hash, type: 'recovery' })` → `PASSWORD_RECOVERY` → `auth.updateUser({ password })` | Secure password change may need a `nonce` |
| Log out | `auth.signOut({ scope: 'local' })` | Default is `global` (every device). The JWT stays valid until `exp` |

- **Account routes (docs/11 §2, Wren's names): `/account/callback`, `/account/confirm`, `/account/reset`**, same in path A and B.
  Redirect allow list = exactly these three `https://<site>/account/...` URLs, no wildcards; `http://localhost:5173/account/...`
  only in dev. The service worker never caches or falls back on `/account/*`, `/auth/v1/*` or `/rest/*` (T8).

## Functions: the check on every `/api/agents/*` request
1. POST/PUT/DELETE: `Origin` must equal the site URL (`URL` env), else 403.
2. `Authorization: Bearer <access token>` (never a cookie). Missing: 401.
3. `jose.jwtVerify(token, createRemoteJWKSet(<url>/auth/v1/.well-known/jwks.json), { algorithms: ['ES256'],
   issuer: '<url>/auth/v1', audience: 'authenticated' })`. Any failure: 401. Create the JWKS at module scope (cached).
4. `role === 'authenticated'` and `is_anonymous !== true`, else 401.
5. Role: **option A** read the caller's own `profiles` row with supabase-js (publishable key +
   `global.headers.Authorization = Bearer <token>`, RLS returns only their row); **option B** the `user_role` claim
   from the custom access token hook. VS2 picks one; record it in decisions.md. A lookup error fails closed.
6. `role !== 'super_admin'`: 403.
- **`auth.getClaims()` checks signature + exp only, not iss/aud** (proven in example 03). If you use it, check
  `iss` and `aud` yourself. `getSession()` is never an authorization check on the server.
- `/api/insights` and `/api/worldbank` stay anonymous (**D19**, owner-confirmed): only `/api/agents/*` requires login + `super_admin`.

## Done means
Example-style tests for every reject path: no token, expired, wrong `iss`, wrong `aud`, anon, anonymous user,
other key, `alg` none/HS256, `user_metadata.role`, ordinary user, bad Origin. Plus one accepted owner request.
