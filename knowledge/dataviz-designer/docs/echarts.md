# Apache ECharts reference notes (echarts.apache.org handbook)

Retrieved: 2026-12-10. Examples were run against `echarts@6.1.0`.
Note: the handbook renders its code samples with JavaScript, and the scraper got empty code blocks. The code in
`../examples/` was written against the installed package and **run** to confirm it works.

## Import (tree-shaking)
Source: https://echarts.apache.org/handbook/en/basics/import/
- `import * as echarts from 'echarts'` imports everything. The handbook "encourages" importing only what you need
  from `echarts/core`, `echarts/charts`, `echarts/components` and `echarts/renderers`, then calling `echarts.use([...])`.
- **The tree-shakeable interface includes no renderer.** You must import `CanvasRenderer` and/or `SVGRenderer`
  yourself, and you only pay for what you import.
- TypeScript: compose a minimal `EChartsOption` type from the imported series and component option types. It is stricter than the
  default type, so it catches missing components.
- Learned by running: the ESM build reads `process.env.NODE_ENV`. Vite replaces it; without a bundler you need a shim.

## Accessibility (aria)
Source: https://echarts.apache.org/handbook/en/best-practices/aria/
- Since ECharts 4, ECharts can generate a description of the chart from its title, type and data for screen readers.
  **It is off by default.** Since ECharts 5 there are also **decal patterns**, so series can be told apart without colour.
- **Since ECharts 5 the `AriaComponent` is not imported by default. Without it, aria options do not work.**
- The description is written as an `aria-label` on the chart container. Templates: `aria.general.withTitle`
  / `withoutTitle`. Long datasets should set **`aria.description`** manually.
  (Learned by running: in ECharts 6.1 a manual description set with `aria.label.description` replaces the generated text.)
- Decals: with `aria.enabled: true` and `aria.decal.show: true` the default decals apply. Customise them with
  `aria.decal.decals`.
- Learned by running: with `dataset` + `encode`, the generated label says "the data for North is 0, 1200" (it includes the
  category index), so Mise always writes its own summary sentence.

## Canvas vs SVG
Source: https://echarts.apache.org/handbook/en/best-practices/canvas-vs-svg/
- Canvas suits charts with many elements (heatmaps, large line or scatter charts) and visual effects.
- **SVG uses less memory, which is "important for mobile devices", and stays sharp when zoomed.**
- Choose with `echarts.init(dom, theme, { renderer: 'svg' | 'canvas' })`.
- The SVG renderer was rewritten with a virtual DOM in 5.3.0 and is 2–10× faster.
- Some effects need Canvas (trail effect, heatmap blending). Mise doesn't use them.

## ECharts 6 changes found while running examples
- `grid.containLabel` now logs: "Specified `grid.containLabel` but no `use(LegacyGridContainLabel)`; use
  `grid.outerBounds` instead". Don't use `containLabel` in new code.
- Migration guide (not re-read here): https://echarts.apache.org/handbook/en/basics/release-note/v6-upgrade-guide

## Mise rules derived from these notes
- Modular imports + `AriaComponent` always. SVG renderer on phones, Canvas for more than about 5k points.
- `aria: { enabled: true, label: { description }, decal: { show: true } }`. The description is the same sentence as the
  "View as table" caption.
- Call `dispose()` on unmount.
