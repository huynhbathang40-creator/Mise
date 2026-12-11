# Architecture Decision Records

Owner: `software-architect` (Ines). Format: Nygard ADRs with Mise's "Alternatives considered"
section (`knowledge/software-architect/docs/adr-format.md`). One decision per file, numbered
`NNNN-kebab-title.md`, numbers never reused. A reversed ADR is kept and marked
`superseded by NNNN`.

[decisions.md](../decisions.md) sits above every ADR. An ADR may refine an owner decision but never
contradict it; if it would, it stays `proposed` and the orchestrator asks the owner.

ADRs 0001 to 0008 were marked `accepted` on 2026-12-11, when the owner approved the Phase B build: they are
the binding contracts for it. An accepted ADR is not edited to change its decision; a new ADR supersedes it.
Clarifications that keep the decision (as in 0003 and 0007 on 2026-12-11) say so in their Context.

| # | Title | Status | Owner decisions |
|---|---|---|---|
| [0001](0001-module-boundaries-and-contracts.md) | Module boundaries and typed contracts | accepted | D0, D9, D17 |
| [0002](0002-worker-api.md) | Engine worker API | accepted | D0, D8, D9, D13 |
| [0003](0003-agents-entry-and-csp.md) | `/agents` entry, account screens and one CSP per response | accepted | D1, D15, D16, D17 |
| [0004](0004-agent-prompts-in-functions-bundle.md) | Agent prompts live in the Functions bundle, never in `dist/` | accepted | D5, D15 |
| [0005](0005-approve-guardrails.md) | Approve guardrails: path lists, caps, re-checks | accepted | D2, D3, D15, D17 |
| [0006](0006-health-score-config.md) | Health Score: severity, weights config, golden tests | accepted | D12 |
| [0007](0007-recipe-dates-locale-casts-trim.md) | Recipe contract: date order, number format, casts, trim | accepted | D13, D14 |
| [0008](0008-optional-accounts-and-auth.md) | Optional accounts and the auth architecture (`profiles.role` check in Functions) | accepted | D0, D1, D15, D17, D19 |

## Checking

`node knowledge/software-architect/examples/02-adr-lint.mjs docs/adr` lints the ADR files (it skips this
README).
