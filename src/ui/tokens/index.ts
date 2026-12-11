/** TS mirror of tokens.css: token names for inline styles and ECharts themes. Values live in the CSS; keep in sync. */
export const cssVar = (name: TokenName): string => `var(--${name})`;

export const tokenNames = [
  'bg', 'surface', 'surface-2', 'text', 'text-secondary', 'border', 'separator', 'accent', 'accent-hover', 'on-accent',
  'success', 'warning', 'danger', 'focus', 'scrim',
  'band-green-fg', 'band-green-bg', 'band-amber-fg', 'band-amber-bg', 'band-red-fg', 'band-red-bg',
  'glass-fill', 'glass-fill-strong', 'glass-border', 'glass-edge', 'glass-blur', 'glass-solid',
  'font-sans', 'font-mono', 'text-caption', 'text-footnote', 'text-subhead', 'text-body', 'text-title3', 'text-title2',
  'text-title1', 'text-large-title', 'leading-tight', 'leading-normal', 'leading-loose',
  'space-1', 'space-2', 'space-3', 'space-4', 'space-5', 'space-6', 'space-8', 'space-10', 'space-12', 'target',
  'radius-sm', 'radius-md', 'radius-lg', 'radius-xl', 'radius-pill', 'shadow-1', 'shadow-2', 'shadow-3',
  'ease-spring', 'ease-standard', 'duration-fast', 'duration-base', 'duration-slow',
  'z-base', 'z-sticky', 'z-bar', 'z-sheet', 'z-toast', 'z-modal',
] as const;
export type TokenName = (typeof tokenNames)[number];

export type Appearance = 'light' | 'dark';
export type HealthBand = 'green' | 'amber' | 'red';

/** Health band from score: green >= 90, amber 70-89, red < 70. (Cut-offs are configured by Linh; this is display only.) */
export const bandClass = (b: HealthBand): string => `badge-${b}`;

export interface ChartTheme {
  appearance: Appearance;
  backgroundColor: string;
  textColor: string;
  mutedTextColor: string;
  axisLineColor: string;
  splitLineColor: string;
  fontFamily: string;
  /** Categorical, <= 8 series; distinguishable for common colour-vision deficiencies; pair with decal/labels. */
  categorical: string[];
  /** Low to high, single hue (accent). */
  sequential: string[];
  /** Negative, neutral, positive. */
  diverging: string[];
}

const font = '-apple-system, BlinkMacSystemFont, system-ui, "Segoe UI", Roboto, "Noto Sans", "Helvetica Neue", Arial, sans-serif';

export const chartThemes: Record<Appearance, ChartTheme> = {
  light: {
    appearance: 'light', backgroundColor: '#ffffff', textColor: '#14201c', mutedTextColor: '#46524d',
    axisLineColor: '#6f7b76', splitLineColor: '#dbe2df', fontFamily: font,
    categorical: ['#1f6f5c', '#2f5fb3', '#b35a00', '#8a3fa8', '#a8325a', '#5a6b00', '#007a8a', '#6b5b4b'],
    sequential: ['#e3f1ec', '#b4dccf', '#7fc0ac', '#4a9d86', '#1f6f5c', '#134a3d'],
    diverging: ['#b3261e', '#e8a39d', '#f1f3f2', '#8cc5b4', '#1f6f5c'],
  },
  dark: {
    appearance: 'dark', backgroundColor: '#141c19', textColor: '#eef3f1', mutedTextColor: '#a9b5b0',
    axisLineColor: '#7d8a84', splitLineColor: '#2a3631', fontFamily: font,
    categorical: ['#5fc4a6', '#7db4ff', '#f0a050', '#c58ae0', '#ff8aaa', '#c4d45a', '#4cc9d9', '#c2b09c'],
    sequential: ['#17302a', '#1f4d41', '#2f7360', '#4a9d86', '#7bd3b9', '#b9ecdc'],
    diverging: ['#ff6b61', '#a8504a', '#2a3631', '#3f8a75', '#5fc4a6'],
  },
};

/** Build an ECharts `theme` object (pass to echarts.registerTheme). Includes aria + decal so colour is never the only signal. */
export function echartsTheme(appearance: Appearance): Record<string, unknown> {
  const t = chartThemes[appearance];
  const axis = {
    axisLine: { lineStyle: { color: t.axisLineColor } }, axisTick: { lineStyle: { color: t.axisLineColor } },
    axisLabel: { color: t.mutedTextColor }, splitLine: { lineStyle: { color: t.splitLineColor } },
  };
  return {
    color: t.categorical, backgroundColor: t.backgroundColor,
    textStyle: { color: t.textColor, fontFamily: t.fontFamily },
    title: { textStyle: { color: t.textColor }, subtextStyle: { color: t.mutedTextColor } },
    legend: { textStyle: { color: t.mutedTextColor } },
    tooltip: { backgroundColor: t.backgroundColor, borderColor: t.axisLineColor, textStyle: { color: t.textColor } },
    categoryAxis: axis, valueAxis: axis, timeAxis: axis, logAxis: axis,
    visualMap: { color: [...t.sequential].reverse() },
    aria: { enabled: true, decal: { show: true } },
  };
}
