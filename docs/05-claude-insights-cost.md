# 05: Insights with the Claude API (cheap, safe, verifiable)

## Pipeline: numbers come from code, words from Claude

```
DuckDB (browser) ──► insight candidates (facts + SQL) ──► redact/aggregate ──► Netlify Function ──► Claude
      ▲                                                                                          │
      └──────── app fills placeholders with formatted numbers ◄── JSON templates (EN + VI) ◄──────┘
```

1. **Candidate generation (code, in the browser).** For the dashboard spec (03), run a fixed set
   of insight queries. Each one returns a *fact* object and keeps its SQL:
   - biggest contributor (`top category share`), period-over-period change, best/worst period,
     trend direction (slope sign over buckets), concentration (top-3 share), outlier count,
     data-quality caveat (from the Health Score).
   ```json
   {"id": "i3", "kind": "period_change", "metric": "Amount", "grain": "month",
    "facts": {"v1": {"value": 125430.5, "fmt": "currency"}, "v2": {"value": 0.128, "fmt": "percent"},
              "period": "2026-11", "prev_period": "2026-10", "direction": "up"},
    "sql": "SELECT date_trunc('month', order_date) m, SUM(amount) ... "}
   ```
2. **Ranking (code).** Score candidates by size of effect and keep the top 5–8.
3. **Phrasing (Claude).** Send only the facts, with numbers as placeholders. Claude returns one
   sentence per insight per language **with placeholders, no digits**:
   `"Doanh thu tháng 11 tăng {{v2}} so với tháng 10, đạt {{v1}}."`
4. **Validation (code).** Reject any EN/VI text containing a digit `[0-9]` outside `{{...}}`, an
   unknown placeholder, or a missing required placeholder. On failure, retry once, then fall back
   to a built-in **template sentence** (no AI). Insights therefore never block on the API.
5. **Rendering (code).** Fill in placeholders with `Intl.NumberFormat('en-US' | 'vi-VN', ...)` and
   dates with `Intl.DateTimeFormat`. The **"Show your work"** button shows the stored SQL,
   lets the user re-run it in DuckDB and shows the result table. It is fully local.

The model therefore *cannot* invent a number: it never sees a number it is allowed to write,
and any digit it writes is rejected. (It does see the values, so it can choose words like
"rose" or "fell" correctly. The `direction` field also gives it that.)

## Privacy: what may be sent

Privacy Mode means **only schema + aggregates**:
- Column names and semantic types. Offer **"alias column names"** (`Column A`) for sensitive headers.
- Aggregated facts (sums, shares, counts, period labels).
- Category labels **only** from columns not flagged as personal data. Name, email, phone, ID
  number or address patterns (EN and VI, for example `họ tên`, `sđt`, `cmnd/cccd`) are replaced by
  `Item 1..n`. Groups with **fewer than 5 rows** are dropped from what is sent (small-cell suppression),
  so a top-N list cannot reveal one person's value.
- Never raw rows, never sample values, never the file.
- A per-session toggle "AI phrasing off" uses templates only. It is also the automatic offline
  behaviour.
- Show the exact JSON payload in a "What we send" panel (trust and Learn mode).

## Model choice

