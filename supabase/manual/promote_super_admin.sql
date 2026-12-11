-- Mise: promote the owner to super_admin  (decisions D17, VS2; docs/11-supabase-auth.md section 1.3)
-- Run ONCE, as the project owner, in Supabase dashboard -> SQL Editor (runs as postgres),
-- AFTER 0001_profiles.sql and AFTER you have signed in to Mise once with your own account.
-- Not a migration: it is never applied automatically and never run by an agent.
--
-- 1. Replace YOUR_EMAIL_HERE below with the email of the account you signed in with.
-- 2. Run the whole file. It refuses to run if the email matches no user, if that user has no
--    profile, or if someone else is already super_admin.
-- 3. Copy the uuid it shows into the Netlify environment variable AGENTS_OWNER_USER_ID.
--    Until that variable is set, every /api/agents/* Function answers 503 for everyone.

do $$
declare
  owner_email constant text := 'YOUR_EMAIL_HERE';
  owner_id uuid;
  n int;
begin
  if owner_email = 'YOUR_EMAIL_HERE' then
    raise exception 'Edit owner_email first: put the email you signed in with.';
  end if;

  select count(*) into n from auth.users where lower(email) = lower(owner_email);
  if n <> 1 then
    raise exception 'Expected exactly one user with email %, found %. Sign in to Mise once first.', owner_email, n;
  end if;
  select id into owner_id from auth.users where lower(email) = lower(owner_email);

  if exists (select 1 from public.profiles where role = 'super_admin' and id <> owner_id) then
    raise exception 'Another account is already super_admin. Demote it first (update ... set role = ''user'').';
  end if;

  update public.profiles set role = 'super_admin' where id = owner_id;
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception 'No profile row for %. Was 0001_profiles.sql run before this account signed up?', owner_email;
  end if;
end $$;

-- Check: exactly one row, and it is you. Copy its id into AGENTS_OWNER_USER_ID.
select p.id as agents_owner_user_id, u.email, p.role
from public.profiles p join auth.users u on u.id = p.id
where p.role <> 'user';
