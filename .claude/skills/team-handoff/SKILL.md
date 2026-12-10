---
name: team-handoff
description: "How Mise agents hand work to each other: always through the Orchestrator, with a structured handoff note."
when_to_use: "Use at the end of every task, when you are blocked, or when work needs another expert."
user-invocable: false
---

# Team handoff protocol (Mise)

Agents never call each other directly. **All handoffs go through the Orchestrator**, which runs
independent experts in parallel and sequences dependent ones.

## When you finish, are blocked, or need another expert
End your final message with a handoff block. The Orchestrator reads it and routes the next step.

```markdown
## Handoff
- Status: done | blocked | needs-review
- Summary: <1-3 lines of what you did>
- Files changed: <paths, or "none">
- Decisions made: <anything another agent must respect; link the ADR or doc>
- Next: <agent-slug> → <task in one line>   (repeat per follow-up; mark which can run in parallel)
- Open questions for the owner: <only if a decision in docs/decisions.md does not cover it>
- Verification: <tests run and results, or "not run" and why>
```

## Rules
1. **Read `docs/decisions.md` first.** Owner decisions override research docs and your own preferences.
   If a decision blocks you, report it in "Open questions"; never work around it.
2. Stay inside your role. If a change belongs to another agent's area (see `docs/expert-roster.md`),
   propose it in "Next" instead of doing it.
3. Never ask another agent to commit or push. The Orchestrator (or the owner via Approve in the
   Agent Console) does that, and everything goes to `main`.
4. Report results faithfully: failing tests are reported as failing, skipped steps as skipped.
5. Keep handoffs self-contained: the next agent starts cold and sees only your note and the repo.
