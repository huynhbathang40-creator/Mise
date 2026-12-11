// ECharts option builders: one pure function per panel kind, no DOM. Data comes only from the engine's aggregate rows
// (`dataset.source`). Every option carries `aria` + decals (patterns, never colour alone) and a written summary, and turns
// animation off for `prefers-reduced-motion`. Colours and fonts come from the theme passed to `createChart`, not from here.
import type { EChartsCoreOption } from 'echarts/core';
import type { Panel } from '../contracts/dashboard.ts';
import { formatBucket, formatCompact, formatNumber, formatPercent } from './format.ts';
import { displayData } from './table.ts';
import type { ChartContext, PanelData } from './types.ts';

type Grain = Extract<Panel, { kind: 'trend' }>['grain'];
const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);

/** Chart height in px: bars grow with their rows so every label stays readable on a phone. */
export function chartHeight(panel: Panel, data: PanelData): number {
  switch (panel.kind) {
    case 'breakdown':
      return panel.chart === 'donut' ? 280 : Math.max(200, data.rows.length * 34 + 48);
    case 'top_n':
      return Math.max(240, data.rows.length * 34 + 48);
    case 'trend':
      return data.rows.length > 12 ? 300 : 260;
    case 'category_time':
      return 320;
    default:
      return 260;
  }
}

function base(ctx: ChartContext): EChartsCoreOption {
  return {
    animation: !ctx.reducedMotion,
    aria: { enabled: true, label: { description: ctx.summary }, decal: { show: true } },
    grid: { left: 8, right: 16, top: 16, bottom: 8 },
    tooltip: { confine: true },
  };
}

function bars(
  panel: Extract<Panel, { kind: 'breakdown' | 'top_n' }>,
  data: PanelData,
  ctx: ChartContext,
): EChartsCoreOption {
  const name = ctx.labels.measure(panel.measure);
  return {
    ...base(ctx),
    dataset: { source: data.rows },
    tooltip: {
      confine: true,
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      valueFormatter: (v: unknown) =>
        num(v) === null ? '' : formatNumber(v as number, ctx.locale),
    },
    xAxis: { type: 'value', axisLabel: { formatter: (v: number) => formatCompact(v, ctx.locale) } },
    yAxis: {
      type: 'category',
      inverse: true,
      axisLabel: { width: 96, overflow: 'truncate' },
    },
    series: [
      {
        type: 'bar',
        name,
        encode: { y: 0, x: 1 },
        label: {
          show: true,
          position: 'right',
          formatter: (p: { value: unknown[] }) => formatCompact(Number(p.value[1]), ctx.locale),
        },
        itemStyle: { borderRadius: [0, 4, 4, 0] },
        emphasis: { focus: 'self' },
      },
    ],
  };
}

function donut(
  panel: Extract<Panel, { kind: 'breakdown' }>,
  data: PanelData,
  ctx: ChartContext,
): EChartsCoreOption {
  return {
    ...base(ctx),
    dataset: { source: data.rows },
    tooltip: {
      confine: true,
      trigger: 'item',
      formatter: (p: { name: string; value: unknown[]; percent: number }) =>
        `${p.name}: ${formatNumber(Number(p.value[1]), ctx.locale)} (${formatPercent(p.percent / 100, ctx.locale)})`,
    },
    legend: { bottom: 0, type: 'scroll' },
    series: [
      {
        type: 'pie',
        name: ctx.labels.measure(panel.measure),
        radius: ['45%', '70%'],
        center: ['50%', '45%'],
        encode: { itemName: 0, value: 1 },
        label: {
          formatter: (p: { name: string; percent: number }) =>
            `${p.name}\n${formatPercent(p.percent / 100, ctx.locale)}`,
        },
        itemStyle: { borderWidth: 2, borderColor: 'transparent' },
      },
    ],
  };
}

function trend(
  panel: Extract<Panel, { kind: 'trend' }>,
  data: PanelData,
  ctx: ChartContext,
): EChartsCoreOption {
  const long = data.rows.length > 12;
  const label = (v: string) => formatBucket(v, panel.grain, ctx.locale);
  return {
    ...base(ctx),
    grid: { left: 8, right: 16, top: 16, bottom: long ? 48 : 8 },
    dataset: { source: data.rows },
    tooltip: {
      confine: true,
      trigger: 'axis',
      formatter: (items: { axisValue: string; value: unknown[]; seriesName: string }[]) => {
        const it = items[0];
        return it
          ? `${label(it.axisValue)}<br/>${it.seriesName}: ${formatNumber(Number(it.value[1]), ctx.locale)}`
          : '';
      },
    },
    xAxis: {
      type: 'category',
      boundaryGap: panel.chart === 'area' ? false : true,
      axisLabel: { formatter: label, hideOverlap: true },
    },
    yAxis: { type: 'value', axisLabel: { formatter: (v: number) => formatCompact(v, ctx.locale) } },
    // Touch: pinch/drag inside plus a slider once there are enough points to need it.
    dataZoom: long ? [{ type: 'inside' }, { type: 'slider', height: 20, bottom: 4 }] : [],
    series: [
      {
        type: 'line',
        name: ctx.labels.measure(panel.measure),
        encode: { x: 0, y: 1 },
        showSymbol: data.rows.length <= 31,
        symbolSize: 8,
        areaStyle: panel.chart === 'area' ? {} : undefined,
        emphasis: { focus: 'series' },
      },
    ],
  };
}

