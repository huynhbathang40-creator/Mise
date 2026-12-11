---
name: row-level-security
description: "Postgres row level security for Mise's Supabase profiles table (D17): role column default 'user', users read only their own row and can never change their role, sign-up trigger that ignores user_metadata, optional custom access token hook, and how to test it all in PGlite."
when_to_use: "Use when writing or reviewing SQL migrations, RLS policies, grants, triggers or security definer functions for Supabase, or when someone asks how a user becomes super_admin."
user-invocable: false
---

# Row level security (Supabase, Mise D17)

Reference SQL that runs and passes: `knowledge/supabase-auth-engineer/examples/sql/001_profiles.sql` and
`002_custom_access_token_hook.sql`. Proof: examples 01 and 02 (PGlite, real Postgres 17).

## The profiles contract
- `public.profiles(id uuid pk → auth.users on delete cascade, role text not null default 'user'
  check (role in ('user','super_admin')), created_at, updated_at)`. Nothing else: no user data.
- `enable row level security`; `revoke all … from public, anon, authenticated`; `grant select … to authenticated`.
- One policy: `for select to authenticated using ((select auth.uid()) = id)`.
- **No insert/update/delete grant or policy for users.** The only way to `super_admin` is the owner running SQL
  (SQL editor / dashboard as `postgres`).
- Guard trigger `before insert or update`: a role change by anyone but the owner raises `42501` (defence in depth).
- Sign-up trigger on `auth.users` `after insert`: `security definer`, `set search_path = ''`,
  `insert into public.profiles (id) values (new.id)`. **Never read `raw_user_meta_data` for the role.**

## Rules that are easy to get wrong
1. RLS filters rows; GRANTs decide which commands run at all. Keep both minimal.
2. A `security definer` function runs as its owner, so the guard trigger does not catch it. Review every
   definer function line by line.
3. Functions are executable by PUBLIC by default. `revoke execute` from `public, anon, authenticated` on anything
   that is not meant for users. Functions in `public` are reachable through `/rest/v1/rpc/`.
4. Always `to authenticated` in policies; always `(select auth.uid())`.
5. Never use `auth.jwt() -> 'user_metadata'` in a policy or check.
6. Another user's row returns 0 rows, not an error. Tests must assert the row count.
7. Token hook (option B): writes `user_role`, never overwrites `role`; `execute` only for `supabase_auth_admin` plus a
   select policy for that role. A role change appears only in the next token.

## Testing
- Run migrations in PGlite (`@electric-sql/pglite`) on top of `000_supabase_stub.sql`. Simulate a request with
  `set local role authenticated` + `set_config('request.jwt.claims', '{"sub":…}', true)` inside a transaction.
- Every migration change gets a **mutation check**: plant the mistake (policy `using (true)`, missing revoke,
  trigger reading metadata) and confirm a check fails.
- Applying migrations to the real project is an owner step (Supabase dashboard / CLI). Agents write the SQL and tests; they never connect to the live database.
