// The only file that imports ECharts (build contract §2). Modular imports: charts and components are registered once,
// SVG renderer only (less memory on phones; v1 never draws more than 5,000 points, the line where canvas would pay off).
import { BarChart, BoxplotChart, LineChart, PieChart, ScatterChart } from 'echarts/charts';
import {
  AriaComponent,
  DataZoomComponent,
  DatasetComponent,
  GridComponent,
  LegendComponent,
  TooltipComponent,
} from 'echarts/components';
import { init, use } from 'echarts/core';
import type { EChartsCoreOption } from 'echarts/core';
import { SVGRenderer } from 'echarts/renderers';

use([
  BarChart,
  LineChart,
  PieChart,
  ScatterChart,
  BoxplotChart,
  GridComponent,
  TooltipComponent,
  DataZoomComponent,
  AriaComponent,
  DatasetComponent,
  LegendComponent,
  SVGRenderer,
]);

export interface ChartHandle {
  setOption(option: EChartsCoreOption): void;
  resize(): void;
  /** Called with the clicked data row index (and series name) so the app can add a filter chip. */
  onPick(cb: (pick: { dataIndex: number; seriesName: string; name: string }) => void): void;
  dispose(): void;
}

/** Create a chart on `el`. `theme` is Sable's `echartsTheme(appearance)` object. The caller disposes it on unmount. */
export function createChart(el: HTMLElement, theme: Record<string, unknown>): ChartHandle {
  const chart = init(el, theme, { renderer: 'svg' });
  return {
    setOption: (option) => chart.setOption(option, { notMerge: true }),
    resize: () => chart.resize(),
    onPick: (cb) => {
      chart.on('click', (p) =>
        cb({ dataIndex: p.dataIndex ?? -1, seriesName: p.seriesName ?? '', name: p.name ?? '' }),
      );
    },
    dispose: () => chart.dispose(),
  };
}
