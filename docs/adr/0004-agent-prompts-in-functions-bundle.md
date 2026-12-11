# 0004: Agent prompts live in the Functions bundle, never in `dist/`

Status: accepted
Date: 2026-12-11

## Context
The Agent Console chats with each agent using its own model and system prompt from
`.claude/agents/*.md` (D5). docs/07 planned a build step that writes `dist/agents.json`, and
`dist/` is the public site, so anyone could download it (interview 01, interview 04 G3). D15 states the
repo is public and that agent prompts stay inside the Functions bundle, never in `dist/`. Interview 04
(R1) requires the build to run with an empty environment, so whatever reads the prompts at build time
must need no secret. `.claude/**` is on the Approve deny list (ADR 0005), so the prompts can only
change through the owner's own commits.

Because the repo is public, the prompt text is readable on GitHub anyway. Keeping it out of `dist/` is
therefore not about secrecy. It keeps internal configuration off the app origin, keeps the public
bundle small, and gives the console Functions one integrity-checked copy that matches the commit they
were built from.

Clarification after the Phase B build review (2026-12-11, keeps the decision): `scripts/build-agents.ts`
also writes each agent's `knowledgeText` (every file of `knowledge/<agent>/`, wrapped in
`<knowledge_file>` tags) into the same generated file, so the chat Function can append it to the cached
system prompt (docs/08 AC1.2). It follows every rule below: Functions bundle only, never `dist/`, never in a
browser response (the list and chat responses are allow lists, and a chat test asserts the field is absent).
The build fails when one agent's knowledge text is over 96 KB (about 24k tokens), because it rides on every
console call and is charged against the 300k daily budget (D15, cached reads at 10 % per D20).

## Decision
We will have `scripts/build-agents.ts` run in the Netlify build, before the Functions are bundled. It
reads `.claude/agents/*.md`, parses the frontmatter, resolves each `model` alias to an API model id
(the mapping in docs/08), and writes `netlify/functions/_generated/agents.json` with
`{name, description, model, skills, prompt, prompt_sha}` for each agent. If the console sends skill text
to the model, the referenced `.claude/skills/*/SKILL.md` files are included the same way. The folder
`netlify/functions/_generated/` is git-ignored, and the console Functions import the JSON so the
bundler inlines it. Nothing under `src/` or `public/` imports or copies it.

We will fail the build when the prompts reach the public output. After `vite build`, the secret scan
also fails if `dist/` contains a file named `agents.json`, any `prompt_sha` value, or a sentinel line
that every agent prompt contains (`## Before you answer`). `GET /api/agents/list` returns only names,
descriptions, models and personalities (description plus first paragraph) to a verified `super_admin`,
never the full prompt.

## Consequences
The prompts reach the model and nowhere else on the site, and each deploy's console runs exactly the
prompts of the commit it was built from. `prompt_sha` lets the console show which prompt version
answered. The build needs no environment variable for this step, so it fits the empty-environment
build. A prompt change takes effect only after a production deploy, which is already the rule because
Approve and the owner both deploy through `main`.

The cost is one build script and a generated file that must never be committed; the `.gitignore`
entry and the scan cover both. Since the repo is public, nobody should put anything in an agent prompt
that would be harmful to read; this ADR does not make the prompts confidential, and docs must not say
it does.

Follow-ups: netlify-engineer wires the script into the build command and the scan (NE1, Phase B);
agent-console-engineer imports the generated file in the console Functions; docs/07 and docs/08 drop
the `dist/agents.json` wording (security-privacy-expert, VS1).

## Alternatives considered
`dist/agents.json` was rejected by D15. Netlify `included_files` with runtime parsing of the `.md`
files was considered; it works, but it moves frontmatter parsing to every cold start and puts the raw
`.claude/` files into the Function archive, while the generated JSON is smaller and validated once at
build time. Committing a generated prompt file was rejected because it would drift from
`.claude/agents/` and would need its own deny-list entry. Storing prompts in Netlify Blobs was rejected
because it would create a second, mutable source of truth outside Git.
