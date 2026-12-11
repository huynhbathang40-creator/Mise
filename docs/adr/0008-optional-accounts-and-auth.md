# 0008: Optional accounts and the auth architecture

Status: accepted
Date: 2026-12-11

## Context
D17 adds optional end-user accounts with Supabase Auth (email and password, Continue with Google) and moves the
`super_admin` role into a `public.profiles.role` column with row level security. It amends D0 (Supabase holds
account roles) and D1 (the console role comes from `profiles`, not `app_metadata`), and replaces "end users need
no account" in D11. D19 narrows it: only `/api/agents/*` needs a login and the role; `/api/insights` and
`/api/worldbank` stay anonymous; Supabase stores `auth.users` and `public.profiles` only, never files, datasets,
recipes, dashboards or insights. D15 forbids MFA work in v1, keeps the repo public and allows the same-site
`/auth/v1/*` rewrite only if it is tested (ADR 0003). The secret (service-role) key and the JWT secret are never
set (D17, D15).

The forces are in tension. Sign-up is open, so anyone on the internet can hold a valid Supabase token, and the
console behind the role can commit to `main` (D2). There is no server we own besides Netlify Functions (D0), so
every check must run inside a Function or in Postgres. Sign-out revokes the refresh token, not the access token,
so a JWT-only check accepts a signed-out token until `exp` (docs/11 §2.3). security-privacy-expert settled the
Function check in VS2 (docs/08 §5.3, option A), and the owner recorded it in decisions.md "Consequences".
supabase-auth-engineer proved the `profiles` locks on Postgres (docs/11 §1, `supabase/migrations/0001_profiles.sql`)
and the console design puts the check in one module (docs/08 AC1.1). supabase.com docs were not reachable, so
several Supabase behaviours are still marked unverified in docs/11 and need a dev-project test.

## Decision
We will keep accounts optional everywhere. No public route (`/`, `/clean`, `/dashboard`, `/kit`, `/learn`) and no
core feature needs a session. `/api/insights` and `/api/worldbank` run no auth step, ignore an `Authorization`
header if one arrives and never log it, and the browser wrapper never attaches the Supabase token to them; they
are protected by per-IP rate limits and the daily Blobs budgets (D15, D19). Signing in changes nothing about what
leaves the browser.

We will store in Supabase exactly two things: the `auth.users` rows Supabase Auth manages and one
`public.profiles` row per user holding `id`, `role` (`'user'` by default, or `'super_admin'`), `created_at` and
`updated_at`. Recipes, dashboards and settings stay in IndexedDB. The SQL lives in `supabase/` (on the Approve
deny list, ADR 0005) and the owner runs it in the Supabase SQL editor; no agent and no Function applies it.

We will make self-promotion impossible with four independent locks from docs/08 §5.2 and docs/11 §1.1: the
sign-up trigger inserts only `id` and never reads `raw_user_meta_data`; `anon` and `authenticated` have only
`select` on `profiles`, with no insert, update or delete grant or policy; RLS returns only the caller's own row;
and a guard trigger rejects any role change unless the session runs as `postgres` or `supabase_admin`. The only
way to grant `super_admin` is the owner running `supabase/manual/promote_super_admin.sql`, which refuses a second
`super_admin`. Nothing anywhere reads `user_metadata` or `app_metadata` for authorization.

We will confine the browser side to `src/app/api/auth.ts`, the only module that imports `@supabase/supabase-js`
(ADR 0001). It creates the client with the project URL or, under ADR 0003 path A, the site's own origin, the
publishable key and `flowType: 'pkce'`. It never sends `options.data` to `signUp` or `data` to `updateUser`
(lint rule plus a unit test). The browser never reads `profiles`; the UI shows the "Agents" link only when
`GET /api/agents/list` answers 200. The return routes are `/account/callback`, `/account/confirm` and
`/account/reset`, the same under both CSP paths. "Delete my account" ships only if the owner answers yes to
docs/11 Q3, N29 passes on a dev project and, under path A, T12 passes; it calls `delete_my_account()` and never a
Function.

