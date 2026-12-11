# 08: Agent Console (chat with agents, Approve-to-commit) and account security

> **Owner decisions D1, D2, D3, D5, D15 and D17 ([decisions.md](decisions.md)) override everything below:**
> the console is on the same site at `/agents`, and only a `super_admin` can open it, chat or Approve.
> The role lives in `public.profiles.role` (D17). Approve commits straight to `main` (no branch, preview or
> Promote). GitHub access uses a fine-grained PAT (this repo only, Contents R/W, 90 days). Chat uses each
> agent's own model. There is **one Anthropic workspace** with a **$10 monthly spend limit** and daily token
> budgets of **100k (insights)** and **300k (console)** in Blobs. There is **no MFA in v1**. The **repo is
> public**. End-user accounts are **optional** (email/password and Google). Only the Supabase **project URL and
> publishable key** are used; the secret key is never set.
>
> Last security review: **2026-12-11** (security-privacy-expert, task **VS2**: role check settled in §5.3, job
> run token in §3, account deletion in §5.15, routes aligned with [docs/11](11-supabase-auth.md); VS1 before
> that). Items marked **(verify)** could not be
> checked against the official page in this session because `supabase.com` and `docs.netlify.com` were blocked
> by the network policy. supabase-js behaviour was checked in the installed source (`@supabase/supabase-js`
> and `@supabase/auth-js` **2.120.0**). The profiles/RLS sketch in §5.2 was run against a local PostgreSQL 16
> with a minimal mock of Supabase's `auth` schema.

## What it does

A page inside the deployed app at `/agents`, for the **owner only** (`super_admin`), that:
1. Lists every agent in `.claude/agents/*.md` with its **name, model and personality**.
2. Lets the owner **chat** with any agent. The Claude API is called only from a Netlify Function,
   and the key lives in an environment variable.
3. Lets an agent **propose code changes**. Nothing is committed until the owner reviews the
   diff and clicks **Approve**. The commit to GitHub triggers a Netlify redeploy.

## 1. Listing agents

Claude Code subagent files are Markdown with YAML frontmatter:

```markdown
---
name: data-engine-expert
description: DuckDB-WASM and recipe specialist. Use for profiling, cleaning and Power Query export.
model: opus            # optional: an alias (sonnet, opus, haiku), a model ID, or "inherit"
tools: Read, Edit, Bash   # optional
---
You are a meticulous data engineer... (system prompt = "personality")
```

- **At build time** (`scripts/build-agents.ts` in the Netlify build command), parse the
  frontmatter with `gray-matter` and emit `agents.json`: `{name, description, model, tools, prompt_sha, prompt}`.
  **It goes into the console Functions bundle only, never into `dist/` (D15).** The repo is public, so the
  prompt text itself is not secret, but a downloadable `dist/agents.json` would be a second, unreviewed copy
  served from our origin, and the build's secret scan treats `agents.json` in `dist/` as a failure.
- "Personality" in the UI = `description` + the first paragraph of the body. The full prompt
  is used as the `system` prompt when chatting.
- **Chat uses each agent's own model from its file (D5).** Map `model` aliases to API model IDs: `opus` → `claude-opus-5-5`, `sonnet` → `claude-sonnet-5-5`,
  `haiku` → `claude-haiku-5-5`, `inherit`/missing → `claude-sonnet-5-5` (cheapest safe default for the console). Show the resolved ID.

## 2. Chat

- `POST /api/agents/chat` is a **streaming** Function (60 s, 20 MB). It proxies Claude streaming events
  (SSE) to the browser with `client.messages.stream(...)`. System = the agent prompt (cache it with
  `cache_control`), messages = the conversation held in the browser (sent each turn) or stored in Blobs
  under the session id.
- Before every model call the Function runs the login check (§5.3) and **reserves** tokens from the console's
  daily budget (§5.11). A refused reservation ends the turn with a clear "daily budget used up" message.
- Tools given to agents in the console (server-side, implemented by us):
  - `read_file(path)`: reads from GitHub (`GET /repos/{o}/{r}/contents/{path}?ref=main`). Allowed only
    inside the **read allow-list**.
  - `list_files(dir)`: same, via the Git Trees API.
  - `search(query)`: same allow-list.
  - `propose_change({title, rationale, files: [{path, action: "create"|"update"|"delete", content}]})`:
    **does not write to GitHub.** It validates the change and stores a *proposal* in Blobs
    (status `pending`), then returns the proposal id to the model.
- Agents never get a generic shell, network or `commit` tool. Committing is a **human action** only.
- Note on models: Opus 5.5 does not accept forced `tool_choice` (`any`/`tool`). Use `auto` and steer
  in the prompt. Handle `stop_reason: "refusal"` with `fallbacks: "default"` (server-side fallback beta),
  and set `effort` explicitly (default `medium`).

## 3. Long agent jobs within Netlify's limits

A multi-step tool loop can exceed the **60 s** streaming limit. Pattern:

Two Functions (names as in [docs/07](07-architecture-netlify.md) "Routes"): **`agents-jobs`** (sync, routes
`POST /api/agents/jobs` and `GET /api/agents/jobs/:id`) and **`job-background`** (background, 15 min, no
`config.path`, so it exists only at `/.netlify/functions/job-background`). Blobs store `jobs`, key `<id>` (and
`<id>/events/<n>`); store names cannot contain `/`.

| Step | Mechanism |
|---|---|
| Short chat turn (≤ about 45 s) | `agents-chat` (streaming) directly |
| Long task ("implement feature X") | `agents-jobs` runs the full login check (§5.3, including the `getUser` step for state-changing requests), creates `<id>` in store `jobs` with `onlyIfNew` (strong consistency; records `sub`, agent, task, status `queued`, the **hash** of a new run token, `queuedUntil`), then starts `job-background` with `{jobId, runToken}` (§3.1). Returns 202 + the job id. |
| Progress | `job-background` runs the tool loop and, after each model turn, writes `<id>/events/<n>` (`onlyIfNew`, no write races). The UI **polls** `GET /api/agents/jobs/:id` every 2–3 s (`agents-jobs`, strong reads, JWT + owner pin + role checked on every poll). |
| More than 15 min | Checkpoint the conversation every turn. Near 13 min, save, **rotate the run token** (§3.1) and start a new `job-background` invocation that continues from the checkpoint, up to the max-turns cap. Use server-side compaction (beta) or context editing for very long loops. |
| Cancellation | `POST /api/agents/jobs/:id/cancel` (`agents-jobs`, full check) sets `cancel: true`. The loop checks it between turns. |
| Retries | Netlify retries a failed background invocation (after 1 min, then 2 min) with the same body. Make the job **idempotent**: resume from the checkpoint, never duplicate proposals (`onlyIfNew` keys); the lease rule in §3.1 lets the retry in and keeps a replay out. |
| Budget | The job reserves tokens from the console budget **before every turn**; a refused reservation ends the job as `budget_exhausted`. |

A job's output is always proposals, never commits. The role check happens at job creation, on every poll, on
cancel and again at Approve. `job-background` itself never sees a user token.

### 3.1 Authenticating `job-background` (settled in VS2)

**Why it is needed.** Every Netlify Function is a public HTTP endpoint, so `/.netlify/functions/job-background`
can be POSTed by anyone on the internet, and no user token reaches it. *Attack path without a check:* a bot reads
our public repo, learns the URL and the body shape, and POSTs job ids in a loop. Each accepted call runs Opus
turns on the owner's key until the 300k daily budget is gone (the console is dead for the day, and the
workspace's $10 drains). A forged body could also choose the agent or the task.

**Decision: netlify-engineer's per-job run token, with these rules.** It needs no new secret (an HMAC key would
be a fourth secret in an env var the build can see on the Free plan).

1. **Generate:** `agents-jobs` makes 32 random bytes (`crypto.randomBytes(32)`, base64url). Not
   `randomUUID()` (122 bits, and a UUID shape invites logging it as an id).
2. **Store only the hash:** `runTokenHash = sha256(runToken)` in the job record, plus `queuedUntil = now + 2 min`.
   The poll response is built from an explicit allow list of fields and **never** includes `runTokenHash`
   (a zod output schema, with a test that asserts the key is absent).
3. **Trust nothing else in the body:** `job-background` accepts a strict zod body `{jobId, runToken}` (≤ 1 KB, no
   other keys). Agent, task, model, `sub` and limits come **only from the Blobs record** that `agents-jobs`
   wrote after the full login check.
4. **Check, then claim atomically:** load the record with `consistency: "strong"`; compare
   `sha256(runToken)` with `crypto.timingSafeEqual`; accept only (a) `queued` and `now < queuedUntil`, or
   (b) `running` with an **expired lease** (`leaseUntil < now`, the Netlify retry of a crashed attempt). Then write
   `status: running, leaseUntil: now + 15 min` with `onlyIfMatch: <etag>`. A lost race or any mismatch: stop
   at once, spend nothing, log `job_auth_rejected` (counter only, never the token). A background Function
   always answers 202, so the caller learns nothing.
5. **One token per invocation chain:** a continuation (> 15 min) writes a new `runTokenHash` with `onlyIfMatch`
   before it starts the next invocation; the old token stops working. Status `done`, `failed`, `cancelled`,
   `budget_exhausted` accept no token.
6. **Call our own site only:** `agents-jobs` calls `` `${process.env.URL}/.netlify/functions/job-background` ``
   with `redirect: "error"`. **Never** build that URL from the request's `Host` or `req.url`. *Attack path:* a
   spoofed `Host`/`X-Forwarded-Host` would make the Function POST a valid run token to the attacker's server.
   It is the same `URL` the `Origin` check uses (§5.10).
