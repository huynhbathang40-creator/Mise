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
| Sonnet 5.5 | `claude-sonnet-5-5` | $2 / $10 | Insight fallback only; build agents |
| Opus 5.5 | `claude-opus-5-5` | $4 / $20 | Judgment agents (orchestrator, architect, security, console) |

- Two Anthropic workspaces with separate keys: **insights** (public app) and **agents** (console).
  The owner sets the spend limit on the console workspace (D5).
- Agent chat uses each agent's own model from its file (D5); long jobs cap `max_tokens`, turns
  (≈ 40) and a daily token budget counter in Blobs with a hard stop.
- Prompt caching on system prompts and few-shot blocks. Send aggregates only (small payloads).
- Log tokens per call (input/output/cached) and show "spent today / this month" in `/agents`.

## Netlify Free plan (D10)
- Credit-based Free plan: Functions, streaming, background Functions and Blobs are available;
  bandwidth and build minutes are limited.
- Precache the DuckDB-WASM bundle in the service worker; cache World Bank responses 24 h;
  rate-limit `/api/insights`; Deploy Previews off (D2) saves build minutes.
- Never add paid add-ons or a paid plan without the owner's decision.
