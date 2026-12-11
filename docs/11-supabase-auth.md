# 11: Supabase Auth: optional accounts, `profiles` role, and the console role check

Task **SA1** (Wave 2), owner: `supabase-auth-engineer` (Tam). Status: **§4 (the role check) is settled** by
`security-privacy-expert` in VS2 ([08 §5.3](08-agent-console-security.md)) and recorded in
[decisions.md](decisions.md); §6 (account deletion) is **approved with conditions** (08 §5.15). The rest is a
proposal for review by `qa-engineer` (QA1 owns §7) and `software-architect` (ADR 0008). Date: 2026-12-11
(updated after VS2 and D19). [decisions.md](decisions.md) overrides this file (D15, D17, D19 above all).

**Scope set by D19 (owner-confirmed):** only the Agent Console Functions (`/api/agents/*`) require a Supabase
login and `super_admin`. `/api/insights` and `/api/worldbank` **stay anonymous** (per-IP rate limits and the daily
Blobs budgets, D15); they run none of §4, ignore an `Authorization` header if one arrives and never log it, and
the browser wrapper never attaches the Supabase token to them (08 §5.13). **Supabase stores account data only:**
`auth.users` and `public.profiles`. Never files, datasets, rows, recipes, dashboards or insights.

Inputs: D15, D17, D19; [build-plan.md](build-plan.md); [08 §5.2–5.6, §5.10, §5.13, §5.15](08-agent-console-security.md);
[ADR 0003](adr/0003-agents-entry-and-csp.md); [ux/02-optional-accounts.md](ux/02-optional-accounts.md);
[ux/copy-en-vi.md §5](ux/copy-en-vi.md); [06 "Supabase Auth on public pages"](06-pwa-installability.md);
`knowledge/supabase-auth-engineer/` (all notes and examples).

**Nothing here is built or applied.** The SQL is text for a future `supabase/migrations/` file. Applying it, and
every dashboard setting, is an **owner step** (§8). No agent connects to the live project.

## How to read the evidence labels

supabase.com and developers.google.com were **blocked from this session** (as in the knowledge notes
`supabase-auth-guides-NOT-FETCHED.md` and `google-oauth-client-NOT-FETCHED.md`). So every statement carries one
label:

| Label | Meaning |
|---|---|
| **[run]** | Proven today by a test that runs and passes: knowledge examples 01–03 (PGlite = real Postgres 17; `jose` + supabase-js against a local mock project), or the SA1 scratch test for §6 (15 checks incl. 3 planted mistakes caught; re-run after adding `volatile`) |
| **[pkg]** | Read today in the official `@supabase/supabase-js` / `@supabase/auth-js` **2.120.0** package (JSDoc, types, code) |
| **[unverified]** | From memory of Supabase / Google docs. **Do not rely on it** until the linked page is fetched or a test on a real (development) project confirms it. QA1/owner checks are listed in §7 and §8 |

---

## 1. `public.profiles`: schema, RLS, triggers, promotion

### 1.1 The contract

- One row per `auth.users` row: `id`, `role` (`'user'` default, or `'super_admin'`), `created_at`, `updated_at`.
  **Nothing else.** No email copy, no name, no avatar, no user data (D19: Supabase holds account data only).
- **Read:** a signed-in person reads only their own row. **Write:** nobody through the API. No insert, update or
  delete grant or policy for `anon` or `authenticated`.
- **Role:** always `'user'` at sign-up. The sign-up trigger inserts only `id` and **never reads
  `raw_user_meta_data`** (= `user_metadata`, which the browser chooses at `signUp({ options: { data } })`, Google
  fills at OAuth sign-up, and the user can change any time with `updateUser({ data })` [pkg]).
- **Promotion:** only the owner, by SQL in the Supabase SQL editor (or the Table editor), running as `postgres`.

Four locks, each enough on its own (matches 08 §5.2):
1. sign-up trigger ignores metadata [run, ex. 02: four hostile sign-ups incl. Google profile data → `user`];
2. grants: only `select` for `authenticated`; insert/update/delete → `42501` [run, ex. 01];
3. RLS: own row only; another user's id → **0 rows, no error** [run, ex. 01];
4. guard trigger: a role change by anyone but `postgres`/`supabase_admin` raises `42501`, even if a later
   migration grants UPDATE by mistake [run, ex. 01 plants that mistake].

Plus, in the Functions: the role is read from this table (the caller's own row under RLS, option A, settled in
§4) and `sub` must equal `AGENTS_OWNER_USER_ID`.

### 1.2 Proposed `supabase/migrations/0001_profiles.sql`

> **File:** [`supabase/migrations/0001_profiles.sql`](../supabase/migrations/0001_profiles.sql) (step 11, wrapped in
> `begin; … commit;`). Run it once in the Supabase SQL Editor before anyone signs up.

This is `knowledge/supabase-auth-engineer/examples/sql/001_profiles.sql` (proven by examples 01 and 02 on
2026-12-11 [run]) with comments trimmed. It differs from the 08 §5.2 sketch in two ways: the guard raises with
`errcode = '42501'` (so a client sees a normal "permission denied"), and the guard keeps `updated_at` current.

```sql
-- 0001_profiles.sql  (Mise, D17)  -- apply as the owner; never with an agent
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role text not null default 'user' check (role in ('user', 'super_admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- Supabase grants everything on new public tables to anon/authenticated by default [unverified]:
-- take it all away, then allow reading only.
revoke all on table public.profiles from public, anon, authenticated;
grant select on table public.profiles to authenticated;

create policy "Users read their own profile"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = id);
-- No INSERT / UPDATE / DELETE policy or grant: users cannot write profiles at all.

-- Defence in depth: even if a later migration grants UPDATE, only the owner can change a role.
create function public.guard_profile_role() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user not in ('postgres', 'supabase_admin') then
    if tg_op = 'INSERT' and new.role <> 'user' then
      raise exception 'new profiles always start as user' using errcode = '42501';
    elsif tg_op = 'UPDATE' and new.role is distinct from old.role then
      raise exception 'only the project owner can change a role' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'UPDATE' then
    new.updated_at := now();
  end if;
  return new;
end $$;

create trigger guard_profile_role
  before insert or update on public.profiles
  for each row execute function public.guard_profile_role();

-- Sign-up trigger: every new auth user gets a profile with the DEFAULT role.
-- Reads nothing from raw_user_meta_data. security definer because the Auth server's DB role has no
-- grant on public.profiles; search_path = '' so every name is schema-qualified.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id) values (new.id);
  return new;
end $$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
```

Review notes:
- `handle_new_user` is the **only** `security definer` function in v1 (plus `delete_my_account` if the owner
  accepts Q3, §6). The guard trigger does **not** protect against a bad definer function (inside it `current_user` is
  `postgres`) [run: the mutation "trigger copies `raw_user_meta_data->>'role'`" produced `super_admin` profiles].
  Every future definer function needs a line-by-line review by Vera.
