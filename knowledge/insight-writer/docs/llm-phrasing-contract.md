# Phrasing insights with Claude without letting it touch numbers

Sources (retrieved 2026-12-10): Claude API docs via the bundled API reference
(model table cached 2026-11-03):
- Structured outputs: https://platform.claude.com/docs/en/build-with-claude/structured-outputs
- Models: https://platform.claude.com/docs/en/about-claude/models/overview
- Prompt caching: https://platform.claude.com/docs/en/build-with-claude/prompt-caching
Decision D4 (`docs/decisions.md`): Haiku default, Sonnet fallback (errors/overload only; a refusal goes straight to
the template, D20), templates last; no paid eval;
the owner reviews Vietnamese.

## API facts to rely on
- Default model `claude-haiku-5-5` ($0.10 in / $0.50 out per MTok up to 100K prompt); fallback
  `claude-sonnet-5-5` ($2 / $10). Use exact IDs, no date suffix.
- Haiku 5.5 effort defaults to `medium`; set `output_config: {effort: 'low'}` for phrasing.
- **No prefill** and **no temperature** on current models: steer by the prompt and structured outputs.
- Structured outputs: `output_config: {format: {type: 'json_schema', schema}}` makes the reply match
  the schema. Use it so the reply is `{"insights":[{"id","en","vi"}]}`; still validate in code.
- Always check `stop_reason`: on `refusal` or `max_tokens`, use the template sentence.
- Prompt caching needs a stable prefix of at least 512 tokens on the 5.x models; the system prompt +
  style rules + examples are the stable part; the per-file aggregates go last.

## The contract (enforced by examples/01)
1. Code computes every number with SQL (kept for "Show your work") and formats it with Intl.
2. The model receives **only** aggregates and placeholders, e.g.
   `{"id":"top_region","facts":{"region":"{r1}","share":"{p1}"},"template_en":"{r1} brings in {p1} of revenue."}`
3. The model returns sentences that contain **every placeholder exactly once** and **no digits**
   (ASCII 0–9 or any Unicode decimal digit, or spelled-out numbers such as "half", "một nửa").
4. Code substitutes the placeholders. If a check fails, use the template sentence for that insight
   (and log the reason, not the data).
