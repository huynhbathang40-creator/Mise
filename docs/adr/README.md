# Architecture Decision Records

Owner: `software-architect` (Ines). Format: Nygard ADRs with Mise's "Alternatives considered"
section (`knowledge/software-architect/docs/adr-format.md`). One decision per file, numbered
`NNNN-kebab-title.md`, numbers never reused. A reversed ADR is kept and marked
`superseded by NNNN`.

[decisions.md](../decisions.md) sits above every ADR. An ADR may refine an owner decision but never
contradict it; if it would, it stays `proposed` and the orchestrator asks the owner.

ADRs move from `proposed` to `accepted` at the Phase A review gate (build plan task GATE:
security-privacy-expert + software-architect).

| # | Title | Status | Owner decisions |
|---|---|---|---|
| [0001](0001-module-boundaries-and-contracts.md) | Module boundaries and typed contracts | proposed | D0, D9, D17 |
| [0002](0002-worker-api.md) | Engine worker API | proposed | D0, D8, D9, D13 |
| [0003](0003-agents-entry-and-csp.md) | `/agents` entry, account screens and one CSP per response | proposed | D1, D15, D17 |
| [0004](0004-agent-prompts-in-functions-bundle.md) | Agent prompts live in the Functions bundle, never in `dist/` | proposed | D5, D15 |
| [0005](0005-approve-guardrails.md) | Approve guardrails: path lists, caps, re-checks | proposed | D2, D3, D15, D17 |
| [0006](0006-health-score-config.md) | Health Score: severity, weights config, golden tests | proposed | D12 |
| [0007](0007-recipe-dates-locale-casts-trim.md) | Recipe contract: date order, number format, casts, trim | proposed | D13, D14 |
| 0008 | Optional accounts and the auth architecture (`profiles.role` check in Functions) | proposed, pending (not written; waits for VS2, build plan task AR2) | D17 |

## Checking

`node knowledge/software-architect/examples/02-adr-lint.mjs <dir>` lints ADR files. It currently
reads every `.md` in the folder, so run it on a copy without this README until the lint skips
`README.md` (tracked for meta-agent).
