---
name: cost-governance
description: "Keep Mise's Anthropic and Netlify spend low and bounded: model choice, token budgets, spend limits, caching, Free-plan limits."
when_to_use: "Use when choosing a model, adding an LLM call, planning agent jobs, or checking Netlify Free plan usage."
user-invocable: false
---

# Cost governance

## Anthropic (prices per MTok input/output, from docs/05; re-check before launch)
| Model | Id | Price | Use in Mise |
|---|---|---|---|
| Haiku 5.5 | `claude-haiku-5-5` | $0.10 / $0.50 | **Default for insights (D4)**, ≈ $0.001 per file |
| Sonnet 5.5 | `claude-sonnet-5-5` | $2 / $10 | Insight fallback on errors/overload only (not refusals, D20); build agents |
| Opus 5.5 | `claude-opus-5-5` | $4 / $20 | Judgment agents (orchestrator, architect, security, console) |

- **One Anthropic workspace, $10/month spend limit (D15)**, set by the owner in the Claude Console. It holds
  **two API keys**: `ANTHROPIC_INSIGHTS_KEY` (read only by `insights`) and `ANTHROPIC_AGENT_KEY` (read only by
  `agents-chat` and `job-background`), for separate revocation and per-key usage. **`ANTHROPIC_API_KEY` is never
  set** (the SDK would pick it up silently and skip a budget counter); build clients with an explicit `apiKey`.
- **Daily token budgets in Blobs, hard stop (D15, docs/08 §5.11):** store `budget` (store names cannot contain
  `/`), keys `insights/<UTC date>` = 100,000 (`INSIGHTS_DAILY_TOKEN_BUDGET`) and `agents/<UTC date>` = 300,000
  (`AGENTS_DAILY_TOKEN_BUDGET`). **Reserve before the call** (input bytes / 3 + `max_tokens`) with a strong read
  and an `onlyIfMatch` write, **settle after** with the real `usage`. Over budget: insights return
  `{fallback: true}` (templates), the console returns 429. Haiku and the Sonnet fallback share the insights counter.
- The workspace limit cannot tell the keys apart: a busy console day on Opus (~$2) can eat the month in ~5 days.
  A monthly console cap (`AGENTS_MONTHLY_USD_CAP`, store `spend`, key `agents/<YYYY-MM>`) is proposed; the split
  is an owner question (docs/08).
- **Cached reads count at 10 % (D20):** settled usage = `input_tokens + cache_creation_input_tokens +
  0.1 × cache_read_input_tokens + output_tokens`, rounded up, for both counters.
- **Refusals cost no retry (D20):** a refused call is settled and stops; no other model is tried. Insights then
  use templates (the Sonnet fallback is for errors and overload only); the console shows that the agent declined.
- Agent chat uses each agent's own model from its file (D5); long jobs cap `max_tokens`, turns (≈ 40) and
  use a task budget.
- Prompt caching on system prompts and few-shot blocks. Send aggregates only (small payloads).
- Log tokens per call (input/output/cached) and show "spent today / this month" in `/agents`.

## Netlify Free plan (D10)
- Credit-based Free plan: Functions, streaming, background Functions and Blobs are available;
  bandwidth and build minutes are limited.
- Precache the DuckDB-WASM bundle in the service worker; cache World Bank responses 24 h;
  rate-limit `/api/insights`; Deploy Previews off (D2) saves build minutes.
- Never add paid add-ons or a paid plan without the owner's decision.