7. **Never log** `runToken` or the body; never store the owner's access token in the job (it is a bearer
   credential, and Blobs is not where credentials live).

Residual: a demotion between creation and the run does not stop a queued job (no token to re-check). The job
only produces proposals, Approve re-checks everything, and a cancel is one click. Accepted (Low).

Tests (QA1, Fn layer): no token / wrong token / right token for another job id / replay after `running` with a
live lease / replay after `done` / token after `queuedUntil` / extra body keys → nothing changes in Blobs and no
budget is reserved; a Netlify-style retry after a crash (expired lease) continues; a poll response never contains
`runTokenHash`; `agents-jobs` with a forged `Host` header still calls `URL`.

## 4. Approve → commit → redeploy

1. The UI shows each proposal as a **diff** (fetch the current file from GitHub and diff client-side).
   It shows the path list, rationale, agent, model and token cost.
2. The owner clicks **Approve** → `POST /api/agents/approve {proposalId, expectedBaseSha}`.
3. The Function **re-checks everything server-side**: login and role (§5.3), `Origin`, proposal status
   `pending`, path allow/deny lists (§5.8), size and count limits, and that `main` has not moved
   (`expectedBaseSha`). If it has moved, the proposal is shown as "stale, re-run".
4. Commit **atomically** with the Git Data API (multi-file, one commit):
   `GET /git/ref/heads/main` → `POST /git/blobs` (per file) → `POST /git/trees` (`base_tree` = head tree) →
   `POST /git/commits` (`parents: [head]`, message includes the proposal id + agent name) →
   `PATCH /git/refs/heads/main` (`force: false`). For a single file, `PUT /repos/{o}/{r}/contents/{path}`
   (with `sha` of the current file when updating) is simpler, but parallel Contents API writes conflict,
   so prefer the Git Data API.
5. Netlify continuous deployment builds on push to `main` → production redeploy. (If the repo is
   not linked, POST to a **build hook** instead.) Record `{commitSha, deployUrl}` on the proposal
   (status `committed`).
6. **No branch, no deploy preview, no Promote (D2).** Deploy Previews are turned off in Netlify.
   Safeguards instead: the deny list, size/count caps, the diff review, a secret scan and the test
   suite in the Netlify build (a failed build never publishes, so production keeps the last good
   deploy), and **rollback** = Netlify instant rollback plus a revert commit made the same way.
7. The repo is public (D15): the commit message, the diff and the proposal rationale become public the moment
   Approve succeeds. They must never contain user data (the console never receives datasets anyway) or secrets
   (the diff screening in §5.8 flags key-like strings).

## 5. Security

### 5.0 What changed on 2026-12-11 (D15, D17)

| Before | Now | Effect on the rules from interview 04 |
|---|---|---|
| No end-user accounts; Supabase only behind `/agents` | Optional accounts for everyone: email/password and Google, with **open sign-up** | R2: "public sign-ups off" is gone. Nobody may become `super_admin` by signing up (§5.2) |
| Role in `app_metadata.role` | Role in **`public.profiles.role`** (default `user`, RLS) | R2: the role check reads `profiles`, never `user_metadata` (§5.3) |
| Supabase reachable only from `/agents` | Login UI on **public pages** | R7: the public CSP must reach Supabase Auth. Preferred: same-site `/auth/v1/*` rewrite, so `connect-src 'self'` stays (§5.4) |
| Two Anthropic workspaces | **One workspace, $10/month**; daily budgets 100k / 300k in Blobs | R10/R11: per-path budgets are enforced only by our Blobs counters (§5.11) |
| MFA for Approve: owner to decide | **No MFA in v1** | Compensating controls in §5.6 |
| Repo visibility: open | **Public** | Secrets never committed; prompts only in the Functions bundle; GitHub push protection (§5.12) |

### 5.1 Threat model in one table

| Asset | Attacker | Attack path | Main controls |
|---|---|---|---|
| `main` branch (production) | Anyone on the internet | Sign up → try to reach `/api/agents/approve` | Role check on every request (§5.3); nobody can self-promote (§5.2); owner id pin |
| `main` branch | Prompt injection in repo text | Agent proposes a change that widens its own power or leaks secrets | Agents only propose; deny list; diff screening; human Approve; empty-env build (R1) |
| `GITHUB_TOKEN`, Anthropic keys | Malicious code in an approved test or dependency | Read env during `npm test` in the build | **Empty build environment (R1)**; keys never in `dist/` (scan) |
| Anthropic credit ($10/month) | Bots on `/api/insights`; a stolen owner session | Burn tokens | Rate limits, daily budgets, monthly agent cap, workspace limit (§5.11) |
| User files (privacy promise) | Injected or supply-chain script in our origin | Send file contents off-site | `connect-src 'self'`; Supabase auth via our own origin; canary test incl. `/auth/v1` bodies (§5.4) |
| Owner's account | Phishing, password reuse | Log in as the owner | Google sign-in with Google 2-Step for the owner; fresh-login check for Approve (§5.6) |
| Owner's session after sign-out | Someone with a copied access token | Replay it before `exp` | `getUser` on every state-changing console request; 900 s JWT expiry (§5.3) |
| Anthropic credit, console budget | Anyone on the internet | POST to the public `/.netlify/functions/job-background` URL | Per-job run token, hash in Blobs, single claim with `onlyIfMatch` (§3.1) |
| End-user accounts | Password or code guessing | Brute-force the typed email code through the proxy | Supabase per-IP limits that survive the proxy and ignore forged `X-Forwarded-For` (T7) |

### 5.2 Accounts and roles: why a new user can never become `super_admin` (D17)

Four independent locks. Any one of them is enough to stop self-promotion; all four are required.

1. **The sign-up trigger never reads user input.** `handle_new_user()` runs `after insert on auth.users` and
   inserts only `id`. The `role` column takes its default `'user'`. It never reads `raw_user_meta_data`.
   *Attack it blocks:* `supabase.auth.signUp({ email, password, options: { data: { role: "super_admin" } } })`
   stores `role` in **user_metadata**, which the trigger ignores.
2. **RLS and grants make `profiles` read-only for users.** RLS is on. The only policy is `select` of one's own
   row (`(select auth.uid()) = id`). `anon` and `authenticated` have **no** `insert`, `update` or `delete`
   privilege at all (Supabase's default privileges grant everything on new public tables, so the migration must
   `revoke all` first, then `grant select`). *Attack it blocks:* `PATCH /rest/v1/profiles?id=eq.<me>
   {"role":"super_admin"}` with the user's own token → `permission denied`.
3. **A guard trigger stops role changes from anyone except the owner's SQL session.** `before insert or update`
   raises unless `current_user` is `postgres` or `supabase_admin` (the dashboard / SQL editor). *Attack it blocks:*
   a later, mistaken migration that adds an update policy (for example for a display name) still cannot be used
   to change `role`.
4. **Nothing reads `user_metadata` or `app_metadata` for authorization.** Not the trigger, not a token hook,
   not a Function. And there is **no secret / service-role key anywhere**, so no server path can write the role
   either. The **only** way to grant the role is the owner running SQL (or the Table editor) in the Supabase
   dashboard:
   `update public.profiles set role = 'super_admin' where id = '<owner uuid>';`

Defence in depth on top: console Functions also require `sub === AGENTS_OWNER_USER_ID` (§5.3), so even a
wrongly promoted second account is refused.

**Sketch for SA1 (supabase-auth-engineer owns the final migration in `docs/11` and `supabase/`):**

```sql
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'user' check (role in ('user', 'super_admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
revoke all on public.profiles from anon, authenticated;            -- undo Supabase's default grants
grant select on public.profiles to authenticated;
create policy "read own profile" on public.profiles for select to authenticated
  using ((select auth.uid()) = id);                                -- no insert/update/delete policies

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id) values (new.id);  -- role = default 'user'; raw_user_meta_data never read
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create function public.guard_profile_role() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user not in ('postgres', 'supabase_admin') and
     ((tg_op = 'INSERT' and new.role <> 'user') or
      (tg_op = 'UPDATE' and new.role is distinct from old.role)) then
    raise exception 'profiles.role can only be changed by the owner (SQL editor / dashboard)';
  end if;
  return new;
end $$;
create trigger profiles_role_guard before insert or update on public.profiles
  for each row execute function public.guard_profile_role();
```

Result of running this sketch on PostgreSQL 16 with a mocked `auth` schema (roles `anon`/`authenticated`,
`auth.uid()` read from `request.jwt.claims` as PostgREST sets it, Supabase-style default grants) on 2026-12-11:

| Test | Result |
|---|---|
| Sign-up whose user_metadata says `role: super_admin` | profile role = `user` |
| Attacker selects `profiles` | sees 1 row (their own) |
| Attacker updates own role / inserts a row / deletes own row | `permission denied for table profiles` (each) |
| `anon` selects `profiles` | `permission denied` |
| A later mistaken `grant update` + update policy, then attacker updates role | blocked by the guard trigger |
| Owner runs the `update` in the SQL editor (`postgres`) | owner = `super_admin` |

Still to check on a real Supabase project (QA1/SA1): that GoTrue's insert into `auth.users` fires the trigger
with `current_user = postgres` (security definer owner) and that the dashboard Table editor runs as `postgres`
or `supabase_admin` (verify); that no other table in `public` exists without RLS (the publishable key can reach
every exposed table).

