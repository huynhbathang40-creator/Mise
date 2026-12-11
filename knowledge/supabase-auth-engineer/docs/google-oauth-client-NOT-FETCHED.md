# Google OAuth client for "Continue with Google"

Retrieved **2026-12-11**. **Status: NOT FETCHED.** `developers.google.com` could not be resolved from this
session (outside the allowed network domains). Everything below is **[memory]**: the meta-agent's recollection,
**unverified**. Re-check it before the owner configures Google.

Official pages to fetch when the host is reachable:
- https://developers.google.com/identity/protocols/oauth2/web-server (redirect URI rules, `redirect_uri_mismatch`)
- https://developers.google.com/identity/protocols/oauth2/openid-connect (scopes `openid email profile`)
- https://support.google.com/cloud/answer/6158849 (creating OAuth clients in Google Cloud console)
- The Supabase side: https://supabase.com/docs/guides/auth/social-login/auth-google

## Owner steps (to be confirmed against the pages)
1. In Google Cloud console, create an **OAuth client ID** of type **Web application** and configure the consent
   screen (app name, support email, privacy link). Scopes: only `openid`, `email`, `profile`.
2. **Authorized JavaScript origins:** the site origin `https://<site>` (and `http://localhost:5173` for dev only).
3. **Authorized redirect URIs:** Supabase's callback, `https://<ref>.supabase.co/auth/v1/callback`, **not** a Mise page.
   Google then sends the user to Supabase, which redirects to Mise's `redirectTo`.
4. Copy the client ID and secret into Supabase (Authentication → Providers → Google). **Do not put the Google
   client secret in the repo, in Netlify or in any `VITE_` variable.** The repo is public (D15).

## Rules recalled (verify)
- Redirect URIs must match **exactly** (scheme, host, path, trailing slash). Otherwise Google shows
  `redirect_uri_mismatch`. No wildcards. HTTPS is required except for `localhost`.
- A consent screen in "Testing" status only allows listed test users. Publishing to "In production" is needed for
  public sign-up. Basic scopes should not need Google verification. Confirm this.
- Google's ID token carries `email_verified`. Supabase links identities by email. Check the linking rules in the
  Supabase docs before relying on it.

## Why Mise cares
- Google sign-up creates a normal `auth.users` row. The sign-up trigger gives it `role = 'user'`.
  Google profile fields land in `user_metadata` and are **never** used for the role (example 02).
- The CSP must allow the navigation to Supabase/Google (`form-action`/navigation, not `connect-src`). VS1 owns this.
