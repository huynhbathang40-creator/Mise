// Owns one ECharts instance: init on mount, resize with a ResizeObserver, dispose on unmount (memory on phones). The feature
// code stays declarative: it passes an option and gets clicks back. The theme comes from Sable's tokens (light or dark).
import { useEffect, useRef } from 'react';
import type { EChartsCoreOption } from 'echarts/core';
import { createChart } from '../../../charts/mount.ts';
import type { ChartHandle } from '../../../charts/mount.ts';
import { echartsTheme } from '../../../ui/tokens/index.ts';
import { useAppearance } from './appearance.ts';

export interface Pick {
  dataIndex: number;
  seriesName: string;
  name: string;
}

export function ChartCanvas({
  option,
  height,
  onPick,
}: {
  option: EChartsCoreOption;
  height: number;
  onPick?: (p: Pick) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const handle = useRef<ChartHandle | null>(null);
  const latest = useRef({ option, onPick });
  const appearance = useAppearance();

  useEffect(() => {
    latest.current = { option, onPick };
    handle.current?.setOption(option);
  });

  useEffect(() => {
    const node = el.current;
    if (!node) return;
    const chart = createChart(node, echartsTheme(appearance));
    handle.current = chart;
    chart.onPick((p) => latest.current.onPick?.(p));
    chart.setOption(latest.current.option);
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(node);
    return () => {
      ro.disconnect();
      chart.dispose();
      handle.current = null;
    };
  }, [appearance]);

  // The chart container is the image for screen readers: ECharts writes role="img" and the aria-label (our summary) on it.
  return <div ref={el} className="dash-chart" style={{ height }} />;
}