**Supabase project settings (security baseline, SA1 to record exact paths; verify):**
- **Confirm email: on.** Otherwise anyone can create accounts on addresses they do not own.
- **Site URL** = the production origin. **Redirect URLs** = exact URLs only (§5.5), no `**` wildcards.
- Access token (JWT) expiry: keep the default 1 hour or shorter; the Functions re-check on every request.
- **Email sending:** Supabase's built-in email service is meant for testing and, as far as I know, only sends
  to the project team's own addresses and at a very low hourly rate (verify). If so, public email sign-up and
  "forgot password" cannot work for real users without a **custom SMTP provider**, which would be a new third
  party. This is an owner question (see Open questions).
- Bot protection (CAPTCHA) would need a third-party script and widen `script-src`/`frame-src`. Not in v1;
  watch the sign-up rate in the Supabase dashboard instead.

### 5.3 The login check in every console Function (R2, D17; **settled in VS2**)

**Decision (VS2, 2026-12-11), for the orchestrator to record in `decisions.md`:**
> Every `/api/agents/*` Function checks, on every request and in this order: `Origin` (state-changing methods),
> the bearer token verified with `jose` against the project JWKS (ES256 pinned, `iss`, `aud: authenticated`,
> `exp`), `sub === AGENTS_OWNER_USER_ID`, then `role === 'super_admin'` read from the caller's **own**
> `public.profiles` row with the caller's token and the publishable key under RLS (**option A**). No custom access
> token hook in v1. State-changing requests also call `auth.getUser(token)` so a signed-out session is refused.
> Any lookup error fails closed (503). No secret key anywhere.

Order, on **every** request to `/api/agents/*` (`agents-list`, `agents-chat`, `agents-jobs` incl. polls and
cancel, `agents-proposals`, `agents-approve`). Cheap local checks run first; network checks last.

| # | Check | Fail |
|---|---|---|
| 1 | Method is one the route allows | 405 |
| 2 | **`Origin`** for POST/PUT/PATCH/DELETE: present and `=== process.env.URL` (moved first: no network, and a cross-site POST never reaches the JWKS or PostgREST) | 403 |
| 3 | Token only from `Authorization: Bearer <access token>` (never a cookie or query string); length ≤ 8 KB | 401 |
| 4 | `jose.jwtVerify(token, JWKS, { algorithms: ['ES256'], issuer: VITE_SUPABASE_URL + '/auth/v1', audience: 'authenticated', clockTolerance: 30 })`. `JWKS = createRemoteJWKSet(new URL(VITE_SUPABASE_URL + '/auth/v1/.well-known/jwks.json'))` at **module scope** (cached; re-fetched on an unknown `kid`, so key rotation works). The issuer comes from the env value, **never** from `location.origin` or the request host (T3). If the project publishes RS256 instead, pin `['RS256']`; never take `alg` from the token. Not `auth.getClaims()`: it checks signature and `exp` only, not `iss`/`aud` [example 03] | 401 |
| 5 | Claims: `role === 'authenticated'`, `is_anonymous !== true`, `sub` is a UUID | 401 |
| 6 | **Owner pin:** `sub === AGENTS_OWNER_USER_ID`. **If the variable is unset or not a UUID: 503 for everyone** (fail closed; never "no pin configured, skip") | 403 / 503 |
| 7 | **Role, option A:** supabase-js with the publishable key, `global.headers.Authorization = 'Bearer ' + token`, `auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }`, 3 s timeout; `from('profiles').select('id, role').eq('id', sub)`. Require **exactly one row** with `id === sub` and `role === 'super_admin'`. 0 rows (deleted user), another role, 2+ rows → 403. PostgREST 401 (token refused) → 401. Timeout, network error, 5xx → **503** | 403 / 401 / 503 |
| 8 | **State-changing requests only** (chat turn, job create/cancel, proposal store, Approve): `auth.getUser(token)` (`GET /auth/v1/user` on `VITE_SUPABASE_URL`), and `data.user.id === sub`. Closes the signed-out-token window (§4.5 of docs/11, below) for every action that spends money or changes state | 401 (`session_not_found`, `user_not_found`, `bad_jwt`) / 503 |
| 9 | Approve only: the fresh-login check (§5.6) | 401 "sign in again" |

- The role is **not cached** across requests. One user, a few requests a minute: the round trip does not matter,
  and an instant demotion does.
- Functions call `https://<ref>.supabase.co` directly (Functions are not under the CSP), not through our
  `/auth/v1/*` rewrite, and never `/rest/v1` through a rewrite.
- Log only the outcome code and which step failed. Never the token, never claims other than `sub`.
- **Never** read the role from `user_metadata`. `app_metadata.role` is no longer the source of truth (D17).
- Public Functions stay anonymous (D19, §5.13): `/api/insights` and `/api/worldbank` run none of this.

#### Why option A, not option B (the custom access token hook)

| | **A. JWKS verify, then read own `profiles` row under RLS (chosen)** | **B. Custom access token hook puts the role in a claim (rejected for v1)** |
|---|---|---|
| How | Step 7 above. RLS returns only the caller's row | A Postgres function run by `supabase_auth_admin` copies `profiles.role` into a `user_role` claim; the Function reads the claim |
| Network per request | One call to PostgREST (≈ 50–150 ms; one user) | None after the JWKS is cached |
| Demotion / deletion | **Immediate** (0 rows or `user` → 403) | Only after the next token refresh (up to the JWT expiry) |
| Second verifier | Yes: PostgREST verifies the token again, so a bug in our step 4 alone does not let a forged token through | No |
| New privileged code | None | A function with a `select` grant and an RLS policy for `supabase_auth_admin`. A bug there mints `super_admin` for every user |
| Failure mode | Supabase REST down → console 503, public app unaffected | A hook error blocks **every** login, public users included |
| Dashboard config / plan | None | Enable the hook; Free-plan availability unverified |

*Attack path that decides it:* with B, one wrong line in the hook (for example `raw_user_meta_data->>'role'`,
which supabase-auth-engineer's mutation test proved is an easy mistake) makes every open sign-up an owner token
that our Function would accept until the pin stops it. With A the worst bug in our own code is still caught by
PostgREST and RLS. Option B is reconsidered only if a future feature needs the role inside the token.

*Rejected:* `auth.getUser(token)` **as the role check** (it proves the user and session exist, not the role);
anything that needs the secret key (D17); reading `app_metadata` (superseded by D17); a role cache longer than
the request.

#### Residual risks (docs/11 §4.5), with the decision for each

| Risk | Attack path | Decision | Severity after |
|---|---|---|---|
| **Signed-out token still valid until `exp`** | The owner signs out on a shared or lost device; someone who copied the access token from that browser's localStorage replays it within the hour | **Step 8:** every state-changing console request calls `getUser`. auth-js 2.120.0 notes that the Auth server answers **403 `session_not_found`** for a missing session since auth v2.150.0 (seen in `signOut`'s handling, [pkg]); that `GET /user` behaves the same is **(verify)**, test N16. Read-only GETs (list, poll) stay JWT + role only: they expose repo text that is public anyway and job output. **JWT expiry: 900 s** (docs/11 Q6; owner sets it in the dashboard) to shorten that read window and any stolen-token window. If N16 shows `getUser` still accepts a signed-out token, Approve falls back to the 12 h fresh-login rule alone and the owner is told to use "sign out everywhere" (`scope: 'global'`) on any shared device | Low |
| Stolen live owner session (XSS, malware) | Same token, session still alive | Owner pin and role cannot help. Controls in §5.6: Google with 2-Step, fresh login for Approve, human diff review, deny list, build tests, rollback | Medium (unchanged; MFA on the roadmap) |
| Supabase Auth or REST outage | n/a | Console 503 (fail closed). Public app unaffected (no account needed, D17) | Accepted |
| Owner deleted or demoted by mistake | Owner runs the wrong SQL | 403 at once (option A). `delete_my_account()` refuses `super_admin` (§5.15) | Low |

**Negative tests (QA1; each must hold on every console Function):**

| Request | Expected |
|---|---|
| No token / expired / signed by another key / `alg: none` / HS256-swapped / tampered payload | 401 |
| Valid token of a normal signed-up user | 403 |
| Valid token whose user_metadata says `role: super_admin` | 403 |
| User who tried `PATCH /rest/v1/profiles` on their own role first | PATCH refused; console 403 |
| A second account promoted to `super_admin` by mistake (not the pinned owner id) | 403 |
| Owner token, wrong `Origin` on a POST | 403 |
| Owner token, Supabase REST unreachable | 503, nothing done |
| `AGENTS_OWNER_USER_ID` unset or not a UUID, owner token | 503 for everyone |
| Owner signs out, the old token replays a chat turn / job create / Approve before `exp` (N16) | 401 (`getUser` step) |
| Owner signs out, the old token replays `GET list` / a poll before `exp` | 200 (documented, accepted; §5.3 residual table) |
| Owner demoted or deleted by SQL, same token | 403 at once |
| Token of another Supabase project with `user_role: super_admin` | 401 |
| Owner token, correct `Origin` | 200 |

### 5.4 Login on public pages and the CSP (R7 revisited, D15)

**The problem.** Login, sign-up and "forgot password" are now on public pages. supabase-js calls
`<base URL>/auth/v1/...` with `fetch`, so the public CSP `connect-src 'self'` would block it, and two CSP
headers on one response cannot fix it (the browser enforces both, so the stricter wins).

**Preferred: same-site rewrite of `/auth/v1/*` (D15 allows it if tested).**