- If the trigger fails, the `auth.users` insert fails too, so sign-up shows a generic database error rather than
  creating a user without a profile [unverified: Supabase's wording]. That is the safe direction.
- **No custom access token hook in v1** (VS2 rejected option B, §4.2). Knowledge `sql/002` stays a tested
  reference only; it is not a migration.
- **Still to confirm on a real development project** (08 §5.2 asked; [unverified]): that triggers on `auth.users`
  are allowed on hosted Supabase today; that GoTrue's insert fires the trigger; that the SQL editor and Table
  editor run as `postgres` or `supabase_admin`; that the default grants are as assumed. Owner runs the checks in
  §8 step 4; QA1 records the results.
- `public` must hold **no other table without RLS**: the publishable key reaches every exposed table. Check in §8.

### 1.3 Promoting the owner (once, by SQL)

> **File:** [`supabase/manual/promote_super_admin.sql`](../supabase/manual/promote_super_admin.sql): set your email,
> run it; it refuses an unknown email or a second `super_admin` and prints the uuid for `AGENTS_OWNER_USER_ID`.

After the owner's first sign-in (recommended: **Continue with Google** with Google 2-Step on, no password; 08 §5.6):

```sql
-- Supabase dashboard → SQL editor (runs as postgres). Find your id first:
select id, email, created_at from auth.users order by created_at;
-- Then promote exactly that id:
update public.profiles set role = 'super_admin' where id = '<your uuid>';
-- Check: exactly one super_admin, and it is you.
select p.id, u.email, p.role from public.profiles p join auth.users u on u.id = p.id where p.role <> 'user';
```

Then set Netlify env var `AGENTS_OWNER_USER_ID` to the same uuid (§4). Until it is set (or if it is not a
UUID), every console Function answers **503** for everyone (fail closed). Demotion is the same `update` with
`'user'`; with option A (settled) it takes effect on the next request.

---

## 2. Email and password flows (browser)

### 2.1 Client

```ts
// src/app/api/auth.ts (the only module that imports supabase-js; ADR 0001/0003)
createClient(baseUrl, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, {
  auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true, autoRefreshToken: true },
});
// baseUrl = location.origin with the tested /auth/v1/* rewrite (ADR 0003 path A),
//         = import.meta.env.VITE_SUPABASE_URL without it (path B, only inside /account and /agents entries).
```

- `flowType: 'pkce'` **must be set**: the 2.120.0 default is `'implicit'` (tokens in the URL fragment) [pkg].
- Only the project URL and the **publishable** key exist in the browser (D17). `appendPkceFlowIdToRedirects` stays
  **off**: the package warns it appends a parameter that breaks exact allow-list entries, so the redirect would
  silently fall back to the Site URL [pkg]. One flow runs at a time, so the flow id is not needed.
- **Never send `options.data` in `signUp` or `data` in `updateUser`.** Lint rule + unit test on the wrapper
  (08 §5.4 control 2). Nothing in Mise reads metadata, and it is a place a hostile script could stash file content.

### 2.2 Routes (settled in VS2, 08 §5.5)

The account routes are **`/account/callback`, `/account/confirm` and `/account/reset`** (Wren's names), the
same under ADR 0003 path A and path B (`account.html`). They keep app routes out of the `/auth/v1/*` proxy prefix,
and they are the only three entries on the redirect allow list (§3.3) in both paths. Routing follows them: PW1
(`navigateFallbackDenylist` and never-cache rules), 08 §5.5, frontend.

### 2.3 Flows

| Flow | Call | Notes |
|---|---|---|
| **Sign up** | `auth.signUp({ email, password, options: { emailRedirectTo: origin + '/account/confirm' } })` | Confirm email **on**: returns `user`, `session = null` [pkg]. Show S4 "Check your email" for every outcome |
| Anti-enumeration | (setting) | An existing confirmed email gets an **obfuscated fake user only when both "Confirm email" and "Confirm phone" are on** (even with the phone provider disabled); otherwise the API returns `User already registered` [pkg JSDoc]. The UI hides it either way, but a script calling the API directly would see it. **Owner: turn both on** (§8) |
| **Resend confirmation** | `auth.resend({ type: 'signup', email })` | [pkg]. Map `over_email_send_rate_limit` to "Wait a minute" |
| **Confirm (link)** | `/account/confirm?token_hash=…&type=email` → on a tap, `auth.verifyOtp({ token_hash, type: 'email' })` | See §2.4. `type` `signup` is deprecated for `verifyOtp`; use `email` [pkg] |
| **Log in** | `auth.signInWithPassword({ email, password })` | Branch on `error.code`: `invalid_credentials` → one message for wrong email or password; `email_not_confirmed` → S5 [pkg codes]. Whether `email_not_confirmed` is returned before the password is checked: [unverified], QA1 test N25 |
| **Forgot password** | `auth.resetPasswordForEmail(email, { redirectTo: origin + '/account/reset' })` | Always S4 reset wording |
| **Reset (link)** | `/account/reset?token_hash=…&type=recovery` → after the new password is typed: `verifyOtp({ token_hash, type: 'recovery' })` → `PASSWORD_RECOVERY` event [pkg code] → `updateUser({ password })` | Errors: `otp_expired` → "This reset link no longer works"; `same_password`, `weak_password` [pkg codes] |
| After reset | `auth.signOut({ scope: 'others' })` | Recommended: ends other devices' sessions, so the copy "Other devices were signed out" is true only when this call succeeds. Whether Supabase already does this on a password change: [unverified] |
| **Log out** | `auth.signOut({ scope: 'local' })` | Default scope is **`global`** (every device) [pkg]. A "Sign out" button means this device. If a `global` call fails offline, fall back to `local` [pkg] |
| Session | `onAuthStateChange` | Stored in localStorage; refreshed automatically [pkg]. Offline: show signed-in from local state; refresh waits (06) |

**Sign-out does not revoke the access token.** It revokes the refresh token; the JWT stays valid until `exp`
[pkg]. A Function that only verifies the JWT accepts a signed-out token until then. That is a residual risk for
`/api/agents/*` (§4.5).

### 2.4 Email links: `token_hash` links plus a 6-digit code (the PKCE same-browser problem)

With PKCE, the default email link (`{{ .ConfirmationURL }}`) goes through Supabase's `/auth/v1/verify` and comes
back with `?code=`. That code can be exchanged **only in the browser that started the flow** (the verifier is in
its localStorage) [pkg]. It fails when:
- the link is opened on another device (the copy promises "you'll be signed in there": that would be false);
- on iPhone, the link opens in Safari, while the flow started in the installed PWA, which has its own storage
  (08 §5.5, 06) [unverified on current iOS];
- a corporate mail scanner opens the link first and uses up the one-time token [unverified, common report].

**Proposal (needs the owner's template change, §5.3):**
1. **Links carry `token_hash`, not `ConfirmationURL`:** `{{ .SiteURL }}/account/confirm?token_hash={{ .TokenHash }}&type=email`
   and `{{ .SiteURL }}/account/reset?token_hash={{ .TokenHash }}&type=recovery`. The landing page calls
   `verifyOtp({ token_hash, type })`, which needs no verifier, so it works on **any device** [pkg: `VerifyTokenHashParams`;
   the JSDoc points to "TokenHash … in the email templates"]. That it works for a sign-up started with PKCE:
   [unverified], test N27.
2. **The page verifies only after a tap** ("Confirm my email"; on reset, the "Save password" tap), never on load.
   A scanner that fetches the URL, or even runs its JS, does not use up the token. The page reads `token_hash`
   and `type` once, then removes them from the URL with `history.replaceState`. It accepts only `type=email`
   on `/account/confirm` and only `type=recovery` on `/account/reset`.
3. **The same email also shows the code** `{{ .Token }}` ("Or type this code in Mise: 123456"). The
   installed iOS PWA offers "Enter the code" next to "Check your email":
   `verifyOtp({ email, token, type: 'email' })` for confirmation, `verifyOtp({ email, token, type: 'recovery' })`
   for reset (fires `PASSWORD_RECOVERY`) [pkg]. Code length (6 by default) and expiry are project settings
   [unverified]; the UI must not hard-code "6".
4. **The typed code is a password-equivalent for reset** (08 §5.5). Anyone who knows the email and guesses the
   code gets a session and can set a new password. *Attack path:* script `verifyOtp({ email, token, type:
   'recovery' })` with every code. Defences, none of them in our code: Supabase's per-IP verify rate limit,
   which **must survive the `/auth/v1/*` proxy** (limits apply to the real client, not Netlify's egress IPs) and
   **must ignore a forged `X-Forwarded-For` / `X-Real-IP`** that the client changes on every request (rewrite
   test T7(a) and T7(b); either failing means path B); OTP expiry ≤ 1 h (§2.5); a longer code (8 digits) if the
   dashboard allows it [unverified]. QA1 records Supabase's behaviour in **N34** (§7).

This resolves the 08 §5.5 flag for PW1/UX1: email confirmation and reset work in the installed app (code), in
Safari (link), and on another device (link). Only **Google** still depends on the same browser (§3.5).

### 2.5 Owner questions on settings (all paths in the dashboard: Authentication → Providers → Email, or
Authentication → Settings; exact labels [unverified])

| Setting | Proposal | Why |
|---|---|---|
| Confirm email | **On** | Otherwise anyone creates accounts on addresses they do not own; also PKCE "cannot be used when autoconfirm is enabled" [pkg] |
| Confirm phone | **On** (phone provider stays disabled) | Needed for the obfuscated-user response (anti-enumeration) [pkg] |
| Minimum password length | **10** (owner choice; Supabase's floor is 6 [unverified]) | No composition rules (UX S3, WCAG 3.3.8). The UI shows `{min}` from config, not a literal |
| Leaked-password protection | On **if the plan allows** [unverified: may be paid-only] | Error `weak_password` with reason `pwned` exists in the package [pkg] |
| Secure password change | Off for v1 | When on, `updateUser({ password })` on a session older than 24 h needs `reauthenticate()` + nonce [pkg]. The reset flow is always fresh, so it matters only for a later "change password" screen |
| Secure email change | On (default) [pkg JSDoc] | No email-change screen in v1 anyway |
| Anonymous sign-ins | **Off** | Functions also reject `is_anonymous` (§4) |
| Manual identity linking | **Off** | Not needed (§3.4) |
| Phone, other providers | Off | Only email and Google (D17) |
| Access-token (JWT) expiry | **900 s** (recommended by VS2, 08 §5.3; still the owner's call, Q6) | Shortens the read-only window for a signed-out token (§4.5) and any stolen-token window; costs a refresh every 15 min while the app is open |
| Email OTP expiry | 3600 s or less [unverified default] | Links "expire after a short time" (copy); also bounds code guessing (§2.4 item 4) |
| Email OTP length | Longest the dashboard allows (8 if offered) [unverified setting] | Fewer guesses succeed within the rate limit (N34) |
| Allow new users to sign up | On, unless the owner picks UX O1 option B | O1 is open in ux/02 |

---

## 3. Continue with Google

### 3.1 Browser

```ts
auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + '/account/callback' } })
```

No `scopes` (Supabase asks for the basic ones), never `queryParams` with `access_type: 'offline'`, and
`provider_token` / `provider_refresh_token` are **never stored** (they are emitted once after sign-in) [pkg].
The button runs JS (not a `<form>` submit; 08 §5.5 on `form-action`). `/account/callback` lets
`detectSessionInUrl` exchange `?code=` (`POST /auth/v1/token?grant_type=pkce`) [pkg], then routes to the saved
`returnTo`, which must be an app path from an allow list (UX S9). Errors come back as query parameters such as
`error=access_denied` [unverified] → UX "cancelled" state.

### 3.2 Owner steps: Google Cloud (all [unverified] until developers.google.com is fetched)

1. Google Cloud console → a project for Mise → **OAuth consent screen**: app name "Mise", support email, privacy
   link (UX O3), **External** user type, scopes **only** `openid`, `email`, `profile`. Basic scopes should not
   need Google verification.
2. Publish the consent screen (**In production**). In **Testing** status only listed test users can sign in.
3. **Credentials → Create OAuth client ID → Web application.**
4. **Authorized redirect URIs:** exactly `https://<ref>.supabase.co/auth/v1/callback`. Nothing else. Must match
   exactly (scheme, host, path, no trailing slash), or Google shows `redirect_uri_mismatch`.
5. **Authorized JavaScript origins:** leave empty, or only `https://<site>`. Mise uses no Google script (no One Tap,
   no GIS), so none is needed.
6. Copy the **client ID** and **client secret**. The secret goes **only** into the Supabase dashboard (next step).
   Never in the repo, Netlify, a `VITE_` variable, a chat message or a commit. The build's secret scan already
   looks for `GOCSPX-` (08 §5.10).

### 3.3 Owner steps: Supabase

1. Authentication → Providers → **Google**: enable, paste client ID and secret, save.
2. Authentication → URL Configuration:
   - **Site URL:** `https://<site>` (the production origin, no path).
   - **Redirect URLs, exact entries only, no wildcards:**
     - `https://<site>/account/callback` (Google return)
     - `https://<site>/account/confirm` (sign-up `emailRedirectTo`; used only if a template still uses `ConfirmationURL`)
     - `https://<site>/account/reset` (reset `redirectTo`)
   - **No** `**`, no `*.netlify.app` wildcard (Deploy Previews are off, D2), **no localhost** in production.
     Local development uses a **separate Supabase development project** whose allow list holds
     `http://localhost:5173/account/callback` (and `/confirm`, `/reset`).
   - A `redirectTo` that is not on the list silently falls back to the Site URL [pkg JSDoc, "falls back to your
     Site URL"]. A Site URL landing therefore means "allow list mismatch"; the home page must ignore any `?code=`.
3. Keep the Supabase-hosted callback; do not add a custom domain (paid add-on [unverified]).

### 3.4 The `/auth/v1/*` rewrite and the Google redirect URI (meta-agent's open question)

**Answer, as far as can be known without the Supabase docs ([unverified], proven only by rewrite test T3/T4):**
- With ADR 0003 path A, the browser's **first** hop is `https://<site>/auth/v1/authorize?provider=google…` (our
  origin, proxied). Supabase answers `302` to Google with `redirect_uri=https://<ref>.supabase.co/auth/v1/callback`.
  Supabase builds that from its **own configured API URL**, not from the request's `Host`, so the proxy does not
  change it. **The Google redirect URI stays `https://<ref>.supabase.co/auth/v1/callback`** in both paths.
- Google then sends the browser **directly to supabase.co** (a top-level navigation, not through our proxy, not
  governed by `connect-src`). Supabase checks `redirect_to` against the allow list and redirects to
  `https://<site>/account/callback?code=…`. The code exchange (`POST /auth/v1/token?grant_type=pkce`) goes
  through our proxy again.
- That split (authorize via the proxy, callback direct) works only if Supabase keeps the OAuth state server-side
  or in the signed `state` parameter, **not in a cookie set on the proxied response** (that cookie would be on
  our host and not sent to supabase.co). My memory says the state is a signed parameter plus a DB `flow_state`
  row keyed by the PKCE challenge, which would work. **Unverified: T4 decides.** If T4 fails with
  `bad_oauth_state` (an error code that exists in the package [pkg]), path A fails for Google and ADR 0003 path B
  applies (the `/account` entry calls `https://<ref>.supabase.co` directly).
- Registering `https://<site>/auth/v1/callback` at Google instead **would not help**: Supabase would still send
  its own URL as `redirect_uri`, and Google requires an exact match. Changing that needs Supabase's custom-domain
  feature (paid [unverified]).
- Tokens minted via the proxy keep `iss = https://<ref>.supabase.co/auth/v1` [unverified, T3]. The Functions pin
  that value from `VITE_SUPABASE_URL`, never from `location.origin`.

### 3.5 Account linking with an existing email account

- **Default behaviour [unverified]:** Supabase links identities **automatically** when the provider email is
  verified and equals an existing user's email. Google emails are verified. So a person who signed up with
  email + password and later taps Continue with Google gets the **same user id**, the same `profiles` row and
  role. The owner's pinned id does not change.
- Proposal: keep automatic linking; **manual linking off** (`linkIdentity` / `unlinkIdentity` need "Enable Manual
  Linking" [pkg]); no "link Google" screen in v1. Then UX's `account.google.exists` state should rarely or never
  appear. Keep the copy as a fallback for an `identity_already_exists` / `email_exists` error [pkg codes].
- Reverse case: a Google-only user who tries email sign-up gets the obfuscated "check your email" result (§2.3).
  To add a password they use **Forgot password** [unverified that recovery works for a Google-only user].
- **Pre-account-takeover risk (must test before email sign-up goes live, N22):** an attacker signs up
  `victim@gmail.com` with the attacker's password and never confirms. The victim later uses Google. If Supabase
  links into the unconfirmed user and keeps the attacker's password, the attacker can now log in. I expect
  Supabase to refuse linking into an unconfirmed identity or to drop the password [unverified]. If the test fails,
  launch with Google only until it is fixed (owner question Q4 already offers that).
- iOS installed PWA: Google sign-in leaves the app and may return in Safari, where the verifier is missing (06).
  UX S9's "Signed in. You can return to the Mise app." handles the Safari case only if the exchange succeeded
  there. It cannot succeed there when the flow started in the PWA. Plan: in the installed iOS app, show "Open in
  Safari to use Google" and offer email + code (§2.4), until T11 proves otherwise [unverified].

---

## 4. The role check in every `/api/agents/*` Function

### 4.1 Order (settled in VS2; every request, every console Function: list, chat, jobs incl. polls and cancel, proposals, approve)

**Settled (VS2, 08 §5.3; recorded in decisions.md):** Origin first (state-changing methods), then the bearer
token verified with `jose` against the JWKS (ES256 pinned, `iss`, `aud: authenticated`, `exp`), then `sub ===
AGENTS_OWNER_USER_ID`, then **option A**: `role === 'super_admin'` from the caller's own `profiles` row read with
the caller's token and the publishable key under RLS. State-changing requests also call `auth.getUser(token)`.
**Fail closed: 503** when `AGENTS_OWNER_USER_ID` is unset or any lookup fails. **No custom access token hook in
v1.** No role cache across requests. No secret key anywhere. 08 §5.3 is the normative table; this list mirrors
it. Steps 2, 3, 4, 5 and 7 (incl. 503 on a lookup error) are proven end to end in knowledge example 03 [run],
18 Function cases + 5 `getClaims` cases. **Not in example 03 yet**, so QA1's Function tests must add them: the
method check (1), the 8 KB cap (3), the owner pin incl. unset → 503 (6; N17, N35), 2+ rows (7) and `getUser` (8;
N16).

1. **Method** is one the route allows, else **405**.
2. **Origin** (POST/PUT/PATCH/DELETE): present and `=== process.env.URL`, missing or other → **403**. First,
   because it needs no network: a cross-site POST never reaches the JWKS or PostgREST.
3. **Token** only from `Authorization: Bearer <access token>`, never a cookie or query string; length ≤ 8 KB.
   Missing or too long → **401**.
4. **Verify** with `jose.jwtVerify(token, JWKS, { algorithms: ['ES256'], issuer: VITE_SUPABASE_URL + '/auth/v1',
   audience: 'authenticated', clockTolerance: 30 })`, where `JWKS = createRemoteJWKSet(new URL(VITE_SUPABASE_URL +
   '/auth/v1/.well-known/jwks.json'))` is created **at module scope** (cached; re-fetches on an unknown `kid`, so
   key rotation works). The issuer comes from the env value, **never** from `location.origin` or the request
   host (rewrite test T3). Any error → **401**. `alg: none`, HS256 with a guessed secret, another key with the
   same `kid`, wrong `iss`, wrong `aud`, expired → all 401 [run]. If the project's JWKS publishes RS256 instead
   (older projects), pin `['RS256']`; never take `alg` from the token header. ES256 as the default for new
   projects: [unverified].
5. **Claims:** `role === 'authenticated'`, `is_anonymous !== true`, `sub` is a UUID, else **401** [run].
6. **Owner pin:** `sub === AGENTS_OWNER_USER_ID`, else **403**. If the variable is **unset or not a UUID: 503
   for everyone** (never "no pin configured, skip"). Required, because sign-up is open.
7. **Role, option A** (§4.2): exactly one row with `id === sub` and `role === 'super_admin'`, else **403** (0 rows
   = deleted user, another role, 2+ rows). PostgREST 401 (token refused) → **401**. Timeout (3 s), network error,
   5xx → **503**, nothing done [run].
8. **State-changing requests only** (chat turn, job create/cancel, proposal store, Approve):
   `auth.getUser(token)` against `VITE_SUPABASE_URL` and `data.user.id === sub`. A signed-out session
   (`session_not_found`), deleted user (`user_not_found`) or `bad_jwt` → **401**; network failure → **503**.
   Read-only GETs (list, job poll) skip it (§4.5).
9. Approve only: the fresh-login check (08 §5.6).

Functions call `https://<ref>.supabase.co` directly (they are not under the CSP), never through the `/auth/v1/*`
rewrite. Logs carry only the outcome code and the failing step; never the token, never claims other than `sub`.

`auth.getClaims(jwt)` in supabase-js 2.120.0 checks **signature and `exp` only, not `iss` or `aud`**, and takes
`alg` from the header [pkg code, run: a token with another issuer and `aud: anon` was accepted]. So Mise uses
`jose` as above. If `getClaims` is ever used, `iss`, `aud` and `alg` must be checked afterwards. `getSession()`
is never an authorization check on the server [pkg]. `getUser(jwt)` is a network call that confirms the user
(and, per VS2, the session) exists but not the role: it is step 8, never the role check.

### 4.2 Option A vs option B (settled: **option A**; option B rejected for v1)

| | **A. Read the caller's own `profiles` row under RLS (chosen)** | **B. Custom access token hook claim `user_role` (rejected for v1)** |
|---|---|---|
| How | After step 5: supabase-js with the **publishable** key and `global.headers.Authorization = 'Bearer ' + token`, `auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }`; `from('profiles').select('id, role').eq('id', sub)`. Require exactly one row with `id === sub` | `knowledge/.../sql/002`: a Postgres function registered as the hook adds `user_role` from `profiles`; never touches the reserved `role` claim. Function reads `claims.user_role` |
| Proven | [run] ex. 03 (mock PostgREST) + ex. 01 (RLS returns only the own row) | [run] ex. 02 (hook ignores metadata, keeps `role`, only `supabase_auth_admin` can execute) + ex. 03 |
| Extra network | One call to `https://<ref>.supabase.co/rest/v1` (Functions are not under the CSP; no `/rest/v1` rewrite needed) | None after JWKS is cached |
| Demotion / deletion | **Immediate** (deleted user → 0 rows → 403) | Only after the next token refresh (≤ JWT expiry) |
| Second verifier | Yes: PostgREST verifies the token again | No |
| New privileged code | None | A function run by `supabase_auth_admin` + `select` grant + an RLS policy for that role. A bug mints `super_admin` for everyone; a hook error blocks **every** login, public users included |
| Dashboard config | None | Enable the hook (Authentication → Hooks [unverified]) |
| Free plan | Nothing to check | Postgres-function hooks on the Free plan: **[unverified]** (my memory says the custom access token hook is on all plans; confirm on the pricing/hooks page) |
| Failure mode | Supabase REST down → console 503; public app unaffected | Hook fails → nobody can log in |

**Settled (VS2, 08 §5.3; in decisions.md): option A + the owner id pin.** No new privileged SQL, immediate
demotion, two independent verifiers (our `jose` check and PostgREST). One round trip per request does not
matter for a one-user console. **The role is not cached across requests.** The deciding attack path (08 §5.3):
with B, one wrong line in the hook (e.g. reading `raw_user_meta_data->>'role'`, which example 02's mutation
proved is an easy mistake) turns every open sign-up into an owner token; with A, a bug in our step 4 alone is
still caught by PostgREST and RLS. Option B is reconsidered only if a future feature needs the role inside the
token.

### 4.3 Environment variables this area uses (subset of 08 §5.10)

| Name | Where | Secret |
|---|---|---|
| `VITE_SUPABASE_URL` | Functions (JWKS, issuer, `/rest/v1`); browser only under path B | No |
| `VITE_SUPABASE_PUBLISHABLE_KEY` (`sb_publishable_…`) | Browser; Functions (`apikey` for the role lookup) | No (public by design; RLS protects) |
| `AGENTS_OWNER_USER_ID` | Functions | No |
| `URL` (Netlify) | Functions (Origin check) | No |

**Never set anywhere:** `sb_secret_…`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, the Google client
secret. Nothing in this design needs them. Example 03 asserts that no request carries a secret-key prefix [run].

### 4.4 The publishable key in Functions: one detail

supabase-js sends the publishable key as `apikey` and, without a session, also as `Bearer` unless
`omitApiKeyAsBearer` is set, because new-format keys "are not JWTs and must never be sent as a Bearer token"
[pkg]. In option A the Function always passes the caller's token in `global.headers.Authorization`, which is
kept as-is [pkg, run], so the key is never sent as a bearer token.

### 4.5 Residual risks (decided by Vera in VS2, 08 §5.3)

- **Signed-out but unexpired token:** a JWT-only check accepts it until `exp` [pkg]; option A does not change that
  (the row still says `super_admin`). **Decision:** every **state-changing** console request calls
  `auth.getUser(token)` (§4.1 step 8). auth-js 2.120.0 notes that the Auth server answers 403
  `session_not_found` for a missing session since auth v2.150.0 (in `signOut`'s handling) [pkg]; that `GET /user`
  behaves the same is [unverified], test N16. Read-only GETs (list, poll) stay JWT + role only and accept a
  signed-out token until `exp`: accepted, because they expose public repo text and job output. **Recommended JWT
  expiry 900 s** (Q6, owner's call) shortens that window. If N16 shows `getUser` still accepts a signed-out
  token, Approve falls back to the 12 h fresh-login rule alone and the owner uses "sign out everywhere"
  (`scope: 'global'`) on any shared device. Severity after: Low.
- **Stolen live owner session:** owner pin and role do not help; 08 §5.6 controls apply (Google 2-Step, fresh
  login for Approve, human diff review). Medium, unchanged; MFA is on the roadmap (D15).
- **Supabase Auth or REST outage:** console 503 (fail closed); the public app is unaffected (no account needed,
  D17/D19). Accepted.
- A user's own `user_metadata` can hold anything (XSS stash, 08 §5.4). A *before user created* hook that rejects
  non-empty metadata would not close it: Google sign-ups always carry metadata, and `updateUser({ data })` after
  sign-up bypasses any sign-up hook. **Not recommended**; rely on the lint rule and the canary test.

---

## 5. Email delivery

### 5.1 Built-in sender vs custom SMTP

- **[unverified]** Supabase's built-in email service is for testing: it sends only to addresses of the project's
  team members and at a very low rate (a few per hour). The package has an error code
  `email_address_not_authorized` [pkg], which fits that restriction. If true, **public email sign-up, resend and
  forgot password cannot work for real users without custom SMTP.**
- With custom SMTP (Authentication → Emails → SMTP settings [unverified]), Supabase sends through the owner's
  provider, and the email rate limit becomes configurable (Authentication → Rate limits [unverified]).
- Custom SMTP is a **new third party** that sees recipients' email addresses (not files). It is not a server we
  run, so it does not break D0, but it needs the owner's decision and a line in the privacy note. The SMTP
  password lives only in the Supabase dashboard, like the Google secret.
- **Owner question Q1** (same as 08 open question 4): add a custom SMTP provider for launch, or launch with
  **Google only** (email sign-up hidden) until one is chosen? Google sign-in needs no email from Supabase.

### 5.2 EN/VI: one template per type

Supabase has **one template per email type** (Confirm signup, Reset password, Magic link, Change email, Invite,
Reauthentication) and no per-language variants [unverified]. Templates are Go templates; `{{ .Data }}` is the
user's metadata [unverified].

- **Option 1** (per-language by `{{ if eq .Data.locale "vi" }}`) needs the language stored in `user_metadata` at
  sign-up, i.e. `signUp({ options: { data: { locale } } })`. That breaks the "never send `options.data`" rule
  (§2.1, 08 §5.4 control 2), and metadata is user-controlled anyway. **Not recommended.**
- **Option 2: one bilingual template per type (recommended).** Subject `Confirm your email for Mise / Xác nhận
  email của bạn cho Mise` and `Reset your Mise password / Đặt lại mật khẩu Mise của bạn` (copy sheet §5). Order of
  the blocks (VI first or EN first) is an owner choice (Q5).
- Types used in v1: **Confirm signup** and **Reset password**. The others are never triggered (no magic link, no
  email change screen, no invites, Secure password change off), but set them to short bilingual text anyway
  so a stray trigger never sends Supabase's default English text.
- No template exists for "someone tried to sign up with your already-registered email" [unverified]; nothing to
  install (copy sheet §5 already notes this).

### 5.3 Template changes for §2.4 (for insight-writer to fold into copy-en-vi §5)

Replace both `{{ .ConfirmationURL }}` occurrences per language block with the site link, and add the code line:

```
Confirm signup:  {{ .SiteURL }}/account/confirm?token_hash={{ .TokenHash }}&type=email
Reset password:  {{ .SiteURL }}/account/reset?token_hash={{ .TokenHash }}&type=recovery
Code line EN:    Or type this code in the Mise app: {{ .Token }}
Code line VI:    Hoặc nhập mã này trong ứng dụng Mise: {{ .Token }}   (VI wording for Thu and the owner to confirm)
```

`{{ .SiteURL }}` (not `{{ .RedirectTo }}`) so the link host is always the configured Site URL. "Open the link on
the device you use for Mise" can become "Open the link on any device, or type the code in the Mise app".
Template variable names: [unverified], check the email-templates page before installing.

---

## 6. Account deletion (UX O2)

**Feasible without the secret key:** a `security definer` function that deletes **only the caller's own**
`auth.users` row, callable by `authenticated`. The `profiles` row goes with it (`on delete cascade`).

**Status: approved by Vera with conditions (08 §5.15).** It ships only if (1) the owner says yes (Q3), (2)
`volatile` is declared (done below), (3) **N29 passes on the dev project** (the gate in §6.3) and (4) T12 passes
under path A. This is the second `security definer` function in the project: every change to it needs Vera's
review again.

### 6.1 Proposed `supabase/migrations/0002_delete_my_account.sql` (only if the owner accepts Q3 / UX O2)

```sql
-- volatile is the default, but it is written out on purpose (08 §5.15): PostgREST runs GET /rpc/... in a
-- read-only transaction, so a link prefetch or <img src> can never delete. Keep it volatile.
create function public.delete_my_account() returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if exists (select 1 from public.profiles p where p.id = me and p.role = 'super_admin') then
    raise exception 'the owner account cannot be deleted from the app' using errcode = '42501';
  end if;
  delete from auth.users u where u.id = me;   -- profiles row follows (on delete cascade)
end $$;

revoke execute on function public.delete_my_account() from public, anon, authenticated;
grant execute on function public.delete_my_account() to authenticated;
```

### 6.2 Safety review, proven [run] (SA1 scratch test on PGlite 0.6.3, 15 checks pass incl. 3 mutations, re-run 2026-12-11 with `volatile`)

| Check | Result |
|---|---|
| `anon` calls it | `42501`, nothing deleted |
| Declared `volatile` | `pg_proc.provolatile = 'v'` |
| Called inside a **read-only** transaction (what PostgREST does for `GET /rpc/…`) as a signed-in user | `25006` (read-only transaction), nothing deleted. Live confirmation on the dev project: T12(d) |
| Alice calls it | her `auth.users` and `profiles` rows are gone; Bob untouched |
| No parameter | there is no way to name another user. **Mutation:** a version taking `target uuid` let Alice delete Bob (caught) |
| Owner (`super_admin`) calls it | refused, row kept. **Mutation:** without the guard, a stolen owner session deletes the owner account and locks the owner out of `/agents` (caught) |
| `authenticated` with no `sub` | refused |
| `revoke` missing | **Mutation:** anon reached the function body (caught; only the `auth.uid() is null` check stopped it) |
| `search_path` | `''`, names schema-qualified |
| Re-sign-up with the same email | starts as `user` again |

The volatility check is a `provolatile` assertion, not a mutation: deleting the word would leave the default
(`volatile`) in place, and declaring it `stable` makes PL/pgSQL refuse the `DELETE` with `0A000 DELETE is not
allowed in a non-volatile function`, row kept [run] (the feature breaks, nothing unsafe happens). The written
keyword is there so a reviewer sees the intent.

### 6.3 The N29 gate and other open points ([unverified], for a dev-project test before shipping)

- **Gate (N29, 08 §5.15): no button unless deletion is complete.** On the **dev** project, after a normal user
  calls `delete_my_account()`, the owner checks in the SQL editor that **no rows remain for that user id in
  `auth.identities`, `auth.sessions` and `auth.refresh_tokens`** (plus `auth.users` and `public.profiles`), and
  that the old refresh token no longer refreshes. Open questions this answers: whether the `postgres` role (the
  function owner) may `delete from auth.users` on hosted Supabase today, and whether the `auth` tables cascade.
  **If any of it fails, the "Delete my account" button does not ship.** There is no fallback: the admin API needs
  the secret key (forbidden, D17) and a Function is not allowed (D0). The owner is then told that deletion is a
  manual owner step on request (Authentication → Users in the dashboard).
- After deletion the caller's access token stays valid until `exp`. Option A then finds 0 rows → 403, and
  `getUser` → 401 on state-changing calls. The client calls `signOut({ scope: 'local' })` right after the RPC.
- **Reachability (settled in VS2, 08 §5.15 and docs/07):** the browser calls `POST /rest/v1/rpc/delete_my_account`.
  Under ADR 0003 **path A**: docs/07 rule 1b, an **exact-path** rewrite (no splat, `to` path = `from` path) to the
  same path on `<ref>.supabase.co`, followed by rule 1c `/rest/*` → 404, plus the static check that rejects any
  `/rest/` redirect with `*` or `:splat`. Never `/rest/v1/*`. Proven by T12; if T12 fails, rule 1b is removed and
  the button does not ship (it never changes path A/B). Under **path B**: no rule; the call lives in
  `account.html`, whose CSP already allows the Supabase origin. Never a Function (D0). The auth wrapper
  (`src/app/api/auth.ts`) exposes `rpc('delete_my_account')` and **no other** `.rpc()` or `.from()` (lint rule).
- A JSON body with extra keys (e.g. `{"x":"canary"}`) makes PostgREST look for another signature and fail, so the
  call cannot carry data anywhere (T12, 08 §5.15).
- UX: a confirm step ("Delete my account? This removes your email from Mise's sign-in service. Your files on this
  device are not touched."). This is the one destructive action, so a confirm is right here.

---

## 7. Negative tests for QA1 (Tess owns the plan; these are the cases)

Layers: **SQL** = PGlite on top of the stub, like examples 01/02 (CI). **Fn** = Vitest + local JWKS and mock
PostgREST, like example 03 (CI). **Dev** = against a separate **development** Supabase project (owner creates
it; never production), run before launch, results recorded. Every SQL check also needs a **mutation check**: plant
the mistake and confirm a test fails.

| # | Attempt | Layer | Expected |
|---|---|---|---|
| N1 | `signUp` with `options.data.role = 'super_admin'` (and `Role`, `user_role`, `is_admin`) | SQL, Dev | profile `role = 'user'` |
| N2 | Google sign-up whose profile data contains `role` | SQL | `user` |
| N3 | `updateUser({ data: { role: 'super_admin' } })` after sign-up | SQL, Dev | profile unchanged; console 403 |
| N4 | `PATCH /rest/v1/profiles?id=eq.<me>` `{"role":"super_admin"}` with own token | SQL, Dev | `42501` / 401–403 from PostgREST; row unchanged |
| N5 | `POST /rest/v1/profiles` (insert another row) / `DELETE` own row | SQL, Dev | `42501` |
| N6 | Select another user's row by id | SQL, Dev | **0 rows** (assert the count, not an error) |
| N7 | `anon` (publishable key only) selects `profiles` | SQL, Dev | `42501` |
| N8 | Later migration grants UPDATE by mistake, user changes role | SQL | guard trigger `42501` |
| N9 | `POST /rest/v1/rpc/handle_new_user` and `/rpc/guard_profile_role` as `anon` and `authenticated`; on Dev also confirm no `custom_access_token_hook` exists (none in v1) | SQL, Dev | refused (trigger functions are not callable; `execute` revoked) |
| N10 | Console request: no token / `Bearer` empty / token in a cookie only | Fn | 401 |
| N11 | Expired token (beyond 30 s leeway) | Fn | 401 |
| N12 | Token from another Supabase project (wrong `iss`), even with `user_role: super_admin` | Fn | 401 |
| N13 | `aud: anon` / `aud` other / `role: anon` / `is_anonymous: true` | Fn | 401 |
| N14 | `alg: none`; HS256 with a guessed secret; another key with the same `kid`; tampered payload | Fn | 401 |
| N15 | Valid token of an ordinary user; with `user_metadata.role` or `app_metadata.role = super_admin` | Fn | 403 |
| N16 | Owner signs out, then replays the old access token before `exp` | Fn, Dev | Chat turn, job create/cancel, proposal store, Approve → **401** (`getUser`, §4.1 step 8). `GET` list / job poll → 200 (documented and accepted, §4.5). If Dev shows `getUser` still accepts it: report; Approve falls back to the fresh-login rule |
| N17 | Second account promoted to `super_admin` by mistake (not `AGENTS_OWNER_USER_ID`) | Fn | 403 |
| N18 | Owner demoted by SQL, next request with the same token | Fn, Dev | Option A: 403 at once |
| N19 | Owner token, POST with wrong or missing `Origin` | Fn | 403 |
| N20 | Owner token, Supabase REST unreachable / 500 | Fn | 503, nothing done |
| N21 | Owner token, correct Origin | Fn | 200 (the one accepted case) |
| N22 | **Pre-account-takeover:** attacker signs up victim's Gmail with a password (unconfirmed); victim uses Google; attacker tries the password | Dev | attacker's password does **not** log in; victim's account has no attacker-set password |
| N23 | `signUp` with an already-registered confirmed email | Dev | same response shape as a new email (fake user, no error) with Confirm email + Confirm phone on |
| N24 | Forgot password for an unknown email | Dev | same UI and same API success shape |
| N25 | `signInWithPassword` for an unconfirmed account with a **wrong** password | Dev | `invalid_credentials`, not `email_not_confirmed` (else it leaks that the email exists) |
| N26 | `signInWithOAuth` with `redirectTo` not on the allow list (e.g. `https://evil.example/`) | Dev | lands on the Site URL, never on evil; `returnTo` = `//evil.example` is ignored by the callback page |
| N27 | `token_hash` confirm link opened in a different browser than the sign-up | Dev | confirmed and signed in there |
| N28 | Reuse a used reset link / confirm link; GET of the link without a tap (scanner) | Dev | `otp_expired` state on reuse; plain GET does not consume it |
| N29 | `delete_my_account` (if Q3 = yes): anon, other user, owner, normal user, read-only transaction / `GET /rest/v1/rpc/delete_my_account`; then the old token on a console Function | SQL, Dev | as §6.2 (GET deletes nothing; console 403). **Gate (§6.3):** on Dev, no rows left for the id in `auth.users`, `auth.identities`, `auth.sessions`, `auth.refresh_tokens`, `public.profiles`, and the old refresh token fails. Any leftover → the button does not ship |
| N30 | Implicit-flow regression: client created without `flowType: 'pkce'` | unit | test fails (assert the option in the wrapper) |
| N31 | Wrapper sends `options.data` / `updateUser({ data })` | unit + lint | fails |
| N32 | `dist/` contains `sb_secret_`, `service_role`, `GOCSPX-`, a JWT secret | CI scan | build fails |
| N33 | Any table in `public` without RLS | SQL (`select relname from pg_class … where relrowsecurity = false`), Dev | none |
| N34 | **Typed-code brute force** (§2.4 item 4, 08 §5.5): through the `/auth/v1/*` proxy, N wrong `verifyOtp({ email, token, type: 'recovery' })` codes for one email from IP A until limited; then (a) one attempt from IP B; (b) from IP A, repeat with a forged `X-Forwarded-For` / `X-Real-IP` that changes on every request; (c) the right code from IP A while limited | Dev (with T7) | (a) B is **not** blocked (limits are per client, not per Netlify egress IP). (b) A **stays** blocked: the forged header never resets the limit. (c) Record whether the right code is accepted during the limit window and how many guesses fit in the OTP lifetime. (a) or (b) failing = T7 fails = path B |
| N35 | `AGENTS_OWNER_USER_ID` unset, empty or not a UUID; owner token, correct Origin | Fn | **503** for everyone, nothing done (never "no pin, skip") |
| N36 | `/api/insights` and `/api/worldbank` called with and without `Authorization: Bearer <valid token>` (D19) | Fn | Same result both ways (anonymous); the header is ignored and never logged; the browser wrapper never attaches it |

---

## 8. Owner setup checklist (the repo is public: no secret ever goes into it)

Do these in order. Each step says where; no step needs a secret in Netlify or in the repo.

1. **Supabase: create two projects** on the Free plan: `mise-dev` (tests, localhost) and `mise` (production).
   (Two free projects per account [unverified].) Note each project's URL and **publishable** key.
2. **Netlify env vars** (production): `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`. Do **not** create
   `SUPABASE_SERVICE_ROLE_KEY`, any `sb_secret_…`, `SUPABASE_JWT_SECRET` or a Google secret variable.
3. **Apply the migration** `0001_profiles.sql` (§1.2) in the SQL editor, `mise-dev` first, then `mise`.
4. **Check it** in the SQL editor on `mise-dev`: create a test user with email sign-up; confirm a `profiles` row
   with `role = 'user'` exists; run
   `select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;`
   → no rows; run `select grantee, privilege_type from information_schema.role_table_grants where table_name = 'profiles';`
   → only `SELECT` for `authenticated` (plus owner rows). Send the output to QA1.
5. **Auth settings** (§2.5): Confirm email on, Confirm phone on, minimum password length, anonymous sign-ins off,
   manual linking off, OTP expiry ≤ 3600 s and the longest OTP length offered, JWT expiry **900 s** (recommended;
   your call, Q6).
6. **JWT signing keys:** confirm the project uses **asymmetric** keys (ES256) and the JWKS at
   `https://<ref>.supabase.co/auth/v1/.well-known/jwks.json` lists them [unverified: menu path
   Settings → JWT Keys]. Do not copy the legacy JWT secret anywhere.
7. **Google Cloud OAuth client** (§3.2). Paste client ID + secret **only** into Supabase (§3.3 step 1).
8. **URL configuration** (§3.3 step 2): Site URL and the three exact redirect URLs. No wildcards, no localhost in
   `mise`.
9. **Email:** decide Q1 (custom SMTP or Google-only launch). If SMTP: enter the provider's SMTP host/user/password
   in Supabase only. Install the bilingual templates (§5) for Confirm signup and Reset password, after O3's
   privacy link and contact address replace the `[PENDING OWNER O3 …]` markers.
10. **Sign in once** as yourself with Google (2-Step on), then **promote yourself** (§1.3) and set
    `AGENTS_OWNER_USER_ID` in Netlify. Until it is set, `/api/agents/*` answers 503 (by design).
11. **Only if you said yes to Q3:** apply `0002_delete_my_account.sql` on `mise-dev`, run N29 with a throwaway
    user and send QA1 the row counts from `auth.identities`, `auth.sessions` and `auth.refresh_tokens`. Apply it
    to `mise` only if N29 and T12 pass.
12. **GitHub:** secret scanning push protection on (08 §5.12).
13. Tell the orchestrator which [unverified] items you saw differently in the dashboard; Tam updates this doc.

---

## Decisions

**Settled (VS2, 08 §5.3, §5.5, §5.15; D19 owner-confirmed; recorded in decisions.md):**
- **Role check (§4):** Origin first (state-changing methods) → `jose` JWKS verification (ES256 pinned, `iss` from
  the env value, `aud: authenticated`, `exp`) → `sub === AGENTS_OWNER_USER_ID` → **option A**: `role ===
  'super_admin'` from the caller's own `profiles` row (caller's token + publishable key, RLS). State-changing
  requests also call `auth.getUser(token)`. Unset pin or any lookup failure → **503** (fail closed). No role
  cache. **No custom access token hook in v1.**
- **Account routes:** `/account/callback`, `/account/confirm`, `/account/reset`, the same in path A and B and the
  only three redirect allow-list entries.
- **Email links:** `token_hash` (verified only after a tap) plus a typed code (`verifyOtp`); the code is
  protected only by Supabase's per-IP limits, which must survive the proxy and ignore forged `X-Forwarded-For`
  (T7, N34). Google stays a same-browser PKCE redirect.
- **`delete_my_account()`:** approved with `volatile` declared (done) and the **N29 gate**; reached by the
  exact-path rewrite under path A (T12) or from `account.html` under path B; never `/rest/v1/*`, never a Function.
  Ships only if the owner says yes (Q3).
- **D19:** `/api/insights` and `/api/worldbank` stay anonymous (no login, token ignored and never logged).
  Supabase stores account data only (`auth.users`, `public.profiles`).

**Still proposed (for the orchestrator to route; not final until reviewed):**
- Migration `0001_profiles.sql` as §1.2 (= the proven knowledge SQL); QA1 and the architect review.
- `signOut({ scope: 'local' })` for the button; `signOut({ scope: 'others' })` after a password reset.
- Bilingual single template per email type; no locale in `user_metadata`.
- No *before user created* hook.

## Open questions for the owner

| # | Question | Proposal |
|---|---|---|
| Q1 | Custom SMTP provider for email sign-up and reset, or launch with Google only? (= 08 Q4) | Google-only until an SMTP provider is chosen |
| Q2 | Minimum password length | 10, no composition rules |
| Q3 | Offer "Delete my account" (UX O2)? It needs one exact-path rewrite under path A (docs/07 rule 1b, T12) or the `/account` entry under path B | Yes, with the owner account excluded, **only if N29 passes** (§6.3); security has no objection (08 §5.15) |
| Q4 | If N22 (pre-account-takeover) fails on the dev project: disable email sign-up until fixed? | Yes |
| Q5 | Bilingual emails: Vietnamese block first or English first? | Owner's audience decides |
| Q6 | JWT (access token) expiry in the Supabase dashboard (= 08 open question 7) | **900 s (15 min)**, recommended by Vera in VS2 (08 §5.3); still your call. It bounds how long a signed-out token can read the console |

## Sources

Read and run on 2026-12-11:
- `@supabase/supabase-js` / `@supabase/auth-js` **2.120.0** (npm, in `knowledge/_harness/node_modules`):
  `GoTrueClient.d.ts` (signUp obfuscated-user rule, `verifyOtp` types and deprecated `signup`/`magiclink`,
  `resend`, `reauthenticate`, `linkIdentity`/manual linking), `lib/types.d.ts` (`VerifyTokenHashParams`,
  `EmailOtpType`, `appendPkceFlowIdToRedirects` warning, `GenerateLinkProperties`), `lib/error-codes.d.ts`,
  `GoTrueClient.js` (`PASSWORD_RECOVERY` after `verifyOtp` recovery, PKCE exchange).
- `knowledge/supabase-auth-engineer/` notes and examples 01–03 (`node knowledge/_harness/run-all.cjs
  supabase-auth-engineer`: 3/3 pass).
- SA1 scratch test of `delete_my_account` (PGlite 0.6.3): 15/15 pass incl. 3 mutations, re-run 2026-12-11 after
  adding `volatile` (new checks: `provolatile = 'v'`; a read-only transaction gets `25006` and deletes nothing).
  Separate check: a `stable` variant fails with `0A000`, row kept. Not committed.
- [08-agent-console-security.md](08-agent-console-security.md) §5.3, §5.5, §5.13, §5.15 (VS2 decisions) and
  [decisions.md](decisions.md) D19.

**Not fetched (blocked from this session; every [unverified] point depends on these):**
- https://supabase.com/docs/guides/auth/passwords
- https://supabase.com/docs/guides/auth/sessions/pkce-flow
- https://supabase.com/docs/guides/auth/redirect-urls
- https://supabase.com/docs/guides/auth/auth-email-templates
- https://supabase.com/docs/guides/auth/auth-smtp
- https://supabase.com/docs/guides/auth/auth-identity-linking
- https://supabase.com/docs/guides/auth/signing-keys
- https://supabase.com/docs/guides/auth/auth-hooks/custom-access-token-hook
- https://supabase.com/docs/guides/auth/social-login/auth-google
- https://supabase.com/docs/guides/auth/managing-user-data
- https://supabase.com/docs/guides/database/postgres/row-level-security
- https://developers.google.com/identity/protocols/oauth2/web-server
- https://support.google.com/cloud/answer/6158849
