-- A SMALL STAND-IN for what a hosted Supabase project already has, so the examples can run in
-- PGlite (real Postgres 17 compiled to WASM). It is NOT Supabase's real schema: only the roles,
-- the auth.users columns and the helper functions the Mise migration touches.
-- Modelled from memory of Supabase's docs (supabase.com was not reachable on 2026-12-11):
--   * PostgREST runs each request as role `anon` or `authenticated` (the JWT `role` claim) and puts
--     the verified claims in the setting `request.jwt.claims`.
--   * auth.uid() returns the `sub` claim; auth.jwt() returns all claims.
--   * The Auth server connects as `supabase_auth_admin` (this role runs the custom access token hook).
--   * The SQL editor and the dashboard run as `postgres`, the owner of public tables.
-- Do not copy this file into a real project: those roles and the auth schema already exist there.

create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role supabase_auth_admin nologin;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role, supabase_auth_admin;
grant usage on schema public to anon, authenticated, service_role, supabase_auth_admin;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  raw_user_meta_data jsonb not null default '{}'::jsonb,  -- = user.user_metadata; the USER can edit it (updateUser({ data }))
  raw_app_meta_data jsonb not null default '{}'::jsonb,   -- = user.app_metadata; only the server can edit it
  created_at timestamptz not null default now()
);

create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;

create function auth.uid() returns uuid language sql stable as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid
$$;