| Model | ID | Price in / out per 1M tokens | Use |
|---|---|---|---|
| **Claude Haiku 5.5** | `claude-haiku-5-5` | $0.10 / $0.50 (prompts ≤ 100K tokens) | **Default for insight phrasing.** Short structured task, high volume. |
| Claude Sonnet 5.5 | `claude-sonnet-5-5` | $2 / $10 | **Fallback only** (validation failure after retry, refusal, or owner review finds Haiku's Vietnamese not natural enough) |
| Claude Opus 5.5 | `claude-opus-5-5` | $4 / $20 | Agent Console only (08). Not for per-file insights. |

(Prices from the Anthropic model table cached 2026-11-03. Re-check https://platform.claude.com/docs/en/about-claude/pricing before launch.)

**Decision D4:** Haiku is the default **without a paid eval for now**. The owner (native speaker) reviews a fixed sample sheet of EN/VI sentences instead. *(Original proposal, deferred:)* confirm with a small eval (09): 50 fixture datasets, native-speaker
rating of VI sentences, plus the automatic number-leak check. If Haiku fails the quality bar,
switch the default to Sonnet 5.5. The cost difference is about $0.02 per file (table below).

Request settings for phrasing:
- `output_config: { format: <JSON schema>, effort: "low" }`: structured output guarantees parseable
  JSON. Low effort suits a short rewriting task.
- Haiku 5.5 runs adaptive thinking by default. For this task, disable thinking
  (`thinking: { type: "disabled" }`, allowed on Haiku 5.5 at effort `high` or below) or keep effort
  `low`. Measure both in the eval.
- `max_tokens` about 2,000 (8 insights × 2 languages ≈ 600–1,000 tokens).
- Non-streaming is fine (it finishes in a few seconds, well under the 60 s sync Function limit).
- **Refusals** (D20): check `stop_reason === "refusal"` before reading content. On a refusal, **stop and
  use the template sentences; never retry on another model** and never send `fallbacks`. (The Sonnet
  fallback stays for errors and overload only, not for refusals.)
- No assistant prefill (removed on current models). Use structured outputs instead.

## Prompt caching

- Put the **stable part first**: system prompt (style guide for EN and VI, rules about placeholders,
  glossary such as "doanh thu", "lợi nhuận", "tăng/giảm", 3 worked examples) ≈ 1,500 tokens →
  `cache_control: { type: "ephemeral" }` on the last system block.
- Variable part last: the facts JSON in the user message.
- Haiku 5.5's minimum cacheable prefix is **512 tokens**, so the 1,500-token system prompt caches.
  Cache reads cost about 0.1× input and writes 1.25× (5-minute TTL). Many users hitting the same
  Function within 5 minutes share the cache (same workspace, same prefix bytes). Keep the
  system prompt byte-identical: no timestamps, sorted JSON.
- Check `usage.cache_read_input_tokens` in Function logs.
- Batch API (50 % off) does **not** fit, because users are waiting. The caching saving is small in
  absolute dollars, but it is free.

## Cost per file (estimate)

Assumptions: system 1,500 tokens + facts 2,000 tokens in, 1,000 tokens out, one call per file,
thinking off.

| Model | Input cost | Output cost | **≈ per file** | ≈ per 1,000 files |
|---|---|---|---|---|
| Haiku 5.5 (no cache hit) | 3,500 × $0.10/M = $0.00035 | 1,000 × $0.50/M = $0.0005 | **≈ $0.001** | ≈ $0.85 |
| Haiku 5.5 (system cached) | ≈ $0.00022 | $0.0005 | ≈ $0.0007 | ≈ $0.72 |
| Sonnet 5.5 | 3,500 × $2/M = $0.007 | 1,000 × $10/M = $0.01 | **≈ $0.017** | ≈ $17 |
| Opus 5.5 | $0.014 | $0.02 | ≈ $0.034 | ≈ $34 |

A retry or regeneration doubles the cost of that file. Thinking tokens (if enabled) bill as output.
Because the app is free with no accounts, put **hard caps** in front of this (see 07 and 08):
a per-IP rate limit on the Function, a daily global token budget counter in Netlify Blobs, and a
monthly **spend limit on a dedicated Anthropic workspace** for Mise's public key.

## Netlify Function sketch (TypeScript, `@anthropic-ai/sdk`)

```ts
// netlify/functions/insights.mts
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type { Config } from "@netlify/functions";

const client = new Anthropic({ apiKey: Netlify.env.get("ANTHROPIC_API_KEY") });
const Out = z.object({ insights: z.array(z.object({ id: z.string(), en: z.string(), vi: z.string() })) });

export default async (req: Request) => {
  const payload = await req.json();            // { facts: [...] }, validate size and shape first (zod)
  const res = await client.messages.parse({
    model: "claude-haiku-5-5",
    max_tokens: 2000,
    system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: JSON.stringify(payload) }],
    output_config: { format: zodOutputFormat(Out), effort: "low" },
  });
  if (res.stop_reason === "refusal" || !res.parsed_output) return Response.json({ fallback: true });
  return Response.json(res.parsed_output);    // client runs the digit/placeholder validator again
};

export const config: Config = {
  path: "/api/insights", method: "POST",
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
```
(Check the SDK reference for exact helper names before coding. Validate the payload server-side,
reject more than about 20 KB, and run the digit validator on the server too.)

## Decisions

- Code computes every number and keeps the SQL. Claude only writes placeholder templates. A digit
  validator rejects anything else, and there is a template fallback.
- Default model `claude-haiku-5-5` (≈ $0.001 per file), with placeholder templates, the digit validator and template fallback; Vietnamese reviewed by the owner (paid eval deferred, D4). Fallback
  `claude-sonnet-5-5`.
- Cached system prompt, structured outputs, effort low.
- Privacy: schema + aggregates only, PII-column labels masked, small-cell suppression, a
  "what we send" panel and an AI-off toggle.

## Sources

- Claude models overview: https://platform.claude.com/docs/en/about-claude/models/overview
- Pricing: https://platform.claude.com/docs/en/about-claude/pricing
- Messages API: https://platform.claude.com/docs/en/api/messages
- Prompt caching: https://platform.claude.com/docs/en/build-with-claude/prompt-caching
- Structured outputs: https://platform.claude.com/docs/en/build-with-claude/structured-outputs
- Streaming: https://platform.claude.com/docs/en/build-with-claude/streaming
- Tool use: https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview
- TypeScript SDK: https://github.com/anthropics/anthropic-sdk-typescript
- Netlify Functions API (rateLimit config, Netlify.env): https://docs.netlify.com/build/functions/api/
- Intl.NumberFormat: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat
