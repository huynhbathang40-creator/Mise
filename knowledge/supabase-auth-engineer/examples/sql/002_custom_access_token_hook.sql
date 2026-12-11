-- OPTION B for "how does a Function learn the role" (task VS2 decides; see docs/decisions.md).
-- A Custom Access Token Hook copies profiles.role into a `user_role` claim of every access token.
-- Then a Function only needs to verify the JWT (JWKS, ES256) and read `user_role`.
-- Shape modelled from memory of Supabase's "Custom Access Token Hook" and RBAC guides
-- (supabase.com not reachable on 2026-12-11): input event { user_id, claims, authentication_method },
-- output the same event with modified claims; the hook runs as `supabase_auth_admin`.
-- Trade-off: a promotion or demotion shows up only in the NEXT token (after refresh, up to the
-- JWT expiry). Option A (read the caller's own profiles row under RLS on every request) is immediate.
-- Never overwrite the `role` claim: PostgREST uses it as the Postgres role (authenticated / anon).

create function public.custom_access_token_hook(event jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  claims jsonb := event -> 'claims';
  profile_role text;
begin
  select p.role into profile_role from public.profiles p where p.id = (event ->> 'user_id')::uuid;
  claims := jsonb_set(claims, '{user_role}', to_jsonb(coalesce(profile_role, 'user')));
  return jsonb_set(event, '{claims}', claims);
end $$;

-- Functions are executable by PUBLIC by default: take that away, give it only to the Auth server.
revoke execute on function public.custom_access_token_hook(jsonb) from public, anon, authenticated;
grant execute on function public.custom_access_token_hook(jsonb) to supabase_auth_admin;

grant select on table public.profiles to supabase_auth_admin;
create policy "Auth server reads roles for the token hook"
  on public.profiles for select to supabase_auth_admin
  using (true);
