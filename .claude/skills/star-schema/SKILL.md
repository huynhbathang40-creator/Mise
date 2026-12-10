---
name: star-schema
description: "Suggest a star schema from one cleaned table: fact, dimensions with surrogate keys, a contiguous date dimension."
when_to_use: "Use when building the Starter Kit tables, star_schema.md, or modeling advice for Power BI/Tableau."
user-invocable: false
---

# Dimensional modeling and star schema

Heuristics (docs/04):
- **Fact** `Fact_<name>`: measures + foreign keys + date key.
- **Dimension** `Dim_<Column>`: each category column with ≤ ~1,000 distinct values, plus columns
  functionally dependent on it (`COUNT(DISTINCT b)` per `a` = 1, e.g. Region → Country).
- **Dim_Date**: contiguous from `MIN(date)` to `MAX(date)` — better whole years for time
  intelligence — with Year, Quarter, Month, MonthName EN + VI, Week, Day, IsWeekend.
- Keys: integer surrogates `DENSE_RANK() OVER (ORDER BY value)`; keep the natural value in the dim.
- No qualifying dimension → ship a flat table + Dim_Date (valid for Power BI).
- Build everything in DuckDB in the browser; export with `COPY ... (HEADER)`; CSVs are UTF-8
  **with BOM** for Excel compatibility.
- `schema/star_schema.md`: a Mermaid `erDiagram`, table/column descriptions, relationship
  directions (one-to-many, single direction from dim to fact), and "Mark Dim_Date as date table".
- `schema/data_dictionary.csv`: column, type, semantic type, description, null %, example
  (examples stay local; this file is only in the user's own download).
