import { formatNumber, formatPercent } from '../../../charts/format.ts';
import type { Locale } from '../../../locales/index.ts';
import type { DashT } from './strings.ts';

/** Direction of change with a ±0.5 % dead band; no delta when the previous period is missing or zero (descriptive-statistics). */
export function delta(
  value: number | null,
  previous: number | null,
): { dir: 'up' | 'down' | 'flat'; fraction: number } | null {
  if (value === null || previous === null || previous === 0) return null;
  const fraction = (value - previous) / Math.abs(previous);
  return {
    dir: Math.abs(fraction) < 0.005 ? 'flat' : fraction > 0 ? 'up' : 'down',
    fraction: Math.abs(fraction),
  };
}

export function KpiCard({
  label,
  value,
  previous,
  hasDate,
  locale,
  t,
}: {
  label: string;
  value: number | null;
  previous: number | null;
  hasDate: boolean;
  locale: Locale;
  t: DashT;
}) {
  const d = delta(value, previous);
  const arrow = d?.dir === 'up' ? '▲' : d?.dir === 'down' ? '▼' : '▬';
  return (
    <li className="dash-kpi card">
      <p className="dash-kpi-label">{label}</p>
      <p className="dash-kpi-value">
        {value === null ? t('dash.kpi.na') : formatNumber(value, locale)}
      </p>
      {d ? (
        <p className="dash-kpi-delta">
          <span aria-hidden="true">{arrow} </span>
          {t(
            d.dir === 'up' ? 'dash.kpi.up' : d.dir === 'down' ? 'dash.kpi.down' : 'dash.kpi.flat',
            { pct: formatPercent(d.fraction, locale) },
          )}
        </p>
      ) : hasDate ? (
        <p className="dash-kpi-delta">{t('dash.kpi.noDelta')}</p>
      ) : null}
    </li>
  );
}
