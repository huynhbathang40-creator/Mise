# GitHub fine-grained PAT and Supabase JWT checks

Retrieved 2026-12-10.

Sources:
- GitHub, "Managing your personal access tokens": https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens
- GitHub, endpoints available for fine-grained PATs: https://docs.github.com/en/rest/authentication/endpoints-available-for-fine-grained-personal-access-tokens
- Supabase, "JWT Claims Reference" (updated 2025-07-14): https://supabase.com/docs/guides/auth/jwt-fields

## Fine-grained personal access tokens (GitHub)

- GitHub recommends fine-grained tokens over classic ones whenever possible.
- Advantages: **one resource owner** (a user or org); optionally **only selected repositories**;
  **fine-grained permissions** instead of broad scopes; orgs can require approval.
- A token can never do more than its owner can do. It becomes inactive if the owner loses access.
- Limits: max **50** fine-grained tokens per user. Gaps: contributing to repos where you're not a
  member/collaborator, several orgs at once, Packages, the **Checks API**, and user-owned Projects.
  None of these matter for Mise (we only use the Contents and Git Data APIs on our own repo).
- Creation: Settings → Developer settings → Fine-grained tokens → name, **expiration**,
  resource owner, **Repository access: Only select repositories** → Mise, **Permissions:
  Contents: Read and write** (Metadata: read is added automatically) → Generate.
- "Tokens always include read-only access to all public repositories." The token can read any
  public repo, which is harmless here, but don't assume it is blind outside Mise.
- GitHub removes classic tokens unused for a year and recommends an expiration. Mise uses
  **90 days** with a calendar reminder to rotate; when it expires, Approve fails closed.
- Store it only as the Netlify env var `GITHUB_TOKEN`. Treat it like a password.
- Each REST endpoint's docs say whether fine-grained tokens work and which permission is needed.
  Check the Git Data endpoints (blobs, trees, commits, refs) when building Approve.

## Supabase JWT (for `/agents`)

Required claims: `iss` (`https://<ref>.supabase.co/auth/v1`), `aud` (`authenticated`|`anon`), `exp`,
`iat`, `sub` (user UUID), `role` (`anon`|`authenticated`|`service_role`), `aal` (`aal1`|`aal2`),
`session_id`, `email`, `phone`, `is_anonymous`.
Optional: `jti`, `nbf`, `app_metadata`, `user_metadata`, `amr`.

Supabase's validation guidelines: check required fields and types, **`exp` in the future**,
**`iss` matches your project**, **`aud`** is right. Security considerations: **always validate the
signature before trusting any claim**, never expose service-role tokens to the client, check
expiry on every request, rotate secrets.

Mise rules (decision D1):
- `super_admin` lives in **`app_metadata.role`**, which only the service role or the dashboard can set.
  **Never read roles from `user_metadata`**, because a user can change it from the client with
  `supabase.auth.updateUser({ data })` (Supabase JS reference; not re-read on this date).
- Pin the algorithm (ES256 for asymmetric keys via JWKS, or HS256 with the legacy secret), never
  take it from the token header. Reject `alg: none`.
- Require `aal2` (MFA) for Approve. Recommended; the owner decides.
- `examples/03` proves all of this with 10 accepted/rejected tokens.
