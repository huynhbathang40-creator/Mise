---
name: agent-definitions
description: "Write and improve Claude Code subagent files (.claude/agents/*.md) and project skills (.claude/skills/*/SKILL.md) for the Mise team."
when_to_use: "Use when creating, editing, reviewing or debugging an agent or skill definition, or wiring agents to skills."
user-invocable: false
---

# Writing Claude Code agents and skills

Official docs: https://code.claude.com/docs/en/sub-agents and https://code.claude.com/docs/en/skills

## Subagent file `.claude/agents/<slug>.md`
```yaml
---
name: data-profiling-engineer      # lowercase + hyphens, unique, no ":"
description: <when to delegate; the main agent routes on this text>
tools: Read, Write, Edit, Glob, Grep, Bash   # omit = inherit all; least privilege
model: sonnet                      # sonnet | opus | haiku | full id | inherit
skills:                            # full SKILL.md content is preloaded at start
  - duckdb-wasm-sql
  - team-handoff
memory: project                    # .claude/agent-memory/<name>/
color: blue
---
<system prompt = the agent's personality and rules>
```
- Frontmatter keys are exact and camelCase (`disallowedTools`, `permissionMode`, `maxTurns`);
  unknown or misspelled keys are silently ignored.
- Subagents do not inherit skills from the parent; list them in `skills:` (first 32 are used).
  A skill with `disable-model-invocation: true` cannot be preloaded; do not use it in this repo.
- Only agents that orchestrate get the `Agent` tool. Everyone else hands off via the Orchestrator.
- The Agent Console parses this frontmatter at build time (`name`, `description`, `model`, `tools`,
  body). Keep `model` an alias so chat maps it to an API id (D5).

## Skill file `.claude/skills/<name>/SKILL.md`
- Frontmatter: `name`, `description` (+ optional `when_to_use`; together ≤ 1,536 chars),
  `user-invocable: false` for background knowledge.
- Body < 500 lines; put long references in sibling files and link them.
- Write instructions and facts the agent needs every time, not essays. Link `docs/` for depth.

## Quality checklist
- Description says *when* to use, with trigger words. Body has the non-obvious rules.
- No secrets, no owner personal data, no model ids in commit messages.
- After a change: run a smoke task with the agent and compare with the previous version.