```toml
# netlify.toml (netlify-engineer drafts it in docs/07; order matters: before the SPA fallback)
[[redirects]]
  from = "/auth/v1/*"
  to = "https://<ref>.supabase.co/auth/v1/:splat"
  status = 200
  force = true
```

The browser creates the client with **our own origin** as the base URL:
`createClient(location.origin, VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { flowType: "pkce" } })`.
supabase-js builds its auth URL as `new URL("auth/v1", baseUrl)` (checked in 2.120.0), so every auth call goes
to `https://<site>/auth/v1/...`, which is `'self'`. **Only `/auth/v1/*` is proxied**, plus, optionally, the one
exact path `/rest/v1/rpc/delete_my_account` (§5.15). The browser never calls any other `/rest/v1` path,
`/storage/v1` or `/realtime/v1`: the UI learns whether to show the "Agents" link by calling
`GET /api/agents/list` (403 for everyone but the owner). Functions call `https://<ref>.supabase.co` directly
(Functions are not subject to the CSP).

Side effects to accept: the session's localStorage key becomes `sb-<first label of our host>-auth-token`
instead of `sb-<ref>-auth-token` (supabase-js derives it from the base URL host; harmless).

**Rewrite test plan (netlify-engineer prototypes it in Phase B; QA1 owns the test; pass = all rows green):**

