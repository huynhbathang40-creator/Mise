# Architecture Decision Records (ADRs)

Source: Michael Nygard, "Documenting Architecture Decisions", Cognitect blog, 2011-11-15 (CC0):
https://www.cognitect.com/blog/2011/11/15/documenting-architecture-decisions (retrieved 2026-12-10).
See also the community index https://adr.github.io/.

## What Nygard specifies
- Record **"architecturally significant" decisions**: those affecting structure, non-functional
  characteristics, dependencies, interfaces, or construction techniques.
- One ADR = **one decision**, a short Markdown file in the repo, **numbered sequentially and
  monotonically; numbers are never reused**.
- A reversed decision is **kept** and marked **superseded**, with a reference to its replacement.
- Parts:
  - **Title**: short noun phrase ("ADR 9: LDAP for Multitenant Integration").
  - **Context**: the forces at play (technical, political, social, project-local), possibly in
    tension, stated value-neutrally as facts.
  - **Decision**: full sentences, active voice: "We will …".
  - **Status**: `proposed` (not yet agreed) or `accepted`; later `deprecated` or `superseded`.
  - **Consequences**: **all** resulting effects, positive, negative and neutral.
- One or two pages; written as a conversation with a future developer; full sentences, not
  bullet fragments.
- Consequences of one ADR often become the context of the next.

## Mise conventions (skill `architecture-decisions`)
- Path `docs/adr/NNNN-kebab-title.md`, four digits; heading `# NNNN: Title`.
- Mise adds **Alternatives considered**.
- The owner's `docs/decisions.md` (D0–D20 as of 2026-12-11; read the file for the current list) sits above every ADR. An ADR may refine a decision
  but never contradict it; if it must, the status stays `proposed` and the orchestrator asks the owner.
- `examples/02-adr-lint.mjs` checks all of this; `examples/fixtures/adr/0001-engine-worker-contract.md`
  is a worked ADR.
