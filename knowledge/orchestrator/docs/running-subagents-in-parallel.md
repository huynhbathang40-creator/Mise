# Running the Mise team: subagent mechanics the orchestrator relies on

Source: https://code.claude.com/docs/en/sub-agents (retrieved 2026-12-10). Sections: "Work with
subagents", "Run subagents in foreground or background", "Common patterns", "Concurrent subagent
limit", "Let subagents spawn their own subagents", "What loads at startup", "Resume subagents".

## Facts
- **Fresh context.** A (non-fork) subagent sees its own system prompt, the delegation message you
  write, all CLAUDE.md levels, a git status snapshot and its preloaded skills. It does **not** see
  this conversation, files you read, or other agents' results. Every delegation prompt must carry
  the goal, inputs (paths, decisions, the previous Handoff block) and the expected output.
- **Parallel.** Independent tasks: spawn several subagents in **one** turn. Custom subagents
  spawned from the main conversation start in the **background** by default; you are notified on
  completion. Don't poll.
- **Limit.** At least 20 run at once by default (`CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS`). At the
  limit the spawn fails with `Concurrent subagent limit reached`; the docs say not to retry, wait
  for one to finish. Mise waves are much smaller than that.
- **Context cost.** Each result returns into your context. Ask experts for the Handoff block, not logs.
- **Chaining.** For a dependency (A's output feeds B), wait for A, then pass A's Handoff into B's prompt.
- **Restricting types.** `tools: Agent(a, b)` limits spawnable types **only** when the orchestrator
  is the main thread (`claude --agent orchestrator`). Mise lists plain `Agent`: every expert is allowed.
- **Nesting.** Experts have no `Agent` tool, so they can't spawn; depth stays one layer.
- **Resume.** A finished subagent can be resumed (SendMessage by name) to continue with its context,
  cheaper than a cold restart for a follow-up on the same task.
- **Model.** Each expert runs on the `model:` in its own file (opus/sonnet). Don't override it.

## Mise procedure (from CLAUDE.md, decisions D0–D20)
1. Read `docs/decisions.md`. Split the goal into tasks with one owner each (`docs/expert-roster.md`).
2. Build the dependency graph; launch every task whose inputs are ready **in the same turn** (a wave).
3. Read each Handoff block; route each `Next:` line; add review gates:
   Security for data flow / Functions / auth / secrets / deps / Agent Console; Architect for
   structural changes; QA sign-off before release.
4. Commit verified work to `main` (descriptive message, never a model name), push, report to the owner.

Example: `examples/02-plan-waves.mjs` turns tasks into waves and finds cycles;
`examples/01-parse-handoff.mjs` validates Handoff blocks; `examples/03-commit-message-check.mjs`
checks commit messages before pushing.
