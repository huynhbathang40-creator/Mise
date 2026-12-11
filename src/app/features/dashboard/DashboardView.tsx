// The dashboard: key numbers, filters, then one panel per spec entry. The spec comes from the recipe (replay) or from the
// auto-pick rules; filters are one shared state that every aggregate call receives, so a tap on a bar updates all charts.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { buildDashboardSpec } from '../../../charts/autopick.ts';
import type { PickColumn } from '../../../charts/autopick.ts';
import type { DashboardSpec } from '../../../contracts/dashboard.ts';
import { ChartPanel } from './ChartPanel.tsx';
import type { PanelActions } from './ChartPanel.tsx';
import './dashboard.css';
import { FilterBar, chipLabel } from './FilterBar.tsx';
import { EMPTY_FILTERS, setDateRange, toggleCategory } from './filters.ts';
import { KpiCard } from './KpiCard.tsx';
import { useDashT } from './strings.ts';
import { measureLabel } from './titles.ts';
import { useAggregates } from './useAggregates.ts';
import type { DashboardEngine } from './useAggregates.ts';

export interface DashboardViewProps {
  engine: DashboardEngine;
  /** Profile columns of the current step; the spec is built from them when `spec` is null. */
  columns: readonly PickColumn[];
  /** The spec stored in the recipe, if there is one. */
  spec?: DashboardSpec | null;
  /** Changes when the data changes, so the charts re-query. */
  dataKey: string;
  /** Receives the spec on screen (so the store can save it in the recipe `dashboard` key). */
  onSpec?(spec: DashboardSpec): void;
}

/** A different file or step (new `dataKey`) remounts the dashboard, so it starts from clean filters. */
export function DashboardView(props: DashboardViewProps) {
  return <Dashboard key={props.dataKey} {...props} />;
}

function Dashboard({ engine, columns, spec: stored = null, dataKey, onSpec }: DashboardViewProps) {
  const { t, locale } = useDashT();
  const spec = useMemo(() => stored ?? buildDashboardSpec(columns), [stored, columns]);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [notice, setNotice] = useState('');
  const agg = useAggregates(engine, spec, filters, dataKey);

  useEffect(() => {
    if (!stored) onSpec?.(spec);
  }, [stored, spec, onSpec]);

  const actions: PanelActions = useMemo(
    () => ({
      filterCategory: (column, value) => {
        setFilters((f) => toggleCategory(f, column, value));
        setNotice(
          t('dash.filter.applied', {
            label: chipLabel({ kind: 'category', column, value }, t),
            n: spec.panels.length,
          }),
        );
      },
      filterDate: (from, to) => {
        setFilters((f) => setDateRange(f, from, to));
        setNotice(
          t('dash.filter.applied', {
            label: chipLabel({ kind: 'date', from, to }, t),
            n: spec.panels.length,
          }),
        );
      },
    }),
    [spec.panels.length, t],
  );
  const change = useCallback(
    (f: typeof filters) => {
      setFilters(f);
      setNotice(t('dash.filter.removed'));
    },
    [t],
  );

  const slots = [agg.kpis, ...spec.panels.map((p) => agg.panels[p.id])];
  const ready = slots.every((s) => s && s.status !== 'loading');
  const okCharts = spec.panels.filter((p) => agg.panels[p.id]?.status === 'ok').length;
  const countsOnly =
    spec.panels.length > 0 &&
    spec.panels.every((p) => ('measure' in p ? p.measure.agg === 'count' : false));
  const hasDate = spec.filters.date !== null;

  return (
    <div className="dash">
      <h1 id="page-title" tabIndex={-1} data-route-heading>
        {t('dash.title')}
      </h1>
      <p role="status" className="sr-only">
        {notice || (ready ? t('dash.ready', { n: okCharts }) : '')}
      </p>

      {countsOnly && <p className="dash-hint">{t('dash.noMeasure')}</p>}

      <section aria-labelledby="dash-kpi-h" aria-busy={agg.kpis.status === 'loading'}>
        <h2 id="dash-kpi-h" className="sr-only">
          {t('dash.kpi.region')}
        </h2>
        {agg.kpis.status === 'error' ? (
          <div role="alert" className="dash-error">
            <p>{t('dash.panel.error')}</p>
            <button type="button" className="btn btn-secondary" onClick={() => agg.retry('kpis')}>
              {t('dash.panel.retry')}
            </button>
          </div>
        ) : (
          <ul className="dash-kpis">
            {spec.kpis.map((k) => {
              const r =
                agg.kpis.status === 'ok' ? agg.kpis.data.find((x) => x.id === k.id) : undefined;
              return r ? (
                <KpiCard
                  key={k.id}
                  label={measureLabel(k.measure, t)}
                  value={r.value}
                  previous={r.previous}
                  hasDate={hasDate}
                  locale={locale}
                  t={t}
                />
              ) : (
                <li key={k.id} className="dash-kpi card dash-skeleton" aria-hidden="true" />
              );
            })}
          </ul>
        )}
      </section>

      <FilterBar filters={filters} hasDate={hasDate} onChange={change} t={t} />

      {spec.panels.length === 0 ? (
        <p className="dash-hint">{t('dash.noPanels')}</p>
      ) : (
        <div className="dash-grid">
          {spec.panels.map((p) => (
            <ChartPanel
              key={p.id}
              panel={p}
              slot={agg.panels[p.id]}
              actions={actions}
              onRetry={() => agg.retry(p.id)}
              locale={locale}
              t={t}
            />
          ))}
        </div>
      )}
    </div>
  );
}