We will check every request to every `/api/agents/*` Function in one shared module,
`netlify/functions/_lib/auth.ts` (`requireOwner`), in the order settled in VS2: allowed method; `Origin` equal to
the site URL on state-changing methods; a bearer token from the `Authorization` header only; `jose` verification
against the project JWKS with `ES256` pinned, the issuer built from `VITE_SUPABASE_URL` (never the request host),
`aud: authenticated` and `exp`; non-anonymous claims; `sub === AGENTS_OWNER_USER_ID`; then
`role === 'super_admin'` read from the caller's own `profiles` row with the caller's token and the publishable
key under RLS (option A). State-changing requests (chat turn, job create and cancel, proposal changes, Approve)
also call `auth.getUser(token)`, and Approve also requires a sign-in within 12 hours (docs/08 §5.6). An unset or
malformed pin, a JWKS fetch failure, a timeout or any lookup error fails closed with 503. The role is never cached
between requests. Functions call the Supabase project URL directly, not through the rewrite, and log only the
route, the outcome code, the failed step and `sub`. `job-background` is not called by the browser and uses its
per-job run token instead (docs/08 §3.1).

We will use only four values in Functions for this area: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`,
`AGENTS_OWNER_USER_ID` and Netlify's `URL`. No secret or service-role key, no JWT secret, no custom access token
hook and no "before user created" hook in v1.

## Consequences
A new sign-up cannot reach the console: each of the four database locks stops self-promotion on its own, and the
owner pin refuses even a second account promoted by mistake. Reading the role from `profiles` on every request
makes a demotion or a deleted user take effect at once, and PostgREST verifies the token a second time, so one bug
in our `jose` step does not let a forged token through. No new privileged database code exists beyond the two
triggers, and a Supabase outage turns the console into a 503 while the public app keeps working.

The costs are one PostgREST round trip per console request (about 50 to 150 ms, one user) and one `getUser` call
on state-changing requests. Read-only console GETs (list, poll, proposals) still accept a signed-out token until
`exp`; that exposes only public repo text and job output, and the owner is advised to set a 900 s JWT expiry
(docs/11 Q6). A stolen live owner session stays a Medium risk (no MFA in v1, D15), bounded by Google 2-Step, the
fresh-login rule, the human diff review, the deny list, the build tests and rollback. A script already running in
our origin could stash data in its own account's `user_metadata`; CSP cannot block that, so the controls are
`script-src 'self'`, the lint rule and the canary test on `/auth/v1/*` bodies (docs/08 §5.4). Email sign-up for
real users likely needs a custom SMTP sender, a new third party (docs/11 Q1, owner).

Supabase is now a second origin the product depends on. ADR 0003 decides how the browser reaches it; the boundary
check must allow `jose` and `@supabase/supabase-js` in `netlify/functions/` and keep supabase-js in the browser to
`auth.ts`. Unverified Supabase behaviours (does `GET /user` refuse a signed-out session, N16; does the sign-up
trigger run as `postgres`; Free-plan limits) are tested on a dev project before release; if N16 fails, Approve
falls back to the 12-hour fresh-login rule alone.

Follow-ups: agent-console-engineer implements `_lib/auth.ts` with the docs/08 §5.3 negative tests;
frontend-engineer builds `auth.ts` and the account screens; qa-engineer owns docs/11 §7 (self-promotion,
signed-out replay, `alg` swaps, pin unset); netlify-engineer adds the secret-key grep for `netlify/functions/**`;
the owner works through docs/11 §8 (Confirm email on, exact redirect URLs, JWT expiry, promotion SQL).

## Alternatives considered
A custom access token hook that copies the role into a claim (option B) saves the round trip, but a bug in the
hook mints `super_admin` for every sign-up, a hook error blocks every login, and demotion waits for the next
refresh; it was rejected for v1 (docs/08 §5.3). Using `auth.getUser` alone as the role check was rejected because
it proves a session, not a role. `auth.getClaims` alone was rejected because it skips `iss` and `aud`. Reading the
role with the service-role key was rejected by D17. Reading `app_metadata` was superseded by D17, and
`user_metadata` is user-writable. A role cache longer than one request was rejected because demotion must be
immediate. Requiring a login for `/api/insights` was rejected by D19. Storing recipes or dashboards in Supabase
for sync was rejected by D19. Netlify Identity or team login for `/agents` was rejected by D1, and a login proxy
Function would be a new server path that D0 does not allow.
