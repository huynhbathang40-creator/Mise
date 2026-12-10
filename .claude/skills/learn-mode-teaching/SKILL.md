---
name: learn-mode-teaching
description: "Write Mise's Learn mode: short, accurate explanations of why each data issue and each cleaning step matters for analysis."
when_to_use: "Use when writing issue explanations, step explanations, or teaching content about DAX, M, star schemas or insights."
user-invocable: false
---

# Learn mode teaching

Every issue card and every recipe step has a "Why it matters" text in EN and VI.

Structure (≤ 80 words each):
1. **What** it is, in plain words, with the user's own example (values shown locally only).
2. **Why it matters** for the numbers in Power BI/Tableau (e.g. "Duplicate rows count the same
   sale twice, so Total Sales is too high").
3. **What Mise does** (the default fix) and **when not to** (e.g. "filling missing values with
   the median can hide real gaps; that is why it is off by default").
4. **See the SQL** link (Show your work) and the equivalent Power Query step.

Rules: accurate before simple; no jargon without a gloss; no blame; numbers come from the profile
via placeholders; one idea per card. Cover: missing values, pseudo-nulls, duplicates (row vs key),
text numbers/decimal comma, date formats, category variants, outliers (IQR), constant columns,
star schema, DAX measures vs columns, date tables, LOD vs table calcs.