| # | Check | How | Pass |
|---|---|---|---|
| T1 | Proxy forwards `apikey` and `Authorization` headers and the JSON body | Email sign-up, log in, `getUser`, refresh, log out through `/auth/v1/*` in Playwright | All succeed; zero CSP violations; zero requests to `*.supabase.co` from the page |
| T2 | **PKCE code exchange** works through the proxy | Password reset and Google flow (T4) end with `POST /auth/v1/token?grant_type=pkce` on our origin | 200 and a session; `?code` removed from the URL afterwards |
| T3 | `iss` in tokens is unchanged | Decode an access token obtained via the proxy | `iss === https://<ref>.supabase.co/auth/v1` (the Functions pin this) |
| T4 | **Google OAuth** end to end | `signInWithOAuth({ provider: "google", options: { redirectTo: "https://<site>/account/callback" } })` from a button | Lands on `/account/callback`, session created. **`bad_oauth_state` anywhere in the flow = fail, path B** (the OAuth state lived in a cookie on our host and did not reach `supabase.co`; docs/11 §3.4). Any other T4 failure: report, not a path switch |
| T5 | 3xx from Supabase are passed to the browser, not followed by the proxy | `curl -sI "https://<site>/auth/v1/authorize?provider=google&redirect_to=..."` | `302` with `Location: https://accounts.google.com/...` (verify Netlify's behaviour) |
| T6 | Proxied auth responses are never cached (details below the table) | Headers of `/auth/v1/token` (POST), `/auth/v1/user` (GET with `Authorization`), `/auth/v1/verify`, `/auth/v1/authorize`; Netlify's cache-status header; `GET /auth/v1/user` with token A, then token B, twice each | No shared-cache hit (`Age` absent or 0, cache status never a hit) and **token B never gets A's body**. Record `Cache-Control`, `ETag`/`Last-Modified`, `Set-Cookie` and whether our `no-store` appears. Any hit on a token/user/verify response = fail, path B |
| T7 | Supabase auth **rate limits per IP** still apply per user, not to Netlify's egress IPs, **and cannot be reset by the client** | (a) Failed logins / `verifyOtp` with wrong codes from IP A until limited, then 1 attempt from IP B. (b) From IP A, repeat with a forged `X-Forwarded-For: 203.0.113.<n>` (and `X-Real-IP`) that changes each time | (a) B is not blocked. (b) A **stays** blocked. If (a) fails, one attacker locks everyone out; if (b) fails, an attacker resets the limit per request and can **brute-force the typed email code** (§5.5) and passwords. Either = fail, path B |
| T8 | The service worker never touches `/auth/v1/*`, `/rest/*` or `/account/*` (`/account/callback`, `/account/confirm`, `/account/reset`) | DevTools → Network "from ServiceWorker" column; offline reload of each account route with a stale `?code=` or `token_hash` | Network-only; no navigation fallback to a cached `index.html` with a stale `?code` or `token_hash` |
| T9 | Exactly one CSP header on every route; **no proxied response is HTML** | `scripts/check-headers.sh` (docs/07) on `/`, `/agents`, `/account/callback`, `/assets/<worker>.js`; plus `/auth/v1/health`, `/auth/v1/nope`, `/auth/v1/verify?type=x`, `/auth/v1/authorize` with a bad `redirect_to` | One CSP on every page and asset. Every `/auth/v1/*` reply is JSON or a 3xx, **never `text/html`** (a proxied HTML page would run on our origin without our CSP; see below). An HTML reply = fail: narrow the rewrite to the exact endpoints (below) and re-run, else path B |
| T10 | Canary (R8) covers auth traffic | Canary file loaded, then sign up / log in | No canary marker in any `/auth/v1/*` request body |
| T11 | Real phones | iPhone Safari, iPhone installed PWA, Android Chrome, Android installed PWA | Email login (link and typed code) and Google login complete (see the iOS note in §5.5) |
| T12 | Optional exact-path rewrite `/rest/v1/rpc/delete_my_account` (§5.15; docs/07 owns the steps) | As in docs/07 T12, with one change: the `GET` on the exact path is a **pass/fail** row, not "record" | (a)–(c) as docs/07; **(d) a `GET` (and `HEAD`) on the exact path deletes nothing** (PostgREST runs GET in a read-only transaction and the function is `volatile`). Fails only the deletion feature, not the path |

**Decision rule (VS2, confirms docs/07):** if T1–T10 pass, keep one CSP with `connect-src 'self'` everywhere
(path A). **Path B if any of: T2, T5, T6 (a shared-cache hit on an auth response), T7 (a or b), or T4 with
`bad_oauth_state`.** I confirm netlify-engineer's `bad_oauth_state` addition: it is the specific, expected way the
split "authorize through the proxy, callback direct to supabase.co" breaks, it cannot be fixed without a paid
custom domain, and retrying with tweaks would only hide it. I add T6 and T7(b): a cached token response or a
spoofable rate limit is a security failure, not a bug to work around. T3 failing (an `iss` that is not
`https://<ref>.supabase.co/auth/v1`) stops the test and comes back to VS: never "fix" it by pinning our own host
as the issuer. T9 failing (proxied HTML) first narrows the rewrite (below), then path B. T12 never decides the
path.

**T6 and the inert header rule (netlify-engineer's note).** Netlify's docs say `[[headers]]` rules are not applied
to proxied responses, so our `Cache-Control: no-store` on `/auth/v1/*` is probably **inert**: the browser and
Netlify's CDN see only the headers Supabase sends. What that means:
- Our rule is not a control. **Keep it** (harmless, and correct if Netlify ever applies it), but no test may pass
  *because* of it, and no doc may cite it as the protection.
- The real protections are then (1) what Supabase sends (an OAuth token endpoint is expected to send
  `Cache-Control: no-store`, RFC 6749 §5.1 (verify for Supabase)); (2) HTTP caching rules: a POST reply
  (`/token`, `/signup`, `/verify`, `/logout`) is not stored without explicit freshness, and a shared cache must
  not store a reply to a request with `Authorization` (`/user`) unless the reply says `public`/`s-maxage`
  (RFC 9111 §3.5); (3) whether Netlify's CDN caches proxied replies at all (verify); (4) our service worker never
  touching `/auth/v1/*` (T8, our own control).
- So **T6 must prove the outcome, not the header:** no cache hit on a repeated request, `Age` absent/0, the
  two-token test, and a record of `Cache-Control`, validators and `Set-Cookie`. If Supabase sends no
  `Cache-Control` and no hit is ever seen, that passes (record it, re-run T6 after any Netlify or Supabase change).
  If any token, user or verify reply is served from a shared cache: **fail, path B**. There is no fix inside our
  rules: a Function or Edge Function to rewrite headers would be a new server path (D0) and needs an owner
  decision.
- Same reason for T9: proxied replies carry **no CSP and no `nosniff`** from us. *Attack path:* if any
  `/auth/v1/*` path returned HTML (a gateway error page, a bot-challenge page, a reflected `redirect_to`), it
  would run in our origin with no CSP and could read the session in localStorage. Hence "never `text/html`".

**Hardening (recommended for path A, docs/07 to apply):** proxy only the endpoints supabase-js 2.120.0 uses,
each as its own exact rule, instead of `/auth/v1/*`: `signup`, `token`, `logout`, `user`, `recover`, `verify`,
`resend`, `authorize`, plus `health` for the smoke test (`otp` only if a code is ever *sent* by API, which v1 does
not do). Everything else under `/auth/v1/` then gets the docs/07 404 guard. Less proxied surface, fewer chances
of a proxied HTML page, and the admin/SSO/MFA endpoints are not reachable through our origin. Re-run T1, T2, T4
after the change. Medium severity if not done; not a release blocker if T9 passes.

**Fallback (if the rewrite fails a test): login lives on its own entries; the data pages keep `'self'`.**
- Login, sign-up, reset and the three return routes (`/account/callback`, `/account/confirm`,
  `/account/reset`; the same URLs as in path A, so the Supabase allow list and Google's redirect URI do not
  change) move to a separate HTML entry (`account.html` at `/account/*`, built like Ines's `agents.html`). `/account/*` and `/agents/*` get **one** CSP with
  `connect-src 'self' https://<ref>.supabase.co`. The public data pages (`/`, `/clean`, `/dashboard`, `/kit`,
  `/learn`) and **`/assets/*`** (the DuckDB worker takes its CSP from its own script response) keep
  `connect-src 'self'`.
- Public pages show "Log in" as a **link** (a navigation) and do not load supabase-js; they may read the
  "signed in as" hint from localStorage without any network call.
- The `/account` bundle never imports the data engine and never reads uploaded files.
- **Last resort (owner decision needed):** add the Supabase origin to `connect-src` on all pages.

**Effect on R7 (wording confirmed in VS2; it matches docs/07).** R7 is: *"`connect-src 'self'` on every page and
on `/assets/*`. The only same-origin paths that leave Netlify are `/api/*` (our Functions) and `/auth/v1/*`
(Supabase Auth, accounts only), plus, only if the owner accepts account deletion and T12 passes, the one exact
path `/rest/v1/rpc/delete_my_account`. There is never a `/rest/v1/*` rewrite."* The `/learn` self-check (R9)
must say plainly that `/auth/v1/*` requests go to Supabase and carry only email, password, codes and OAuth
codes, and, if shipped, that the delete call carries nothing but the request to delete the signed-in account.

**Residual risk (Medium), and it is the same with the rewrite and with the fallback.** A script that already
runs in our origin (XSS or a compromised dependency) could sign up an account the attacker controls and put
file contents into its **user_metadata** (`signUp` / `updateUser({ data })`), then read it back later. CSP cannot
block this, because the auth endpoints must stay reachable. Controls:
1. Prevent script execution first: `script-src 'self' 'wasm-unsafe-eval'`, no inline scripts, lockfile,
   `npm audit`, minimal dependencies (R12).
2. Our code never sends `options.data` in `signUp` or `data` in `updateUser`: a lint rule plus a unit test on
   the auth wrapper, and the wrapper lives under `src/app/api/` (denied to the console, §5.8).
3. The canary test (T10) asserts no file data in any `/auth/v1/*` body.
4. Optional, SA1 to assess: a Supabase *before user created* hook that rejects sign-ups with non-empty
   user_metadata (verify availability).

### 5.5 Google OAuth, PKCE and redirects

**Configuration**
- **Google Cloud console**, OAuth client type *Web application*:
  - **Authorized redirect URI:** exactly `https://<ref>.supabase.co/auth/v1/callback`, and nothing else.
    Supabase builds the Google `redirect_uri` from its own project URL, not from our proxy, so this stays the
    `supabase.co` address even with the `/auth/v1/*` rewrite (verify in T4).
  - **Authorized JavaScript origins:** not needed for the redirect flow. Leave empty, or only our origin.
    We do **not** use Google One Tap or the Google Identity Services script (it would need
    `script-src https://accounts.google.com` and `frame-src`, and it loads a third-party script on our pages).
  - Scopes: `openid email profile` only.
  - The Google **client secret** goes into the Supabase dashboard (Auth → Providers → Google) only. Never in
    Netlify env vars, never in the repo. Rotate it in both places if it leaks.
- **Supabase URL configuration** (verify exact labels):
  - Site URL = `https://<site>`.
  - Redirect URLs allow list, **exact entries only** (aligned with docs/11 §3.3 in VS2; the same three in path
    A and path B): `https://<site>/account/callback` (Google return), `https://<site>/account/confirm`
    (sign-up `emailRedirectTo`) and `https://<site>/account/reset` (reset `redirectTo`). The old
    `/auth/callback` and `/auth/reset` names are retired: app routes stay out of the `/auth/v1/*` proxy prefix.
    No `**`
    wildcards: Deploy Previews are off (D2), so there is nothing to wildcard, and a wildcard on a host that later
    serves user-controlled paths becomes an open redirect for codes. `http://localhost:*` only in a separate
    development project, never in production.
- **supabase-js:** set `flowType: "pkce"` explicitly. In 2.120.0 the default is `"implicit"`, which returns
  `access_token` and `refresh_token` in the URL fragment. Keep `detectSessionInUrl: true` on the callback route.

**What happens in the browser (checked in the 2.120.0 source)**

| Step | Request | Kind | CSP directive involved |
|---|---|---|---|
| 1 | supabase-js creates a `code_verifier`, stores it in localStorage (`<storageKey>-code-verifier`), and calls `window.location.assign("<base>/auth/v1/authorize?provider=google&redirect_to=…&code_challenge=…&code_challenge_method=s256")` | top-level navigation | none (navigations are not governed by `connect-src`; `form-action` does not apply because no form is submitted) |
| 2 | Supabase → `302` to `accounts.google.com` | navigation | none |
| 3 | Google → `302` to `https://<ref>.supabase.co/auth/v1/callback?code=…&state=…` (directly, not through our proxy) | navigation | none |
| 4 | Supabase checks `redirect_to` against the allow list → `302` to `https://<site>/account/callback?code=<auth code>` | navigation | none |
| 5 | supabase-js sends `POST <base>/auth/v1/token?grant_type=pkce` with the code and the verifier | `fetch` | **`connect-src`** (`'self'` with the rewrite) |
| 6 | supabase-js removes `code` from the URL with `history.replaceState` | none | none |

Consequences:
- **`connect-src`:** only step 5 (and later refreshes, `getUser`, logout) needs it. Never add
  `accounts.google.com` to any directive.
- **`form-action 'self'`:** keep it. "Continue with Google" must be a **button** that runs JS, not a `<form>`
  submit: Chromium also applies `form-action` to redirects that follow a form submission, so a form would be
  blocked at step 2. The email/password form must `preventDefault()` and use `fetch` through supabase-js.
- **Navigations:** CSP does not limit top-level navigations, so the controls on where users are sent are the
  Supabase redirect allow list and our own callback page: after the exchange it may only route to an internal
  path (a `next` value must start with `/` and not `//` or `/\`), never to a URL from the query string.
- **Why PKCE:** with the implicit flow, the tokens sit in the URL fragment, browser history and any script on
  the callback page. With PKCE, the URL only holds a one-time code that is useless without the verifier in our
  origin's storage. `Referrer-Policy: strict-origin-when-cross-origin` plus no third-party requests means the
  code is not leaked in `Referer` either.
- `frame-ancestors 'none'` stays; no popup flow, so no `Cross-Origin-Opener-Policy` change is needed.

**Email links: `token_hash` plus a typed code (docs/11 §2.4; reviewed and accepted in VS2).** With PKCE, the
default email link ends in a `?code=` that only the browser holding the verifier can exchange, which fails on
another device, in the installed iPhone PWA (separate storage from Safari, verify) and after a mail scanner has
used the link. Settled approach:
1. The **Confirm signup** and **Reset password** templates link to
   `{{ .SiteURL }}/account/confirm?token_hash={{ .TokenHash }}&type=email` and
   `{{ .SiteURL }}/account/reset?token_hash={{ .TokenHash }}&type=recovery` (template variable names: verify).
   The page calls `verifyOtp({ token_hash, type })`, which needs no verifier.
2. **Verify only after a tap** ("Confirm my email"; on reset, "Save password"), never on load, so a scanner's GET
   or JS run does not use up the token. Read `token_hash` and `type` once, then remove them with
   `history.replaceState`. Accept only `type=email` on `/account/confirm` and only `type=recovery` on
   `/account/reset`; anything else shows the "link no longer works" state.
3. The same email shows the code (`{{ .Token }}`). The app offers "Enter the code":
   `verifyOtp({ email, token, type: 'email' | 'recovery' })`. The UI reads the code length from config, never a
   literal "6".
4. `{{ .SiteURL }}`, never `{{ .RedirectTo }}`, so the link host is always the configured site.

Security notes on this approach:
- **The typed code is a password-equivalent for reset.** Anyone who knows the email and guesses the code gets a
  session and can set a new password. *Attack path:* script `verifyOtp` with every 6-digit code. Defences:
  Supabase's per-IP verify rate limit, **which must survive the proxy and must not be resettable with a forged
  `X-Forwarded-For` (T7b)**; OTP expiry ≤ 1 h (owner setting, docs/11 §2.5); a longer code if the dashboard
  allows it (8 digits; verify the setting). QA1 adds N34: N wrong codes for one email from one IP → limited, and
  the right code afterwards still needs to be within the limit window (records Supabase's behaviour).
- `token_hash` in the query string reaches Netlify's CDN logs, not any third party (`Referrer-Policy:
  strict-origin-when-cross-origin`, no third-party requests). It is single-use and short-lived: accepted (Low).
  Putting it in the fragment (`#token_hash=…`) would keep it out of logs too; optional, UX/SA1 may adopt it if
  `detectSessionInUrl` ignores that fragment (verify; it looks only for `access_token`/`error_description`).
- The reset page must not show which email the token belongs to before the tap.
- Google sign-in is still a same-browser PKCE redirect (§3.5 of docs/11): in the installed iOS PWA, show "Open
  in Safari to use Google" and offer email + code until T11 proves otherwise.

### 5.6 No MFA in v1 (D15): compensating controls

Without MFA, the owner's password is the last lock on `main`. Attack path: phishing or password reuse →
attacker logs in as the owner → Approves a malicious proposal → it is live after the build. Controls:
1. **The owner signs in to `/agents` with Google**, and the Google account has 2-Step Verification on. This
   gives real second-factor protection without Supabase MFA. Do not set a password on the owner account
   (recommended; owner to confirm).
2. `sub === AGENTS_OWNER_USER_ID` on every console call (§5.3).
3. **Fresh login for Approve:** the access token's `amr` claim lists sign-in methods with timestamps. Approve
   requires a sign-in within the last 12 hours; otherwise the UI asks the owner to log in again. (QA: verify
   `amr` timestamps survive refreshes.)
4. Approve still needs a human diff review, the deny list holds even for the owner's own session, and the
   build's tests and secret scan run before publishing. Rollback is instant.
5. MFA (`aal2` for Approve) stays on the roadmap; the verifier in `knowledge/security-privacy-expert/examples/03`
   already exposes `aal`.

### 5.7 GitHub token (unchanged, D3)

- **Fine-grained personal access token**, **Only select repositories → this repo**, **Contents: Read and
  write** (Metadata: read is automatic). Nothing else: no Workflows, Actions, Administration or Secrets.
  **90-day expiry**, reminder 2 weeks before (an Orchestrator task). Approve fails closed when it expires.
- The token's owner account has 2FA. The token is never logged.
- Tokens cannot be scoped to paths, so **path restrictions are enforced by our Function** (below).
  Approve pushes straight to `main` (D2), so do **not** add a ruleset that requires PRs on `main`.
- If it leaks: revoke and reissue; check recent commits on `main`; Netlify instant rollback.

### 5.8 Path allow/deny lists (server-side, when storing a proposal **and** at Approve)

Review requested in interview 01 (risk 3) and gap G4 from interview 04. **Updated list:**

```ts
const ALLOW = ["src/**", "tests/**", "docs/**", "public/locales/**"];
const DENY  = [
  ".claude/**", "CLAUDE.md", "knowledge/**", "docs/decisions.md",          // self-modification
  "netlify/**", "netlify.toml", ".github/**", "scripts/**", "vite.config.*", // Functions, headers/CSP, CI, build
  "package.json", "package-lock.json",                                     // dependencies
  "**/.env*", "**/*.pem", ".git/**", "**/node_modules/**",                 // secrets, tooling
  // added 2026-12-11 (VS1):
  "src/contracts/**",        // G4: the insights payload schema shared by browser and Function
  "src/insights/payload/**", // G4: PII masking and small-cell suppression
  "src/app/api/**",          // G4: the only fetch() code, incl. the Supabase client wrapper (D17)
  "src/sw/**",               // the service worker source (could cache /api/* or /auth/*; path set by PW1/frontend)
  "supabase/**",             // SQL migrations: profiles, RLS, triggers, hooks (D17)
  "**/_headers", "**/_redirects", // Netlify control files (a second CSP or a new proxy rule)
  "index.html", "agents.html",    // HTML entries (meta tags, script entry points)
];
```

- **Deny wins**, matched case-insensitively. Paths are normalised first; `..`, absolute paths, backslashes,
  control characters, NUL and non-NFC names are rejected, not "fixed". Caps: 20 files, 200 KB, UTF-8 text only.
  A proposal with one bad path is rejected as a whole.
- **The Supabase client and all auth calls must live under `src/app/api/`** (for example
  `src/app/api/auth/`), so the deny list covers them. An approved change there could add `options.data` with
  file contents to `signUp` (the §5.4 residual risk) or turn the flow back to implicit.
- Why each group: changing Functions, build config, dependencies, CI or agent prompts could leak secrets at
  build or run time, or let an agent widen its own permissions. `CLAUDE.md`, `knowledge/**` and
  `docs/decisions.md` are what agents are told to trust, so editing them is self-modification by another route.
  The G4 paths decide what leaves the browser; an approved change could loosen the schema in the browser and the
  Function at once, which no schema check can catch.
- Checked on 2026-12-11 with the guard from `examples/02` and the new entries (picomatch, run in a scratch copy
  because the harness cannot resolve `picomatch` yet, gap G8): `src/contracts/x.ts`, `src/Contracts/x.ts`,
  `src/insights/payload/mask-pii.ts`, `src/app/api/insights.ts`, `src/app/API/auth/callback.ts`, `src/sw/sw.ts`,
  `supabase/migrations/0001_profiles.sql`, `src/_headers`, `docs/_redirects`, `index.html` → denied;
  `src/insights/templates/vi.ts`, `src/app/routes/clean.tsx`, `tests/e2e/login.spec.ts`, `docs/08-…md` → allowed.
- **Diff screening (R5):** under `tests/**`, and anywhere in `src/` outside `src/app/api/`, block
  `process.env`, `Netlify.env`, `import.meta.env`, `fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`, remote
  `import(`, `eval(`, `new Function(`, `supabase`/`createClient`, `localStorage` access to `sb-*` keys, and
  key-like strings (`sk-ant-`, `github_pat_`, `ghp_`, `sb_secret_`, `sb_publishable_` outside the env wrapper,
  `GOCSPX-`). Elsewhere, flag them for careful review.
- `read_file` / `search` allow list: everything except `**/.env*`, `**/*.pem` and `.git/**` (the repo is public
  anyway).

### 5.9 Review: the `/agents` CSP split (interview 01, ADR 0003)

Verdict: **approve the separate `agents.html` entry**, with these conditions.
- Its reason is no longer secrecy (the repo is public; prompts stay in the Functions bundle). It is **attack
  surface**: public pages never load the diff viewer, chat renderer or console code, and the console never loads
  the data engine.
- With the `/auth/v1/*` rewrite, `/agents` uses **the same CSP** as the public pages (`connect-src 'self'`).
  Under the fallback it shares the `/account/*` CSP. Either way: **exactly one CSP header per response**, so
  CSP must be set by non-overlapping `[[headers]]` rules (a `/*` rule plus an `/agents/*` rule both match
  `/agents` and would send two headers).
- `frame-ancestors 'none'` is **required** on `/agents` (clickjacking on Approve).
- Recommended for `/agents` only (test with React first): `require-trusted-types-for 'script'`, because it
  renders model output and diffs. Model output is always rendered as text, never with
  `dangerouslySetInnerHTML`.
- Redirect order (path A, as docs/07): `/auth/v1/*` (200, force); optionally the exact
  `/rest/v1/rpc/delete_my_account` (200, force) followed by the `/rest/*` 404 guard; `/api/*`; then
  `/agents/* → /agents.html 200`; then `/* → /index.html 200`. Path B drops the proxy rules and adds
  `/account/* → /account.html` after `/agents`. I recommend keeping the `/rest/*` 404 guard **even without** the
  rpc rule, so no `/rest/*` path can ever return the SPA's HTML 200.
- The service worker's navigation fallback must not answer `/agents/*`, `/account/*` (callback, confirm, reset),
  `/auth/v1/*` or `/rest/*`; all of them are network-only (T8).
- **Path switch (VS2):** T2, T5, T6, T7, or T4 with `bad_oauth_state` → path B (§5.4 decision rule). ADR 0003
  must list the same triggers.
- `/assets/*` keeps `connect-src 'self'` in every variant (the DuckDB worker's CSP comes from its script file).

### 5.10 Secrets and environment variables (one workspace, D15/D17)

**Key names, settled: two key variables, two API keys, both created in the one workspace.**
- `ANTHROPIC_INSIGHTS_KEY` (read only by `insights`) and `ANTHROPIC_AGENT_KEY` (read only by
  `agents-chat` and `job-background`).
- Why two keys in one workspace: **separate revocation** (a leaked console key is revoked without taking the
  public insights down, and the reverse), **per-key usage** in the Anthropic Console as a cross-check of our
  Blobs counters (verify that the usage view can group by key), and a smaller blast radius per Function.
- **`ANTHROPIC_API_KEY` must still never be set.** The original reason (bypassing the console workspace limit)
  no longer applies with one workspace, but two remain: the SDK picks that variable up silently, so a Function
  that forgets to pass its key would charge the wrong path and **skip that path's budget counter**, and a
  missing key should fail loudly, not fall back. The SDK's credential chain also reads `ANTHROPIC_AUTH_TOKEN`
  and profile/federation variables, so none of those is set either. Code rule: every client is built as
  `new Anthropic({ apiKey: requireEnv("ANTHROPIC_INSIGHTS_KEY") })` (or the agent key), and a CI grep fails on
  `new Anthropic()` without `apiKey`.

**Free plan reminder (G2):** every variable is visible to the build. That is why R1's **empty build
environment** is a blocker: `netlify.toml` runs the build with only `PATH`, `HOME`, `VITE_SUPABASE_URL` and
`VITE_SUPABASE_PUBLISHABLE_KEY`.

| Name | Read by | Purpose | Secret | Where | Rotation |
|---|---|---|---|---|---|
| `ANTHROPIC_INSIGHTS_KEY` | `insights` | API key #1 in the single workspace | **Yes** | Functions; kept out of the build (R1) | 90 days, at once if it may have leaked |
| `ANTHROPIC_AGENT_KEY` | `agents-chat`, `job-background` | API key #2 in the same workspace | **Yes** | Functions; kept out of the build | Same |
| `GITHUB_TOKEN` | `agents-*` (read tools, Approve) | Fine-grained PAT (D3) | **Yes** | Functions; kept out of the build | 90 days, reminder 2 weeks before |
| `GITHUB_TOKEN_EXPIRES_AT` | `agents-list` | Expiry banner and reminder | No | Functions | At each rotation |
| `GITHUB_REPO` | `agents-*` | `owner/repo` the token works on | No | Functions | Fixed |
| `VITE_SUPABASE_URL` | Functions (JWKS, issuer, `/rest/v1` role lookup); the browser only under the CSP fallback | `https://<ref>.supabase.co`. One value for both, so they cannot drift. With the rewrite, the browser uses `location.origin` instead | No (public) | Build and Functions | Fixed |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Browser (login on public pages, `/agents`); Functions (`apikey` header for the role lookup) | Supabase publishable key; safe in public because RLS protects every table | No (public by design) | Build and Functions | Rotate if abused |
| `AGENTS_OWNER_USER_ID` | Login check | The owner's Supabase user id, pinned on top of the role. **Now recommended, not optional** (open sign-up) | No | Functions | Fixed |
| `INSIGHTS_DAILY_TOKEN_BUDGET` | `insights` | `100000` (D15) | No | Functions | Owner adjusts |
| `AGENTS_DAILY_TOKEN_BUDGET` | `agents-chat`, `job-background` | `300000` (D15) | No | Functions | Owner adjusts |
| `AGENTS_MONTHLY_USD_CAP` (proposed) | `agents-chat`, `job-background` | Console's share of the $10 workspace limit, e.g. `8` (owner question) | No | Functions | Owner adjusts |
| `URL` (set by Netlify) | Every POST Function; `agents-jobs` | Site origin for the `Origin` check, and the **only** base for the `job-background` call (§3.1; never the request `Host`) | No | Automatic | n/a |

**Never set anywhere** (not in Netlify, not in the repo, not in `netlify.toml`):
- `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_PROFILE` and the federation variables (reasons above).
- `SUPABASE_SERVICE_ROLE_KEY`, any `sb_secret_…` key, `SUPABASE_JWT_SECRET` (D17; tokens are checked with the
  public JWKS).
- `SUPABASE_JWKS_URL` (derived from the project URL).
- The Google OAuth client secret (it lives only in the Supabase dashboard).

**Build secret scan** fails if `dist/` contains `sk-ant-`, `github_pat_`, `ghp_`, `sb_secret_`, `service_role`,
`GOCSPX-` or a file named `agents.json`. The browser only ever receives model text, diffs, ids and the two public
Supabase values.

### 5.11 Rate and spend limits under one workspace (D15)

**Three layers, inside out:**
1. **Per path, per day (our code, Blobs):** `budget/insights/<UTC date>` (100,000 tokens) and
   `budget/agents/<UTC date>` (300,000 tokens), strong consistency.
2. **Console per month (proposed, our code, Blobs):** `spend/agents/<YYYY-MM>` in micro-dollars, computed from
   `usage` × a price table in `netlify/functions/_lib/` (a denied path, so agents cannot raise it). The console
   stops at `AGENTS_MONTHLY_USD_CAP`.
3. **Workspace per month (Anthropic):** $10 for both paths together, set by the owner in the Claude Console.
   When it is reached the API refuses requests; insights fall back to templates, the console shows "monthly limit
   reached".

**Why layer 2 is needed.** The workspace limit cannot tell the two keys apart, so only our counters separate
the paths. Rough prices (`docs/05`, re-check before launch): a full console day (300k tokens on Opus 5.5, about
80 % input / 20 % output) costs about $2.16, so **the console alone can use up the $10 in about five busy
days**, after which public insights fall back to templates for the rest of the month. A full insights day on
Haiku costs about $0.02; even all-Sonnet fallback is about $0.36. Capping the console at, say, $8 keeps about $2
(thousands of Haiku insight calls) for the public app. The split is an owner question.

**How a counter is enforced (both paths):**
- **Reserve before the call:** `reserve = estimated input tokens (bytes / 3, rounded up) + max_tokens`. Read
  the counter with its ETag; if `used + reserve > budget` → refuse (insights: `{fallback: true}` → templates;
  console: 429 with "daily budget used up"). Else write `used + reserve` with `onlyIfMatch: etag`; retry on
  conflict (at most 5 times, then refuse).
- **Settle after the call:** replace the reservation with the real `usage` (same CAS loop). A crash between
  reserve and settle leaves the reservation counted, which fails safe.
- **What counts as a token (owner question; proposed default):** `input_tokens + cache_creation_input_tokens +
  cache_read_input_tokens + output_tokens`, all at full weight. Simple and conservative. Because console turns
  re-send cached agent prompts, this makes 300k fill quickly; the alternative is to count cache reads at 10 %,
  matching their price.
- Haiku and the Sonnet fallback share the insights counter. Each background-job turn reserves separately.

**Rate limits (Free plan: 2 code rules):** rule 1 on `/api/insights`, rule 2 on `/api/agents/chat`. Blobs
per-IP counters on `/api/worldbank`; Blobs per-user counters on `jobs`, `proposals` and `approve`. Supabase
applies its own auth rate limits to `/auth/v1/*` (T7 checks they stay per user through the rewrite).

**Per job:** `max_tokens`, at most about 40 turns, and a task budget (`output_config.task_budget`, beta) for
long loops. Log every call (path, agent, model, input/output/cache tokens, cost estimate; never payload text)
and show "spent today / this month" per path in the console header.

### 5.12 The repo is public (D15)

- **Never commit secrets.** Enable GitHub **secret scanning push protection** and Dependabot alerts on the repo
  (free for public repos; verify settings names). The build's secret scan stays as the second layer.
- Agent prompts are readable in `.claude/agents/` anyway; the rule is that they are **served only from the
  Functions bundle**, never from `dist/` (D15, G3).
- Attackers can read our deny list, CSP and checks. That is fine: none of them relies on being secret. They
  rely on the keys, the PAT, the owner's login and RLS.
- Approved commits, their messages and diffs are public immediately (§4, step 7).
- The Supabase project ref and publishable key will be visible in `dist/`. That is by design; RLS on every
  exposed table is what protects data, so **no table may exist in an exposed schema without RLS**.

### 5.13 Public Functions stay anonymous (decided: D19)

**Owner decision D19 (2026-12-11):** only the Agent Console Functions (`/api/agents/*`, plus `job-background`,
which has its own run-token check, §3.1) require a Supabase login and `super_admin`. `/api/insights` and
`/api/worldbank` **stay anonymous**, protected by per-IP rate limits and the daily token budgets in Blobs (D15).
This matches the security view: a login would add no abuse protection (sign-up is open and free), and it would
attach a user id to every insights payload for no benefit. Consequences:
- `/api/insights` and `/api/worldbank` must **ignore** an `Authorization` header if a browser sends one, and
  never log it. The insights wrapper in `src/app/api/` must not attach the Supabase token to those calls.
- Their caps stay: `config.rateLimit` rule 1 on `/api/insights`, Blobs per-IP counters on `/api/worldbank`, the
  zod schema and 16 KB size cap, the 100k daily insights budget with template fallback, the workspace limit.

D19 (2) also confirms that Supabase holds **account data only** (`auth.users`, `public.profiles`), never files,
datasets, recipes or insights. That is why the canary test (T10) covers `/auth/v1/*` bodies and why our code never
sends `options.data` / `updateUser({ data })` (§5.4).

### 5.14 Prompt-injection hygiene (unchanged)

- Agents read repo files, which are trusted but could contain injected text in docs. The only effect
  an agent can have is a *proposal*, and a human reviews every diff, so injection cannot reach
  `main` without approval. The deny list stops proposals that would change the agents' own guidance.
- User datasets are **never** sent to the Agent Console; console Functions reject request bodies that are not
  their own zod schema.

### 5.15 Account deletion: `delete_my_account()` review (docs/11 §6; VS2)

**Verdict: approved, with the conditions below**, if the owner accepts UX O2 / docs/11 Q3. Reviewed line by line
against docs/11 §6.1 and SA1's 13 PGlite checks (3 mutations caught). This is the second `security definer`
function in the project, so every change to it needs this review again.

| Point | Finding | Status |
|---|---|---|
| Who it deletes | Only `auth.uid()` from the verified JWT; **no parameter**, so no way to name another user (SA1 mutation with `target uuid` proved the risk) | OK |
| `security definer` safety | `set search_path = ''`, every name schema-qualified, no dynamic SQL, returns `void` (leaks nothing) | OK |
| Anonymous / no `sub` | `auth.uid() is null` → `42501`; and `anon` has no `execute` | OK |
| Owner excluded | Any `super_admin` row → `42501`. *Attack path it blocks:* a stolen owner session deletes the owner's account; the pinned `AGENTS_OWNER_USER_ID` then points at nothing and a re-sign-up gets a **new** id, so the owner is locked out of `/agents` until SQL + env changes. Keep it | OK |
| Grants | `revoke execute … from public, anon, authenticated` then `grant execute … to authenticated`. Correct order; Supabase's default privileges would otherwise give `anon` execute (SA1 mutation proved it) | OK |
| **Volatility** | Add **`volatile`** explicitly (it is the default, but write it): PostgREST runs `GET /rpc/…` in a read-only transaction, so a `GET` (link prefetch, `<img src>`) can never delete. T12(d) tests it | **Required change** |
| CSRF | The call needs `Authorization: Bearer` from localStorage; no cookies, so a cross-site page cannot trigger it | OK |
| Exfiltration channel? | No parameters and no stored output: a JSON body with extra keys makes PostgREST look for another signature and fail. It cannot carry file contents anywhere (check in T12: `-d '{"x":"canary"}'` → error, nothing stored) | OK |
| Deletion completeness | Whether `postgres` may `delete from auth.users` on hosted Supabase and whether identities, sessions and refresh tokens cascade: **verify** on the dev project (N29). If they do not, do not ship the button: no admin API (it needs the secret key, D17) and no Function (D0) | Gate |
| After deletion | Access token valid until `exp`; console Functions see 0 rows → 403. Client calls `signOut({ scope: 'local' })` right after | OK |
| Stolen end-user token | An attacker can delete that user's account. Impact: the account (an email address) is gone; no files are lost (they live on the device, D19). Low; the confirm step stays. A fresh-login requirement is not needed | Accepted (Low) |

**Reachability: the exact-path rewrite under path A (reviewed, confirms docs/07).**
- Under **path A**: the docs/07 rule 1b `from = "/rest/v1/rpc/delete_my_account"` → the same path on
  `<ref>.supabase.co`, **no splat**, followed by rule 1c `/rest/*` → 404, plus the static check that rejects any
  `[[redirects]]` whose `from` contains `/rest/` with `*` or `:splat` and requires `to` path = `from`. That is the
  right design: one more same-origin path that can only ever do one thing to the caller's own account, while every
  other `/rest/v1/*` path (which the publishable key would open to any same-origin script) stays unreachable.
  Also required: the auth wrapper exposes `rpc('delete_my_account')` and **no other** `.rpc()` or `.from()`
  (lint rule; the wrapper is under `src/app/api/`, denied to the console).
- Under **path B**: no rule; the call lives in `account.html`, whose CSP already allows the Supabase origin.
  That is acceptable there but not a reason to prefer path B: it widens `connect-src` to all of `/rest/v1` on
  the account pages, while path A + the exact rule exposes one function.
- **Not a Function** (D0: Functions only for Claude, GitHub and World Bank).
- T12 failing (any other `/rest/*` path proxied, a GET that deletes, HTML from the rpc path) removes rule 1b at
  once and the button does not ship; it never changes path A/B.
- This is a second rewrite, so it needs the owner's yes (docs/11 Q3), as docs/07 says.

## Decisions

- Console at `/agents` on the same site; only `super_admin` (from `public.profiles.role`) can open it, chat or
  Approve (D1, D17).
- Chat = streaming Function with each agent's own model (D5). Long tasks = `agents-jobs` (sync: create, poll,
  cancel; full login check) + `job-background` (background, no path), authenticated by a **per-job run token**
  (32 random bytes, only its SHA-256 in Blobs, single claim with `onlyIfMatch`, lease for retries, called only at
  `${URL}`) (§3.1, VS2).
- Agents can only *propose*. Approve does one atomic Git Data API commit **straight to `main`**; no branch, preview or Promote; Deploy Previews off (D2).
- Fine-grained PAT (this repo only, Contents R/W, 90 days). Server-side allow/deny path lists (D3), extended on
  2026-12-11 with the G4 paths, `src/app/api/**` (incl. the Supabase client), `src/sw/**`, `supabase/**`,
  Netlify control files and the HTML entries.
- **Key names (VS1, 2026-12-11):** `ANTHROPIC_INSIGHTS_KEY` and `ANTHROPIC_AGENT_KEY`, two keys in the one
  workspace; `ANTHROPIC_API_KEY` is never set. (For the orchestrator to record in `decisions.md`.)
- One Anthropic workspace, $10/month; daily budgets 100k / 300k in Blobs with reserve-then-settle; proposed
  monthly console cap (D15).
- Nobody can self-promote: default `user`, read-only RLS, a guard trigger, a sign-up trigger that ignores
  metadata, no secret key anywhere, and the owner id pin (D17).
- Login on public pages: same-site `/auth/v1/*` rewrite if T1–T10 pass; otherwise separate `/account` and
  `/agents` entries with the Supabase origin in their CSP only (D15). **Path B triggers (VS2):** T2, T5, T6, T7
  (incl. forged `X-Forwarded-For`), or T4 with `bad_oauth_state`. `[[headers]]` rules likely do not reach
  proxied replies, so T6/T9 test outcomes, not our header.
- Google sign-in by redirect with PKCE only; no Google scripts on our pages.
- **Account routes (VS2, aligned with docs/11):** `/account/callback`, `/account/confirm`, `/account/reset`, the
  same in both paths and the only three redirect allow-list entries. Email links carry `token_hash` (verified
  after a tap) plus a typed code.
- **Role check in Functions (VS2, settled; for the orchestrator to record in `decisions.md`):** Origin first
  (state-changing methods), then `jose` JWKS verification (ES256 pinned, `iss`, `aud: authenticated`, `exp`),
  `sub === AGENTS_OWNER_USER_ID` (unset → 503), then **option A**: `role === 'super_admin'` from the caller's own
  `profiles` row read with the caller's token and the publishable key under RLS; no role cache; any lookup error
  → 503. State-changing console requests also call `auth.getUser(token)`. No custom access token hook in v1.
  Recommended JWT expiry 900 s.
- **Anonymous public Functions (D19):** `/api/insights` and `/api/worldbank` need no login (§5.13).
- **Account deletion (VS2):** `delete_my_account()` approved with `volatile` added and N29 passing; reached by the
  exact-path rewrite `/rest/v1/rpc/delete_my_account` + `/rest/*` 404 guard under path A (T12), from
  `account.html` under path B; never `/rest/v1/*`, never a Function (§5.15). Ships only if the owner says yes.

## Open questions for the owner

1. ~~Do `/api/insights` and `/api/worldbank` stay anonymous?~~ **Answered: yes (D19, §5.13).**
2. How should the $10 be split? Proposed: console stops at $8 per month, leaving about $2 for insights (§5.11).
3. Should cache reads count fully against the daily token budgets, or at 10 %? (§5.11)
4. Email sign-up and "forgot password" probably need a custom SMTP provider (a new third party) for real users
   (verify). Add one, or launch with Google sign-in only? (§5.2)
5. Will you sign in to `/agents` with Google (with Google 2-Step on) and no password, as the v1 stand-in for MFA?
   (§5.6)
6. If the rewrite fails its tests: is the separate `/account` entry acceptable (recommended), or Supabase in
   `connect-src` on every page? (§5.4)
7. JWT (access token) expiry in the Supabase dashboard: 900 s recommended (docs/11 Q6, §5.3).
8. Offer "Delete my account" (docs/11 Q3)? Security has no objection under the §5.15 conditions; it adds one
   exact-path rewrite under path A.

## Sources

VS2 (2026-12-11): `@supabase/auth-js` 2.120.0 installed source (`GoTrueClient.d.ts` `getUser` JSDoc;
`GoTrueClient.js` `signOut` comment on 403 `session_not_found` since auth v2.150.0; `lib/error-codes.d.ts`);
docs/11 (SA1) and its PGlite results; docs/07 (NE, commit 28e2054); `knowledge/security-privacy-expert/` examples
01–03 re-run (3/3 pass). RFC 6749 §5.1 and RFC 9111 §3.5 cited from memory (verify).

Checked in this session (2026-12-11):
- `@supabase/supabase-js` and `@supabase/auth-js` 2.120.0, installed source in `knowledge/_harness/node_modules`
  (`GoTrueClient.js`: default `flowType: 'implicit'`, `_getUrlForProvider`, `_handleProviderSignIn`,
  `token?grant_type=pkce`, `replaceState`; supabase-js `new URL('auth/v1', baseUrl)` and the storage key).
- Local PostgreSQL 16 run of the §5.2 sketch (mocked Supabase `auth` schema and roles).
- `knowledge/security-privacy-expert/` notes and examples (01 and 03 pass; 02 fails only on the `picomatch`
  setup, G8).

Blocked by the session's network policy on 2026-12-11 (re-check when allowed; items marked **verify**):
- Supabase PKCE flow: https://supabase.com/docs/guides/auth/sessions/pkce-flow
- Supabase Google login: https://supabase.com/docs/guides/auth/social-login/auth-google
- Supabase redirect URLs: https://supabase.com/docs/guides/auth/redirect-urls
- Supabase custom access token hook: https://supabase.com/docs/guides/auth/auth-hooks/custom-access-token-hook
- Supabase RBAC with custom claims: https://supabase.com/docs/guides/database/postgres/custom-claims-and-role-based-access-control-rbac
- Netlify rewrites and proxies: https://docs.netlify.com/manage/routing/redirects/rewrites-proxies/

From earlier reviews (retrieved 2026-12-10):
- Supabase JWT claims reference: https://supabase.com/docs/guides/auth/jwt-fields
- Supabase Auth, JWTs: https://supabase.com/docs/guides/auth/jwts
- OWASP CSP Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html
- OWASP LLM Prompt Injection Prevention Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html
- OWASP CSRF prevention: https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html
- MDN Content-Security-Policy: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy
- Claude Code subagents: https://code.claude.com/docs/en/sub-agents
- Claude streaming / tool use: https://platform.claude.com/docs/en/build-with-claude/streaming , https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview
- Claude models: https://platform.claude.com/docs/en/about-claude/models/overview
- Claude Console workspaces and spend limits: https://support.claude.com/en/articles/9796807-creating-and-managing-workspaces
- Claude rate limits: https://platform.claude.com/docs/en/api/rate-limits
- Netlify Functions API: https://docs.netlify.com/build/functions/api/
- Netlify Background Functions: https://docs.netlify.com/build/functions/background-functions/
- Netlify Blobs: https://docs.netlify.com/build/data-and-storage/netlify-blobs/
- Netlify build hooks: https://docs.netlify.com/build/configure-builds/build-hooks/
- GitHub REST contents: https://docs.github.com/en/rest/repos/contents
- GitHub Git database API: https://docs.github.com/en/rest/git
- GitHub fine-grained PATs: https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens#creating-a-fine-grained-personal-access-token
- Permissions for fine-grained PATs: https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens
- GitHub rulesets: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets
