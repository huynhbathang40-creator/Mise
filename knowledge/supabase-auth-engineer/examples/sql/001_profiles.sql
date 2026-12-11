-- Mise: accounts and roles (decision D17). Candidate migration, proven by examples 01 and 02.
-- The final version is written by supabase-auth-engineer in docs/11-supabase-auth.md (task SA1).
-- Rules it enforces:
--   * one profiles row per auth user, role 'user' by default;
--   * a signed-in person can read ONLY their own row and can never insert, update or delete it,
--     so they can never change their role;
--   * the role is never read from user_metadata (raw_user_meta_data), which the user controls;
--   * only the owner (SQL editor / dashboard, running as `postgres`) can promote someone.

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role text not null default 'user' check (role in ('user', 'super_admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- Privileges first: nothing for anyone, then reading only for signed-in users.
-- (RLS filters rows; GRANTs decide which commands exist at all. Both are needed.)
revoke all on table public.profiles from public, anon, authenticated;
grant select on table public.profiles to authenticated;

create policy "Users read their own profile"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = id);

-- No INSERT / UPDATE / DELETE policy and no such grant: users cannot write profiles at all.

-- Defence in depth: if a later migration ever grants UPDATE (for a display name, say),
-- the role still cannot be changed by anyone but the owner.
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
-- It reads nothing from raw_user_meta_data, so signUp({ options: { data: { role: 'super_admin' } } })
-- or Google profile data can never choose the role.
-- security definer: runs as the function owner (postgres), because the Auth server's role has no
-- grant on public.profiles. search_path = '' so every name is schema-qualified.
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
