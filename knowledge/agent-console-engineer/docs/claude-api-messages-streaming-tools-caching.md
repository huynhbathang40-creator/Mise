# Claude API: Messages, models, streaming, tool use, prompt caching

Retrieved 2026-12-10 from the bundled Claude API reference skill (the model table is cached
2026-11-03; check the live pricing page before launch). SDK in the harness: `@anthropic-ai/sdk` 1.20.0.

Sources:
- Claude API docs: https://platform.claude.com/docs/en/api/messages
- Models overview: https://platform.claude.com/docs/en/about-claude/models/overview
- Prompt caching: https://platform.claude.com/docs/en/build-with-claude/prompt-caching
- Streaming: https://platform.claude.com/docs/en/build-with-claude/streaming
- Tool use: https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview

## Models used by Mise (exact IDs; never add date suffixes)

| Use | Model ID | Context | Input $/MTok | Output $/MTok | Cache read |
|---|---|---|---|---|---|
| Insight phrasing (default, D4) | `claude-haiku-5-5` | 1M | $0.10 (≤100K prompt) | $0.50 | ~0.1× |
| Insight fallback; Sonnet agents | `claude-sonnet-5-5` | 1M | $2.00 | $10.00 | $0.10 |
| Opus agents | `claude-opus-5-5` | 1M | $4.00 | $20.00 | $0.20 |

Agent frontmatter `model: opus|sonnet|haiku` maps to these IDs (D5: each agent chats on its own model).

Behaviour that matters:
- **Thinking:** use `thinking: {type: 'adaptive'}` or omit it. On Opus 5.5 `{type:'disabled'}` and
  `budget_tokens` return **400**. On Sonnet 5.5 `disabled` returns 400 (use `{type:'between_tools'}` at
  effort ≤ high to turn it off). Haiku 5.5 allows `disabled` only at effort ≤ high.
- **Effort:** `output_config: {effort: 'low'|'medium'|'high'|'xhigh'|'max'}`. Opus 5.5 and Haiku 5.5
  **default to `medium`**; Sonnet 5.5 defaults to `high`. Set it explicitly. Insight phrasing: `low`.
- **Thinking display** defaults to `"omitted"` (empty thinking text). For a chat UI, set
  `display: 'summarized'`, or the user just sees a pause.
- **No assistant prefill** on these models (400). Use structured outputs or instructions.
- **Forced `tool_choice` `any`/`tool` returns 400** on Opus 5.5 and Sonnet 5.5. Use `auto` +
  `strict: true` + a prompt that names the tool.
- **No `temperature`/`top_p`/`top_k`** (400 on current models).
- **`stop_reason: 'refusal'`**: always check `stop_reason` before reading content. For Opus 5.5
  and Sonnet 5.5 the reference recommends the server-side fallback (beta
  `server-side-fallback-2026-07-01`, `fallbacks: 'default'`). **Mise does NOT use it (owner decision D20,
  2026-12-11):** a refusal ends the turn, runs no tools, the console shows that the agent declined, and no
  other model is tried. A refused insight call goes to the template sentences, not to Sonnet.
- **Budget accounting (D20):** settled tokens = `input_tokens + cache_creation_input_tokens +
  0.1 × cache_read_input_tokens + output_tokens`, rounded up (both daily counters).

## Messages request shape (TypeScript)

```ts
import Anthropic from '@anthropic-ai/sdk';
// Mise (D15): always pass the key. `new Anthropic()` would read ANTHROPIC_API_KEY, which is never set,
// and CI fails on a client built without apiKey. The console uses ANTHROPIC_AGENT_KEY.
const client = new Anthropic({ apiKey: requireEnv('ANTHROPIC_AGENT_KEY') });
const stream = client.messages.stream({
  model: 'claude-sonnet-5-5', max_tokens: 16000,
  thinking: { type: 'adaptive' }, output_config: { effort: 'medium' },
  tools: [proposeChange],                           // stable order: part of the cache prefix
  system: [{ type: 'text', text: systemPrompt, cache_control: { type: 'ephemeral' } }],
  messages,                                         // Anthropic.MessageParam[]
});
stream.on('text', (delta) => send(delta));          // forward to the browser
const msg = await stream.finalMessage();            // full Anthropic.Message
```

Use SDK types (`Anthropic.MessageParam`, `Anthropic.Tool`, `Anthropic.ToolUseBlock`,
`Anthropic.ToolResultBlockParam`) and typed errors (`Anthropic.RateLimitError`, `Anthropic.APIError`).
Don't string-match errors. The SDK retries 2× by default; the TS timeout is in **milliseconds**.

**Observed by running `examples/02`:** SDK 1.20.0 sends `apiKey` as `authorization: Bearer …`, not
`x-api-key`. Log redaction must cover both headers.

## Streaming events

`message_start` → (`content_block_start` → `content_block_delta`* → `content_block_stop`)* →
`message_delta` (has `stop_reason` and usage) → `message_stop`.
Delta types: `text_delta`, `thinking_delta`, `input_json_delta` (tool input arrives in pieces).
Use `stream.finalMessage()`. Don't wrap `.on()` events in `new Promise()`.
Netlify streaming functions are limited to **60 s / 20 MB**. Long agent work goes to a background
function (15 min) that writes progress to Blobs.

## Tool use (manual loop, needed for human-in-the-loop)

- Loop while `stop_reason === 'tool_use'`: append `{role:'assistant', content: msg.content}`, run the
  tools, and append **all** `tool_result` blocks in **one** user message. Failed tools get `is_error: true`.
- Stop on `end_turn`, `refusal` (never run that turn's tools), or `max_tokens` with a tool_use
  (truncated input: retry, don't run).
- `strict: true` on the tool plus `additionalProperties: false` and `required` gives schema-valid
  input. Still **validate with zod** (the input is untrusted model output), then validate the
  **paths** against the server allow/deny lists.
- Parse tool input as JSON, never raw string matching (escaping varies by model).
- Mise's agent tools: `list_files`, `read_file`, `search`, `propose_change`. `propose_change` only
  stores a proposal in Blobs. Commit happens only on a human Approve.

## Prompt caching

- It is a **prefix match** in the order `tools` → `system` → `messages`. Any byte change invalidates
  everything after it. Keep the tool list and the system prompt frozen; no timestamps or IDs in them.
- `cache_control: {type: 'ephemeral'}` on a block (max **4** breakpoints), or top-level automatic caching.
- **Minimum cacheable prefix is 512 tokens** on Opus 5.5 / Sonnet 5.5 / Haiku 5.5 (the reference says to
  check the docs before relying on it). Shorter prefixes silently don't cache.
- Price: write 1.25× (5-min TTL) or 2× (1-hour); read about 0.1× (0.05× on Opus 5.5 and Sonnet 5.5).
  With 5-min TTL, two requests already break even. Chat turns a few minutes apart keep it warm.
- Check with `usage.cache_read_input_tokens`. If it stays 0, something in the prefix changes each time.
- Mid-conversation operator instructions: add `{role:'system', content}` to `messages` (supported on
  Opus 5.5 / Sonnet 5.5 / Haiku 5.5) instead of editing top-level `system`, so the cache survives.
