---
name: chart-selection-dashboard
description: "Mise's rule-based chart auto-pick from semantic column types, and the dashboard composition (KPI cards, trend, breakdown, top N, filters)."
when_to_use: "Use when deciding chart types, designing the auto-generated dashboard, filters, cross-filtering or KPI layout."
user-invocable: false
---

# Chart selection and dashboard composition

Deterministic rules, no AI (`docs/03`).

Semantic types: `date`, `measure`, `year` (1900-2100, time axis), `id` (exclude from charts, count),
`category` (2-~50 distinct), `high_card_text` (> 50, top-N only), `boolean`, `geo` (category in v1).

Pick a **primary measure** (name like revenue|sales|amount|doanh thu|value, else highest sum,
fewest nulls), **primary date**, **1-2 key categories** (cardinality 3-12, fewest nulls).

| Panel | When | Chart |
|---|---|---|
| KPI cards (2-4) | always | number + delta vs previous period if a date exists |
| Trend | date + measure | line/area, ≤ 60 buckets (day/week/month) |
| Breakdown | category ≤ 12 | horizontal bar sorted desc; donut only if ≤ 5 and part-to-whole |
| Top N | high-card text | top 10 + "Other" bar |
| Distribution | measure, no date | histogram / boxplot |
| Relationship | 2 measures | scatter, sample ≤ 5k |
| Category × time | date + category ≤ 6 | multi-line / stacked bar |
| No measure | categories only | count per category |

- Filters: date-range + 1-2 category chips; one shared `WHERE` for all panels; clicking a bar
  adds a filter (cross-filter). Show active filters as removable chips.
- Layout: one column on phones (KPI row scrolls horizontally), two columns ≥ 768 px.
- Every panel: title in plain words, "View as table" toggle, "Show your work" SQL.
- Store the spec in the recipe `dashboard` key so next month's file gets the same dashboard.
- Each rule has a unit test with a fixture schema.
