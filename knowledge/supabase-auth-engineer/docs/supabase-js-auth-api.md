# supabase-js auth API (signUp, sign-in, Google, reset, sign-out, token checks)

Retrieved **2026-12-11**.

**Where these facts come from:**
- **Fetched:** the official `@supabase/supabase-js` **2.120.0** package from npm (`@supabase/auth-js` 2.120.0
  inside it). The notes below come from its JSDoc in `dist/module/GoTrueClient.d.ts` and from its code
  (`GoTrueClient.js`, `supabase-js/dist/index.mjs`). Examples 03 and 01-02 exercise the behaviour.
- **Not fetched:** the reference pages
  https://supabase.com/docs/reference/javascript/initializing, `.../auth-signup`, `.../auth-signinwithpassword`,
  `.../auth-signinwithoauth`, `.../auth-resetpasswordforemail`, `.../auth-updateuser`,
  `.../auth-exchangecodeforsession`, `.../auth-signout`, `.../auth-getclaims`, `.../auth-getuser`.
  supabase.com was blocked from this session (HTTP 403 from the proxy, DNS failure in WebFetch). The JSDoc
  links to those pages and holds the same examples, so this is the closest official source available.
  Re-check the pages when the host is reachable.

## createClient
- `createClient(supabaseUrl, supabaseKey, options?)`. The JSDoc example uses `'your-publishable-key'`.
- **Defaults in 2.120.0 (from the code):** `auth: { autoRefreshToken: true, persistSession: true,
  detectSessionInUrl: true, flowType: 'implicit' }`. **The default flow is implicit.** Mise sets
  `flowType: 'pkce'` explicitly so tokens never travel in the URL fragment.
- **Request headers (from the code):** every request gets `apikey: <key>`. `Authorization: Bearer` carries the
  user's access token. With no session, it falls back to the key itself, unless `omitApiKeyAsBearer` is set and
  the key is a new-format `sb_publishable_…`/`sb_secret_…` key. Those "are not JWTs and must never be sent as a
  Bearer token". A `global.headers.Authorization` you pass yourself is kept as-is (example 03 uses this
  server-side to act as the caller).
- `accessToken: async () => token` option: when set, `supabase.auth.*` throws. It is meant for third-party auth.
- **Server-side (Functions):** use `auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }`.

## Sign up: `auth.signUp({ email, password, options })`
- `options.emailRedirectTo`: where the confirmation link lands. It must be in the project's redirect allow list.
- `options.data`: arbitrary user metadata, stored as `auth.users.raw_user_meta_data` = `user.user_metadata`.
  **Mise never reads a role from it.** The browser chooses it.
- **Confirm email ON** (the default): a `user` is returned and `session` is null. **OFF:** user + session.
- "PKCE … cannot be used when autoconfirm is enabled."
- **Existing confirmed user:** with both Confirm email and Confirm phone on, you get an **obfuscated fake user**.
  Otherwise you get the error `User already registered`. The UI must not reveal which emails exist, so show the
  same "check your email" message either way.

## Log in: `auth.signInWithPassword({ email, password })`
- The error does not distinguish "no account", "wrong password" or "social-only account". Branch on
  `error.code` (e.g. `invalid_credentials`, `email_not_confirmed`), not `error.message`.

## Continue with Google: `auth.signInWithOAuth({ provider: 'google', options: { redirectTo } })`
- Supports PKCE. It redirects to the provider and back. `redirectTo` defaults to the Site URL and must be in the
  allow list. The call returns `{ provider, url, flowId }` and doesn't redirect "immediately after invoking".
- `options.scopes` is space-separated. `provider_token` / `provider_refresh_token` are emitted **once**, after
  sign-in. **Mise asks for no extra Google scopes and never stores provider tokens.**

## PKCE callback: `auth.exchangeCodeForSession(code, { flowId? })`
- "Used when `flowType` is set to `pkce`". The code verifier is in the browser's storage, so the exchange must
  run in the **same browser** that started the flow. A missing verifier fails rather than trying another flow's
  verifier: "a mismatched verifier would consume the single-use code".
- With `detectSessionInUrl: true` the browser client exchanges `?code=` automatically on load.
- The callback page must not be served stale by the service worker (PW1, D16/D17).

## Forgot password: `auth.resetPasswordForEmail(email, { redirectTo })`, then `auth.updateUser({ password })`
- Step 1 only sends the email. Clicking the link brings the user back to `redirectTo` with a session, and a
  `PASSWORD_RECOVERY` event fires (`onAuthStateChange`). Step 2: prompt for the new password and call
  `updateUser({ password })`.
- **Secure password change** (project setting): if the session is older than 24 h, `updateUser({ password, nonce })`
  needs a nonce that was sent to the user.

## `auth.updateUser(attributes)`
- `data` maps to `raw_user_meta_data` and can be changed **by the user at any time**: proof that metadata is
  never an authorization source.
- An email change sends confirmation to both the old and the new address when Secure email change is on (default).

## Log out: `auth.signOut({ scope })`
- **The default scope is `'global'`** (every device). `'local'` = this session only, which is recommended for a
  "Sign out" button. `'others'` = all other sessions.
- The access token JWT **stays valid until it expires**. Sign-out revokes the refresh token only. So a Function
  that only verifies the JWT accepts a signed-out token until `exp`. Keep the JWT expiry short.
- With global scope offline, `signOut()` returns an error and keeps the user signed in. Fall back to `local`.

## Checking a token on the server
| Method | What it checks (2.120.0 code) | Network |
|---|---|---|
| `auth.getUser(jwt)` | Asks the Auth server: "authentic and can be used to base authorization rules on" | 1 call per request |
| `auth.getClaims(jwt)` | Asymmetric keys (ES256/RS256 with `kid`): **signature (WebCrypto) + `exp` only**. HS* or no `kid`: falls back to `getUser` | JWKS fetched, cached **10 min** (`JWKS_TTL`) |
| `auth.getSession()` | Nothing; reads storage. "insecure on the server" | none |

- **`getClaims` does NOT check `iss` or `aud`** (code read and proven in example 03). Mise's Functions therefore
  use `jose.jwtVerify` with `algorithms: ['ES256']`, `issuer: <url>/auth/v1` and `audience: 'authenticated'`,
  or check them after `getClaims`.
- `getClaims` takes `alg` from the token header. Pinning ES256 is our job.
- JWKS path (from the code): `<supabaseUrl>/auth/v1/.well-known/jwks.json`.

## Access-token claims (team note of 2026-12-10, `knowledge/security-privacy-expert/docs/github-pat-and-supabase-jwt.md`, source https://supabase.com/docs/guides/auth/jwt-fields)
`iss`, `aud` (`authenticated`|`anon`), `exp`, `iat`, `sub`, `role` (`anon`|`authenticated`|`service_role`),
`aal`, `session_id`, `email`, `phone`, `is_anonymous`; optional `app_metadata`, `user_metadata`, `amr`, `jti`, `nbf`.
That note still says "super_admin lives in `app_metadata.role`". **D17 replaced that:** the role lives in
`public.profiles.role`.
