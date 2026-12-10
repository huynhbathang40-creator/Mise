// Example 1: tree-shaken ECharts 6 with AriaComponent + SVG renderer, rendered in a real browser.
// Asserts what a screen reader gets (aria-label on the chart container) and that decal patterns exist.
// Run: node knowledge/_harness/run-browser.cjs knowledge/dataviz-designer/examples/01-modular-echarts-aria.mjs
// (In the app, Vite resolves 'echarts/core'; the bare harness import map needs the '.js' file paths used here.)
import * as echarts from 'echarts/core.js';
import { BarChart } from 'echarts/charts.js';
import { GridComponent, TooltipComponent, DatasetComponent, TitleComponent, AriaComponent } from 'echarts/components.js';
import { SVGRenderer } from 'echarts/renderers.js';
export const needsDuckDB = false;

// Without AriaComponent, aria options silently do nothing (handbook: "Aria").
echarts.use([BarChart, GridComponent, TooltipComponent, DatasetComponent, TitleComponent, AriaComponent, SVGRenderer]);

// Finding (from running this): with dataset + encode, the auto description reads "the data for North is 0, 1200"
// (it includes the category index). Write our own one-sentence summary - the same text as the "View as table" caption.
export function summarize(title, rows) {
  const [, ...data] = rows;
  return `${title}. ${data.map(([k, v]) => `${k}: ${v.toLocaleString('en-US')}`).join('; ')}.`;
}

export function breakdownOption(title, rows) {
  return {
    title: { text: title },
    aria: { enabled: true, label: { description: summarize(title, rows) }, decal: { show: true } },
    dataset: { source: rows },                       // aggregated rows from DuckDB, sorted desc
    // ECharts 6: grid.containLabel needs LegacyGridContainLabel; the default outerBounds keeps labels inside.
    grid: { left: 8, right: 16 },
    xAxis: { type: 'value' },
    yAxis: { type: 'category', inverse: true },      // largest bar on top
    series: [{ type: 'bar', encode: { y: 'Region', x: 'Revenue' } }],
    animation: !matchMedia('(prefers-reduced-motion: reduce)').matches,
  };
}

export default async function () {
  const el = document.createElement('div');
  el.style.cssText = 'width:360px;height:240px';
  document.body.append(el);
  const chart = echarts.init(el, null, { renderer: 'svg' });
  chart.setOption(breakdownOption('Revenue by region', [['Region', 'Revenue'], ['North', 1200], ['South', 850], ['Central', 640]]));
  await new Promise(r => setTimeout(r, 50));
  const label = el.getAttribute('aria-label') || '';
  const decals = el.querySelectorAll('pattern').length;
  chart.dispose();                                   // always dispose on unmount (memory on phones)
  const pass = label === 'Revenue by region. North: 1,200; South: 850; Central: 640.' && decals > 0;
  return { pass, ariaLabel: label, decalPatterns: decals, echartsVersion: echarts.version };
}
