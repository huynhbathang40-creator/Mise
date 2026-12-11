# 0005: Approve guardrails: path lists, caps and re-checks

Status: proposed
Date: 2026-12-11

## Context
Approve makes one atomic Git Data API commit straight to `main`, with no branch, no preview and no
promote step (D2). The GitHub token is a fine-grained PAT for this repo with Contents read and write
(D3), so GitHub cannot restrict it to paths; our Functions must. D3 requires server-side allow and
deny lists, checked before a proposal is stored and again before it is committed. D15 makes the repo
public and adds no MFA in v1, so the single `super_admin` session is the only human gate. D17 moves
the role into `public.profiles.role` and requires the token and role check on every console request.

Interview 01 named "a bad or prompt-injected proposal breaks production or weakens its own
safeguards" as a top-three risk. Interview 04 (R3 to R5, G4) asked for path normalization, a
case-insensitive deny list that always wins, caps of 20 files and 200 KB, rejection of the whole
proposal when any path is denied, diff screening, and three privacy-critical paths moved to the deny
list: `src/contracts/**`, `src/insights/payload/**` and `src/app/api/**`. Without them one approved
change could loosen the payload schema on both sides at once, or weaken PII masking in a way no schema
can catch.

## Decision
We will keep the path rules in one module, `netlify/functions/_lib/paths.ts`, which is itself under a
denied path, and call it from both `propose_change` and `approve`. A path is first normalized and
rejected if it is empty, absolute, starts with `/` or `./`, contains `..`, a backslash, NUL or another
control character, or ends in a space or a dot. Matching ignores case. A path must match the allow list
and must not match the deny list; deny always wins; one bad path rejects the whole proposal; delete
actions are checked like writes.

The allow list stays `src/**`, `tests/**`, `docs/**` and `public/locales/**`. The deny list is the
docs/08 list (`.claude/**`, `CLAUDE.md`, `knowledge/**`, `docs/decisions.md`, `netlify/**`,
`netlify.toml`, `.github/**`, `package.json`, `package-lock.json`, `scripts/**`, `**/.env*`, `**/*.pem`,
`vite.config.*`) plus the interview 04 G4 paths `src/contracts/**`, `src/insights/payload/**` and
`src/app/api/**`, plus four more that we add here: `src/agents/**`, because a changed console UI could
call Approve with the owner's session; the service worker source (`src/sw.ts` or the folder that
frontend-engineer chooses), because it decides what is cached and could intercept requests;
`supabase/**`, because it will hold the `profiles` migration and row level security policies (D17); and
`**/_headers` and `**/_redirects`, because Netlify reads them from the publish folder and they could
replace the CSP or the `/auth/v1/*` rewrite.

We will cap a proposal at 20 files and 200 KB, accept only UTF-8 text, and write every blob with file
mode `100644`, so a proposal can never create a symlink, an executable or a submodule. Diff screening
(interview 04, R5) rejects environment access, network calls and `eval`-style code in `tests/**` and
flags the same patterns elsewhere for review. The proposal contract (`src/contracts/proposal.ts`,
validated with zod in the Function) stores `base_sha`, the files, the screening result and the status.

Approve will re-run everything on the server: the Supabase token and the `super_admin` role from
`profiles` (ADR 0008), the `Origin` check, the proposal schema, the path rules, the caps and the
screening. It then moves the status from `pending` to `approving` with a conditional Blobs write
(`onlyIfMatch` on the ETag), so a double click cannot commit twice. It builds blobs, a tree on
`base_sha`, and a commit, and updates `refs/heads/main` with `force: false`; if `main` has moved, the
proposal becomes `stale` and nothing is committed. The commit message is built on the server from the
proposal title and id; it never contains a model id, and a title that contains one is rejected.

## Consequences
An agent cannot change its own prompts, permissions, Functions, build, dependencies, CI, headers,
redirects, service worker, auth schema, payload code or console UI from the console, and those changes
go through the owner's own commits. The remaining agent-reachable surface (`src/**` minus the deny list,
`tests/**`, `docs/**`) still runs in the production build, so the empty-environment build, the test
suite, the boundary check, the secret scan (interview 04, R1) and Netlify instant rollback remain part
of the defence. Some legitimate work, such as a new insight field in the payload, can no longer be done
from the console; that friction is intended.

The deny list will grow; every addition needs a line of reasons here or in docs/08 so later readers
know why. The exact service-worker path is pinned when frontend-engineer creates it.

Follow-ups: security-privacy-expert reviews the four additions (GATE); agent-console-engineer
implements `paths.ts` with table tests (mixed allowed/denied proposal, case tricks, `..`, mode
`120000`, double Approve, stale base); meta-agent updates the deny list in the skills and knowledge
(MA2).

## Alternatives considered
A GitHub ruleset that blocks `netlify/**` and the other denied paths for pushes was not adopted yet:
it is unverified whether a path-restricting ruleset is available for this repo without requiring pull
requests, which D2 rules out (interview 04). If it is, it would be an extra layer on top of
`paths.ts`, never a replacement. Allow list only, without a deny list, was rejected because the allow list is broad
(`src/**`) and the dangerous paths sit inside it. Checking only at Approve was rejected by D3 and
because stored proposals in Blobs could be edited between store and commit.