/** Pivot (bucket, category, value) rows into one row per bucket and one column per category. */
export function pivot(data: PanelData): {
  buckets: string[];
  categories: string[];
  matrix: (number | null)[][];
} {
  const buckets: string[] = [];
  const categories: string[] = [];
  for (const r of data.rows) {
    const b = String(r[0]);
    const c = String(r[1]);
    if (!buckets.includes(b)) buckets.push(b);
    if (!categories.includes(c)) categories.push(c);
  }
  const matrix = buckets.map(() => categories.map((): number | null => null));
  for (const r of data.rows) {
    const row = matrix[buckets.indexOf(String(r[0]))];
    if (row) row[categories.indexOf(String(r[1]))] = num(r[2]);
  }
  return { buckets, categories, matrix };
}

function categoryTime(
  panel: Extract<Panel, { kind: 'category_time' }>,
  data: PanelData,
  ctx: ChartContext,
): EChartsCoreOption {
  const { buckets, categories, matrix } = pivot(data);
  const stacked = panel.chart === 'stacked_bar';
  const label = (v: string) => formatBucket(v, panel.grain, ctx.locale);
  return {
    ...base(ctx),
    grid: { left: 8, right: 16, top: 40, bottom: buckets.length > 12 ? 48 : 8 },
    dataset: {
      source: [['bucket', ...categories], ...buckets.map((b, i) => [b, ...(matrix[i] ?? [])])],
    },
    legend: { top: 0, type: 'scroll' },
    tooltip: {
      confine: true,
      trigger: 'axis',
      valueFormatter: (v: unknown) =>
        num(v) === null ? '' : formatNumber(v as number, ctx.locale),
    },
    xAxis: { type: 'category', axisLabel: { formatter: label, hideOverlap: true } },
    yAxis: { type: 'value', axisLabel: { formatter: (v: number) => formatCompact(v, ctx.locale) } },
    dataZoom:
      buckets.length > 12 ? [{ type: 'inside' }, { type: 'slider', height: 20, bottom: 4 }] : [],
    series: categories.map((c, i) => ({
      type: stacked ? 'bar' : 'line',
      name: c,
      stack: stacked ? 'total' : undefined,
      encode: { x: 0, y: i + 1 },
      emphasis: { focus: 'series' },
    })),
  };
}

function histogram(data: PanelData, ctx: ChartContext): EChartsCoreOption {
  const source = data.rows.map((r) => [
    `${formatCompact(Number(r[0]), ctx.locale)} - ${formatCompact(Number(r[1]), ctx.locale)}`,
    r[2],
  ]);
  return {
    ...base(ctx),
    grid: { left: 8, right: 16, top: 16, bottom: 24 },
    dataset: { source },
    tooltip: {
      confine: true,
      trigger: 'axis',
      valueFormatter: (v: unknown) => formatNumber(Number(v), ctx.locale),
    },
    xAxis: { type: 'category', axisLabel: { hideOverlap: true } },
    yAxis: { type: 'value', axisLabel: { formatter: (v: number) => formatCompact(v, ctx.locale) } },
    series: [
      {
        type: 'bar',
        name: ctx.labels.histogram.count,
        encode: { x: 0, y: 1 },
        barCategoryGap: '8%',
      },
    ],
  };
}

function boxplot(
  panel: Extract<Panel, { kind: 'distribution' }>,
  data: PanelData,
  ctx: ChartContext,
): EChartsCoreOption {
  const r = data.rows[0] ?? [];
  const five = [0, 1, 2, 3, 4].map((i) => num(r[i]));
  return {
    ...base(ctx),
    tooltip: { confine: true, trigger: 'item' },
    xAxis: { type: 'category', data: [panel.measure.column ?? ''] },
    yAxis: { type: 'value', axisLabel: { formatter: (v: number) => formatCompact(v, ctx.locale) } },
    series: [
      {
        type: 'boxplot',
        name: panel.measure.column ?? '',
        data: five.every((v) => v !== null) ? [five] : [],
      },
    ],
  };
}

function scatter(
  panel: Extract<Panel, { kind: 'relationship' }>,
  data: PanelData,
  ctx: ChartContext,
): EChartsCoreOption {
  return {
    ...base(ctx),
    grid: { left: 8, right: 16, top: 16, bottom: 32 },
    dataset: { source: data.rows },
    tooltip: {
      confine: true,
      trigger: 'item',
      formatter: (p: { value: unknown[] }) =>
        `${panel.x}: ${formatNumber(Number(p.value[0]), ctx.locale)}<br/>${panel.y}: ${formatNumber(Number(p.value[1]), ctx.locale)}`,
    },
    xAxis: {
      type: 'value',
      scale: true,
      name: panel.x,
      nameLocation: 'middle',
      nameGap: 24,
      axisLabel: { formatter: (v: number) => formatCompact(v, ctx.locale) },
    },
    yAxis: {
      type: 'value',
      scale: true,
      axisLabel: { formatter: (v: number) => formatCompact(v, ctx.locale) },
    },
    series: [
      {
        type: 'scatter',
        name: panel.y,
        encode: { x: 0, y: 1 },
        symbolSize: 7,
        itemStyle: { opacity: 0.7 },
      },
    ],
  };
}

export function buildOption(panel: Panel, raw: PanelData, ctx: ChartContext): EChartsCoreOption {
  const data = displayData(panel, raw, ctx); // blank/other rows get their words from their kind, not from their text
  switch (panel.kind) {
    case 'trend':
      return trend(panel, data, ctx);
    case 'breakdown':
      return panel.chart === 'donut' ? donut(panel, data, ctx) : bars(panel, data, ctx);
    case 'top_n':
      return bars(panel, data, ctx);
    case 'category_time':
      return categoryTime(panel, data, ctx);
    case 'distribution':
      return panel.chart === 'histogram' ? histogram(data, ctx) : boxplot(panel, data, ctx);
    case 'relationship':
      return scatter(panel, data, ctx);
  }
}

export type { Grain };
