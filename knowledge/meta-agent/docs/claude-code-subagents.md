# Claude Code subagents: reference notes

Source: https://code.claude.com/docs/en/sub-agents (retrieved 2026-12-10).

## File format
- Project subagents live in `.claude/agents/*.md`: YAML frontmatter between `---` markers, then the
  Markdown body, which **becomes the system prompt**. Subagents get this prompt plus environment
  details, **not** the Claude Code system prompt.
- Claude Code watches `.claude/agents/`; edits apply to the next delegation without a restart.
- Only `name` and `description` are required. Multi-word fields are **camelCase** (`maxTurns`,
  `disallowedTools`). **Unknown fields are ignored silently**, so a typo just does nothing.
  `claude --debug` logs "does not recognize or apply" for misspelled top-level fields.

## Frontmatter fields (complete list from the docs)
`name`, `description`, `tools`, `disallowedTools`, `model`, `permissionMode`, `maxTurns`,
`autoCompactWindow`, `skills`, `mcpServers`, `hooks`, `memory`, `background`, `omitClaudeMd`,
`effort`, `isolation`, `color`, `initialPrompt`, `experimental` (only key: `cacheTtl` `5m`|`1h`).

- `name`: at most 256 chars, must not start with `-`, must not contain `:`. Filename needn't match.
- `tools`: comma-separated string or YAML list; omitted = inherits every tool available to subagents.
  If nothing resolves, the agent fails to launch.
- `model`: `sonnet`, `opus`, `haiku`, `fable`, a full ID such as `claude-opus-5-5`, or `inherit`.
- `permissionMode`: `default`, `acceptEdits`, `auto`, `dontAsk`, `bypassPermissions`, `plan`, `manual`.
- `memory`: `user` (`~/.claude/agent-memory/<name>/`), `project` (`.claude/agent-memory/<name>/`,
  recommended, shareable via git) or `local` (`.claude/agent-memory-local/<name>/`, not checked in).
  The prompt gets the first 200 lines / 25 KB of `MEMORY.md`, and Read/Write/Edit are **added** to tools.
- `color`: `red`, `blue`, `green`, `yellow`, `purple`, `orange`, `pink`, `cyan`.
- `effort`: `low` … `max`; overrides the session effort but not `CLAUDE_CODE_EFFORT_LEVEL`.
- `isolation: worktree`: temporary git worktree, branched from the **default branch**, not HEAD.

## Files Claude Code skips
- no `name` (treated as documentation); opening `---` not on line 1; `name` starting with `-`,
  containing `:`, or over 256 chars; `name` but no `description`; YAML that doesn't parse.
- `claude plugin validate .claude/agents` finds frontmatter that doesn't parse (not missing names).

## Skills preloading (`skills:`)
- The **full content** of each listed skill is injected at startup, for the **first 32 distinct
  names**. It controls preloading, not access: the agent can still invoke other skills via Skill.
- Skills with `disable-model-invocation: true` **cannot** be preloaded. A missing or disabled skill
  is skipped with a warning in the debug log (no error), so lint for it.

## Spawning and parallelism
- `Agent` in `tools` lets an agent spawn subagents. `Agent(worker, researcher)` restricts the types,
  but **only when the agent runs as the main thread** (`claude --agent orchestrator`); inside a
  subagent the type list is ignored. Omit `Agent` and the agent can't spawn (that's how Mise keeps
  experts from calling each other).
- Nesting: up to **three layers** below the main conversation by default
  (`CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`; `1` turns nesting off).
- At least **20 concurrent subagents** by default (`CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS`). At the
  limit the spawn fails with `Concurrent subagent limit reached`; don't retry, wait.
- Custom subagents spawned from the main conversation start in the **background** by default.
- Parallel research pattern: spawn several subagents for independent areas; each result returns to
  the main context, so keep summaries short. Chain pattern: one subagent after another, the main
  thread passes context along.

## What a subagent sees at startup
- Fresh context: its system prompt, the delegation message, **all CLAUDE.md levels** (unless
  `omitClaudeMd: true`), a git status snapshot, preloaded skills. **Not** the parent's history,
  files already read, or skills already invoked. So a delegation prompt must be self-contained.
- The context window is sized by the subagent's own model.
