# Row level security for `public.profiles`

Retrieved **2026-12-11**.

**Sources:**
- **Not fetched:** https://supabase.com/docs/guides/database/postgres/row-level-security (Supabase RLS guide) and
  https://www.postgresql.org/docs/current/ddl-rowsecurity.html. supabase.com was blocked from this session. The
  PostgreSQL docs were not tried after two hosts failed.
- **Run:** every Postgres fact below marked **[run]** was proven on **PGlite 0.6.3** (`@electric-sql/pglite` from
  npm, real PostgreSQL 17 in WASM) by `../examples/01-profiles-rls.mjs` and `02-signup-trigger-and-token-hook.mjs`,
  including the planted mistakes those examples catch.
- **[memory]** marks Supabase-specific facts recalled but not re-read today.

## How a request reaches Postgres on Supabase [memory]
PostgREST verifies the JWT and switches to the Postgres role named in its `role` claim (`anon` or
`authenticated`). It puts the claims in `request.jwt.claims`. `auth.uid()` returns `sub`. Owners (`postgres`) and
roles with `bypassrls` (`service_role`, the secret key) skip RLS. `examples/sql/000_supabase_stub.sql` imitates
exactly this. It is a stub, not Supabase's real schema.

## Rules proven [run]
1. **RLS filters rows; GRANTs decide which commands exist.** With RLS on and only `grant select`, an `update`
   fails with `42501 permission denied` before any policy runs. Use both layers.
2. **A select policy `using ((select auth.uid()) = id)`** returns only the caller's row. Another user's id gives
   **0 rows, no error**. So "not found" and "not allowed" look the same to the client.
3. **`anon` with no grant** gets `42501` on select.
4. **No insert/update/delete grant** means a user can never change their role, delete their row or re-create it.
5. **A guard trigger** (`before insert or update`, raises unless `current_user` is the owner) still blocks a role
   change if a later migration grants UPDATE by mistake. Example 01 plants that mistake.
6. **The guard does not protect against a bad `security definer` function:** inside it `current_user` is the
   owner (`postgres`). A sign-up trigger that copied `raw_user_meta_data->>'role'` produced `super_admin`
   profiles in the mutation test. **The sign-up trigger must insert only `id`** and let the default `'user'` apply.
7. **Functions are executable by PUBLIC by default.** The token hook needs
   `revoke execute … from public, anon, authenticated`. Without it, `authenticated` could call it (mutation test).
8. The owner (`postgres`, as in the SQL editor) can always `update public.profiles set role = 'super_admin'`. That
   is the only promotion path (D17).

## Supabase practice [memory, verify]
- Enable RLS on **every** table in an exposed schema (`public`). Tables without RLS are readable with the
  publishable key.
- Write `(select auth.uid())` rather than `auth.uid()` in policies, so Postgres evaluates it once per statement (performance).
- Always add `to authenticated` (or `to anon`) to policies. A policy without `to` applies to every role.
- Functions in `public` are callable through `/rest/v1/rpc/<name>`. Keep `security definer` functions out of
  exposed schemas, or revoke `execute`. Trigger functions (`returns trigger`) cannot be called through RPC.
- `security definer` functions must `set search_path = ''` and schema-qualify every name.
- `auth.users` is not exposed through the API. Join through `public.profiles`.
- Never base a policy on `auth.jwt() -> 'user_metadata'`: the user can edit it.

## Mise's design (D17), files in `../examples/sql/`
- `001_profiles.sql`: table (`id` → `auth.users` on delete cascade, `role` check `user|super_admin` default
  `user`, timestamps), RLS on, `grant select` to `authenticated` only, own-row select policy, guard trigger,
  sign-up trigger `handle_new_user` (`security definer`, `search_path = ''`, inserts `id` only).
- `002_custom_access_token_hook.sql`: optional (option B), adds the `user_role` claim. VS2 decides between this and
  option A (the Function reads the caller's own row with the caller's token and the publishable key, as in example 03).
