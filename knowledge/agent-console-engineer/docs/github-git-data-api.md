# GitHub REST: contents and Git Data API for the atomic Approve commit

Retrieved 2026-12-10 (API version header `X-GitHub-Api-Version: 2022-11-28`).

Sources:
- Git trees: https://docs.github.com/en/rest/git/trees?apiVersion=2022-11-28
- Git refs: https://docs.github.com/en/rest/git/refs?apiVersion=2022-11-28
- Git commits: https://docs.github.com/en/rest/git/commits?apiVersion=2022-11-28
- Repository contents: https://docs.github.com/en/rest/repos/contents?apiVersion=2022-11-28
- Commits compare: https://docs.github.com/en/rest/commits/commits#compare-two-commits

## Endpoints and fine-grained token permissions

| Step | Endpoint | Permission | Notes |
|---|---|---|---|
| Read main | `GET /repos/{o}/{r}/git/ref/heads/main` | Contents: read | singular `ref`; returns `object.sha` |
| Base tree | `GET /repos/{o}/{r}/git/commits/{sha}` | Contents: read | returns `tree.sha` |
| New tree | `POST /repos/{o}/{r}/git/trees` | Contents: **write** | body `base_tree` + `tree[]`; 201; errors 403/404/409/422 |
| New commit | `POST /repos/{o}/{r}/git/commits` | Contents: **write** | body `message`, `tree`, `parents[]`, optional `author`/`committer`/`signature`; 201 |
| Move main | `PATCH /repos/{o}/{r}/git/refs/heads/main` | Contents: **write** | plural `refs`; body `sha`, `force`; **422** = validation failed (e.g. not a fast-forward) |
| Conflict check | `GET /repos/{o}/{r}/compare/{base}...{head}` | Contents: read | `files[].filename` changed between two commits |
| Read a file | `GET /repos/{o}/{r}/contents/{path}?ref=main` | Contents: read | base64 `content`, `sha`; for files up to 1 MB in this form |
| Single-file write | `PUT /repos/{o}/{r}/contents/{path}` | Contents: write | needs the file's current `sha` to update; **one commit per file**, so not atomic for multi-file proposals |
| List a tree | `GET /repos/{o}/{r}/git/trees/{sha}?recursive=1` | Contents: read | for the agent `list_files` tool |

Tree entry fields (from the API reference shape; the scrape returned only `base_tree`, so treat this
as memory checked by `examples/01`): `path`, `mode` (`100644` file, `100755` executable, `040000`
subdirectory, `160000` submodule, `120000` symlink), `type` (`blob`|`tree`|`commit`), and either `sha`
(an existing blob; **`sha: null` deletes the path**) or `content` (inline UTF-8 text, which creates
the blob). `force` on the ref update defaults to `false`; `true` would allow non-fast-forward
updates. **Mise never sets `force: true`.**

Commits made this way are **unsigned** (`verification.verified: false`) unless you pass a
`signature`. That is acceptable; the commit message says "approved in /agents".

## Why the Git Data API, not the contents API

A proposal can touch several files. Approve must make **one** commit or nothing (D2).
The contents API makes one commit per file and can leave main half-updated. Blobs → tree →
commit → ref-update builds everything first, and the final `PATCH` with `force:false` is the single
atomic step. If main moved, GitHub refuses (422) instead of overwriting.

## Mise Approve algorithm (`examples/01`; canonical: docs/08 Approve steps 1-9, decisions.md "Approve flow", ADR 0005)

1. Re-check the Supabase super_admin JWT and the path allow/deny lists **at Approve time**
   (not only when the proposal was stored).
2. `expectedBaseSha` = the main SHA the reviewer saw the diff against (stored with the proposal).
3. `GET ref`: if main moved, mark the proposal **`stale`** ("main moved: re-run the agent"). **No rebuild
   on the new head**, no compare, nothing else touches GitHub. *(Updated 2026-12-11: an earlier version
   rebuilt once on the new head; the owner's decisions say stale.)*
4. blobs → tree (`base_tree` = head's tree) → commit (`parents: [head]`); store `pendingCommitSha`
   → **one** `PATCH force:false`.
5. 422 → `stale`, **no retry**. Timeout/5xx → re-read the ref: `pendingCommitSha` → committed,
   head → pending (try again), else stale. Never a second PATCH in the same request.
6. Before step 3, claim the proposal (`status: 'approving'`, Blobs `onlyIfMatch: <etag>`) so a double
   click can't commit twice; afterwards record `{commitSha, committedAt, approverSub}` with status `committed`.
