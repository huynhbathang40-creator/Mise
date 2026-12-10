# Claude Code skills: reference notes

Source: https://code.claude.com/docs/en/skills (retrieved 2026-12-10).

## Layout
- `.claude/skills/<skill-name>/SKILL.md`, plus optional supporting files in the same folder
  (reference them from SKILL.md so Claude knows when to read them).
- Command name = frontmatter `name` or the directory name (`/skill-name`).
- Frontmatter is read only if the opening `---` is the file's **first line**. If the YAML doesn't
  parse, the skill still loads **with no fields set** (silently losing `user-invocable` etc.).

## Frontmatter fields
All optional; `description` recommended. Names are lowercase-with-hyphens except `when_to_use`.
Unknown fields are ignored without error. Booleans accept true/false/yes/no/on/off/1/0.

| Field | Notes |
|---|---|
| `name` | defaults to the directory name; no `<`, `>`, control or zero-width characters |
| `description` | what + when; **`description` + `when_to_use` are truncated at 1,536 chars** in the listing; put the key use first |
| `when_to_use` | extra triggers, appended to the description |
| `argument-hint`, `arguments` | for `$ARGUMENTS` / `$name` substitution |
| `disable-model-invocation` | `true` = only the user can run it; **also blocks preloading into subagents** |
| `user-invocable` | `false` = hidden from the `/` menu; Claude can still use it (right for background knowledge) |
| `allowed-tools`, `disallowed-tools` | pre-approve / remove tools while the skill is active |
| `model`, `effort` | only for `/name` runs or `context: fork` |
| `context: fork` + `agent` + `background` | run the skill inside a subagent |
| `hooks`, `paths`, `shell`, `metadata`, `license`, `compatibility` | see docs |

Outside Claude Code (claude.ai upload, Skills API) only `name`, `description`, `license`,
`compatibility`, `metadata`, `allowed-tools` are allowed; others are a **hard error** there. Mise's
skills are Claude Code-only, so `when_to_use` and `user-invocable` are fine.

## Invocation and loading
| Frontmatter | User can invoke | Claude can invoke | In context |
|---|---|---|---|
| default | yes | yes | description always; body when invoked |
| `disable-model-invocation: true` | yes | no | description not in context |
| `user-invocable: false` | no | yes | description always; body when invoked |

Subagents with `skills:` get the **full body at startup**, which is why Mise skills stay short and
point to `docs/` and `knowledge/` for detail.

## Troubleshooting (from the docs)
- Skill not triggering: check the description words match how people ask; check YAML parses.
- Triggers too often: make the description more specific.
- Claude stops following a skill: long skills get diluted; keep them focused, move detail to files.
