---
name: echarts
description: "Apache ECharts in Mise: modular imports, SVG renderer on mobile, aria and decal, dataZoom, brush, theming."
when_to_use: "Use when writing or reviewing chart code."
user-invocable: false
---

# Apache ECharts

Docs: https://echarts.apache.org/handbook/en/basics/import/ · aria: https://echarts.apache.org/handbook/en/best-practices/aria/

- **Modular imports only:** `echarts/core` + `LineChart, BarChart, PieChart, ScatterChart, BoxplotChart` +
  `GridComponent, TooltipComponent, DataZoomComponent, AriaComponent, DatasetComponent, LegendComponent` +
  `SVGRenderer, CanvasRenderer`; `echarts.use([...])`. Lazy-load the dashboard route.
- `renderer: 'svg'` on mobile; canvas for > ~5k points.
- Always `aria: { enabled: true, decal: { show: true } }` (patterns, not color alone).
- Data comes from DuckDB **aggregates** via `dataset.source`; never raw rows.
- Touch: `dataZoom: [{type: 'inside'}, {type: 'slider'}]` on trends; tooltips `confine: true`.
- Events: `chart.on('click', ...)` → add a filter chip (cross-filter).
- Theme from Sable's design tokens (light + dark; register both themes, switch with
  `prefers-color-scheme`). Respect `prefers-reduced-motion` (`animation: false`).
- Resize with a `ResizeObserver`; dispose charts on unmount (memory on phones).
- Numbers in axes/tooltips use `Intl.NumberFormat` for the current locale (en-US / vi-VN).
- A wrapper component `<Chart spec>` owns init/dispose/resize so feature code stays declarative.
