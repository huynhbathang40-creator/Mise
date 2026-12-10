---
name: github-git-data-api
description: "Commit approved Agent Console proposals to GitHub main with the Git Data API and a fine-grained PAT, atomically and safely."
when_to_use: "Use when building or reviewing the Approve → commit flow, token handling, or path checks."
user-invocable: false
---

# GitHub REST / Git Data API (decisions D2, D3)

Token: **fine-grained PAT, this repo only, Contents: Read and write, 90-day expiry**, env var
`GITHUB_TOKEN` (secret, Functions, production). Not a GitHub App. Rotation reminder 2 weeks
before expiry.

## Approve = one atomic commit straight to `main` (no branch, no preview, no Promote)
1. Re-check server-side: Supabase `super_admin`, Origin, proposal `pending`, **allow/deny paths**,
   ≤ 20 files, ≤ 200 KB, UTF-8 text only, `expectedBaseSha`.
2. `GET /repos/{o}/{r}/git/ref/heads/main` → head sha; if ≠ `expectedBaseSha` → status `stale`.
3. `POST /git/blobs` per file (`encoding: "utf-8"` or base64).
4. `POST /git/trees` with `base_tree` = head commit's tree; deletions use `sha: null`.
5. `POST /git/commits` `{message: "agent(<name>): <title> [proposal <id>]", tree, parents: [head]}`.
6. `PATCH /git/refs/heads/main` `{sha, force: false}`; 422 (not fast-forward) → `stale`.
7. Netlify builds production from the push; record `{commitSha}` and status `committed`.

Headers: `Authorization: Bearer $GITHUB_TOKEN`, `Accept: application/vnd.github+json`,
`X-GitHub-Api-Version: 2022-11-28`. Handle 401 (expired token → tell the owner), 403/429 (rate limit).
Rollback: Netlify instant rollback + a revert commit made through the same flow.
Do **not** add a ruleset requiring PRs on `main` (it would block D2).
