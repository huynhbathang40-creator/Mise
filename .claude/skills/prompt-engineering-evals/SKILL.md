---
name: prompt-engineering-evals
description: "Design prompts, rubrics and golden sets for Mise's LLM uses (insight phrasing, agent prompts) and run regressions cheaply."
when_to_use: "Use when writing or changing an LLM prompt, the insight templates, or an agent system prompt, or when judging LLM output quality."
user-invocable: false
---

# Prompt engineering and evals

## Insight phrasing prompt (docs/05)
- The model **never sees raw rows** and **never writes digits**. Input = facts with ids and
  placeholders (`{v1}`, `{pct2}`); output = structured JSON sentences that reference placeholders.
- Put stable instructions + few-shot examples first and mark them with `cache_control`
  (minimum cacheable prefix 512 tokens) so repeat calls are cheap.
- Validate output: JSON schema, every placeholder exists, **no digit characters** outside
  placeholders (`/\d/` after removing `{...}`), length cap. On failure: retry once, then use the
  template sentence (always available).

## Evals (decision D4)
- **No paid LLM eval for now.** Free checks run in CI: validator unit tests, fixture payloads
  through a mocked client (MSW), template fallback coverage.
- The owner (native Vietnamese speaker) reviews a **sample sheet**: 20 fixture fact-sets × EN/VI
  sentences, produced by the Insight Writer. Record verdicts in `docs/` and fix templates/prompts.
- If a paid eval is ever revived it needs owner approval: 50 fact-sets, number-leak rate 0,
  placeholder coverage 100 %, VI naturalness rubric 1-5.

## Agent prompts
- Lead with the role and the outcome, then hard rules, then process, then the output format.
- State what *not* to do only where a past failure shows it is needed. Keep it short.
- Regression: keep 3-5 representative tasks per agent; rerun after each prompt change.
