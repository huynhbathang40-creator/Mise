---
name: claude-api
description: "Use the Claude API from Netlify Functions for Mise: models, Messages, structured outputs, streaming, prompt caching, tool use, refusals."
when_to_use: "Use when writing or reviewing any code that calls Anthropic (insights Function, Agent Console chat and jobs)."
user-invocable: false
---

# Claude API in Mise

Docs: https://docs.claude.com/ (Messages, models, tool use, streaming, prompt caching).
Calls happen **only in Netlify Functions**; the browser never sees a key. **One workspace, two keys (D15):**
`new Anthropic({ apiKey: requireEnv("ANTHROPIC_INSIGHTS_KEY") })` in `insights`, `ANTHROPIC_AGENT_KEY` in the
console Functions; **`ANTHROPIC_API_KEY` is never set** and CI fails on `new Anthropic()` without `apiKey`.
Daily budgets 100k / 300k tokens in Blobs, reserved before and settled after each call (`cost-governance`).

## Models (D4, D5)
- Insights: **`claude-haiku-5-5` default**, `claude-sonnet-5-5` **fallback only**; template fallback always.
- Agent chat: **each agent's own `model:` from its file**, alias → id (`opus` → `claude-opus-5-5`,
  `sonnet` → `claude-sonnet-5-5`, `haiku` → `claude-haiku-5-5`).

## Patterns (`@anthropic-ai/sdk`)
- Insights: `client.messages.parse({ model, max_tokens, system: [{type:"text", text, cache_control:{type:"ephemeral"}}], messages, output_config: { format: zodOutputFormat(Schema) } })`
  → validate (no digits outside placeholders) → retry once → Sonnet fallback → template.
- Chat: `client.messages.stream(...)` piped as SSE from a streaming Function (60 s); system = agent
  prompt with `cache_control`.
- Long jobs: background Function runs the tool loop; checkpoints in Blobs after each turn; caps on
  `max_tokens`, turns and a daily token budget.
- Tool use: define server-side tools (read_file, list_files, search, propose_change); agents
  **cannot commit** — there is no commit tool.
- Handle `stop_reason` (`end_turn`, `max_tokens`, `tool_use`, `refusal`), 429/529 with backoff,
  and log usage (`input_tokens`, `output_tokens`, `cache_read_input_tokens`).
- Never put user rows in a prompt; insights payload = schema + aggregates only.
