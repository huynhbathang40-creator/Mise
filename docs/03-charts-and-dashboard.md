# 03: Charting library and automatic chart selection

## Library comparison

| | **Apache ECharts** | **Chart.js** | **Observable Plot** |
|---|---|---|---|
| License | Apache-2.0 | MIT | ISC |
| Rendering | Canvas **or SVG** (switchable per chart) | Canvas only | SVG |
| Size | Large if you import everything. Modular imports (`echarts/core` + only the charts and components you use) cut it a lot. | Small (tree-shakeable registerables) | Small, but depends on parts of d3 |
| Chart types | Very broad: line, bar, pie, scatter, heatmap, treemap, boxplot, calendar, geo | Core types plus plugins | Grammar of graphics (marks), very flexible for static views |
| Interactivity | Built in: tooltips, legend toggle, `dataZoom` (pinch and slider), brush selection, events for cross-filtering | Tooltips, legend. Zoom needs a plugin. | Tooltips (`tip` mark) and pointer interactions. Zoom and brush are mostly do-it-yourself. |
| Touch / mobile | Good touch support (pinch-zoom via dataZoom inside). The SVG renderer is lighter on memory on phones. | OK | OK (static SVG) |
| Accessibility | `aria` option: auto-generated chart descriptions and **decal patterns** (not color alone) | Canvas is invisible to screen readers. You must add your own fallback text or table. | SVG with `ariaLabel`/`ariaDescription` options |
| Theming / dark mode | Themes, runtime theme switch | Options | CSS / options |
| Large data | Handles big series (sampling, `large` mode, progressive rendering) | Fine for moderate data. Use decimation for large line charts. | Best with pre-aggregated data |

## Pick: **Apache ECharts**

Why: the dashboard needs **filters, cross-filtering, top-N, zoomable trends and KPI cards on a
phone**, and ECharts has these built in: dataZoom, brush, events and responsive `media` queries.
It also has the best accessibility story of the three (aria descriptions + decal patterns).
Its size cost is controlled with modular imports, and Mise already loads a multi-MB Wasm engine,
so charts are not the bottleneck. Chart.js would need plugins plus our own a11y layer. Plot is
excellent for static exploratory graphics but needs more custom code for interactive dashboards.

Usage rules:
- Import modularly: `import * as echarts from 'echarts/core'; import { LineChart, BarChart, PieChart } from 'echarts/charts'; import { GridComponent, TooltipComponent, DataZoomComponent, AriaComponent, DatasetComponent } from 'echarts/components'; import { SVGRenderer, CanvasRenderer } from 'echarts/renderers';`
- Use `renderer: 'svg'` on mobile and canvas for charts with more than about 5k points.
- Always set `aria: { enabled: true, decal: { show: true } }`.
- **Every chart has a "View as table" toggle** with the same aggregated data and its SQL
  ("Show your work"). This covers screen readers and copy/paste.
- Charts receive **aggregated** rows from DuckDB (`GROUP BY`), never raw rows.
  Cap series points (for example by bucketing dates by day, week or month).

## Column typing (semantic types)

Profile output (02) → semantic type per column:

| Semantic type | Rule (after cleaning) |
|---|---|
| `date` | DATE/TIMESTAMP, or a parseable date string in at least 95 % of non-null values |
| `measure` | Numeric, not ID-like, more than 10 distinct values or a decimal, and not a year |
| `year` | Integer in the range 1900–2100 named like `year|năm|yr`. Treat as a time axis. |
| `id` | Distinct count ≈ row count, or name matches `id|code|mã|sku` → exclude from charts, use for counts |
| `category` | Text (or a low-cardinality integer) with 2 to about 50 distinct values |
| `high_card_text` | Text with more than 50 distinct values → only top-N, never pie or legend |
| `boolean` | 2 distinct values (true/false, yes/no, có/không) |
| `geo` | Name matches country/province/tỉnh/city. Optional map later; v1 treats it as a category. |

## Auto-pick rules (dashboard generator)

Choose the **primary measure** (the measure with the highest sum and fewest nulls, or one named
like `revenue|sales|amount|doanh thu|value`), the **primary date** and **1–2 key categories**
(the lowest cardinality between 3 and 12, fewest nulls).

| Panel | Condition | Chart | Query |
|---|---|---|---|
| KPI cards (2–4) | Always | Number card + delta vs previous period when a date exists | `SUM(m)`, `COUNT(*)`, `AVG(m)`, `COUNT(DISTINCT id)` |
| Trend | date + measure | Line (area if a single series). Bucket by day, week or month so there are ≤ 60 points. | `date_trunc(grain, d), SUM(m)` |
| Breakdown | category (≤ 12) + measure | Horizontal bar sorted descending. Use a **donut only** if ≤ 5 categories and part-to-whole makes sense. | `GROUP BY c ORDER BY SUM(m) DESC` |
| Top N | high-cardinality text + measure | Horizontal bar of the top 10 + "Other" | `ORDER BY ... LIMIT 10` |
| Distribution | measure, no date | Histogram (bar over bins) or boxplot | `histogram`/`width_bucket` |
| Relationship | 2 measures | Scatter (sample ≤ 5k points) | `USING SAMPLE 5000` |
| Category × time | date + category (≤ 6) + measure | Multi-line or stacked bar | `GROUP BY grain, c` |
| No measure | only categories | Count of rows per category (bar) | `COUNT(*)` |

Filters: a date-range slider (if there is a date) plus dropdown chips for the 1–2 key categories.
A filter change rewrites one `WHERE` clause shared by every panel. Each panel re-queries DuckDB,
which runs in milliseconds on aggregated data. Clicking a bar also adds a filter (cross-filter).

Layout: a single column on phones (KPI row scrolls horizontally), two columns at 768 px and up.
The dashboard spec is stored in the recipe (`dashboard` key) so next month's file gets the same
dashboard.

## Decisions

- Apache ECharts with modular imports, aria + decal on, and SVG renderer on mobile.
- Deterministic rule-based chart picking (no AI), described above, with unit tests for
  each rule.
- Every chart has a table view and its SQL.

## Sources

- Apache ECharts handbook (import and modular build): https://echarts.apache.org/handbook/en/basics/import/
- ECharts accessibility (aria, decal): https://echarts.apache.org/handbook/en/best-practices/aria/
- ECharts option reference (dataZoom, brush, media): https://echarts.apache.org/en/option.html
- Chart.js docs (integration, tree shaking): https://www.chartjs.org/docs/latest/getting-started/integration.html
- Chart.js accessibility: https://www.chartjs.org/docs/latest/general/accessibility.html
- Observable Plot docs: https://observablehq.com/plot/
- Observable Plot accessibility options: https://observablehq.com/plot/features/marks#mark-options
- DuckDB date_trunc / histogram functions: https://duckdb.org/docs/stable/sql/functions/date
