-- Mise: 0001_profiles.sql  (decisions D17, D19)
-- Run ONCE, as the project owner, in Supabase dashboard -> SQL Editor -> New query (runs as postgres).
-- Never run by an agent. Source of truth: docs/11-supabase-auth.md section 1.2.
-- Creates public.profiles (id, role, created_at, updated_at) with row level security:
--   * every new auth user gets a profile with role 'user' (the role is never read from user metadata);
--   * a signed-in user can read only their own row and can never insert, update or delete it;
--   * only the owner (postgres / supabase_admin) can change a role (guard trigger).
-- Supabase holds account data only (D19): no files, datasets, recipes or insights ever go here.

begin;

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

commit;
