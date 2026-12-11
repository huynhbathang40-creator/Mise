// One panel: plain-words title, the chart, a written summary, "View as table" (the accessible alternative) and "Show your
// work" (the SQL that produced the numbers). Loading and error are per panel, so one failure never hides the others.
import { useMemo, useState } from 'react';
import { buildOption, chartHeight } from '../../../charts/options.ts';
import { bucketRange } from '../../../charts/format.ts';
import { categoryCell, displayData, toTable } from '../../../charts/table.ts';
import type { ChartContext, PanelData } from '../../../charts/types.ts';
import type { Panel } from '../../../contracts/dashboard.ts';
import type { CategoryPick } from './filters.ts';
import type { Locale } from '../../../locales/index.ts';
import { useReducedMotion } from './appearance.ts';
import { ChartCanvas } from './ChartCanvas.tsx';
import type { Pick } from './ChartCanvas.tsx';
import { DataTable } from './DataTable.tsx';
import type { DashT } from './strings.ts';
import { chartLabels, panelTitle, summarize } from './titles.ts';
import type { Slot } from './useAggregates.ts';

export interface PanelActions {
  filterCategory(column: string, pick: CategoryPick): void;
  filterDate(from: string, to: string): void;
}

export function ChartPanel({
  panel,
  slot,
  actions,
  onRetry,
  locale,
  t,
}: {
  panel: Panel;
  slot: Slot<PanelData> | undefined;
  actions: PanelActions;
  onRetry: () => void;
  locale: Locale;
  t: DashT;
}) {
  const [asTable, setAsTable] = useState(false);
  const [copied, setCopied] = useState(false);
  const reducedMotion = useReducedMotion();
  const title = panelTitle(panel, t);
  const data = slot?.status === 'ok' ? slot.data : null;
  const labels = useMemo(() => chartLabels(t), [t]);

  const view = useMemo(() => {
    if (!data) return null;
    const ctx: ChartContext = { locale, labels, reducedMotion, summary: '' };
    const summary = summarize(panel, data, title, locale, t, ctx);
    const full = { ...ctx, summary };
    return {
      ctx: full,
      summary,
      option: data.rows.length ? buildOption(panel, data, full) : null,
      table: toTable(panel, data, full),
      height: chartHeight(panel, data),
    };
  }, [data, panel, title, locale, labels, reducedMotion, t]);

  const filterable =
    panel.kind === 'breakdown' || panel.kind === 'top_n' || panel.kind === 'category_time';
  /** The pick behind a row, from its kind (never from its text): "Other" carries the shown values it excludes. */
  const pickAt = (row: number): CategoryPick | null => {
    const at = categoryCell(panel);
    if (!data || at === null) return null;
    const kind = data.kinds?.[row] ?? 'value';
    if (kind === 'blank') return { kind: 'blank' };
    if (kind === 'other') {
      const shown = data.rows
        .filter((_, i) => (data.kinds?.[i] ?? 'value') === 'value')
        .map((r) => String(r[at]));
      return { kind: 'other', values: shown, blank: data.kinds?.includes('blank') ?? false };
    }
    const v = data.rows[row]?.[at];
    return typeof v === 'string' ? { kind: 'value', value: v } : null;
  };
  const pick = (p: Pick) => {
    if (!data) return;
    if (panel.kind === 'breakdown' || panel.kind === 'top_n') {
      const k = pickAt(p.dataIndex);
      if (k) actions.filterCategory(panel.category, k);
    } else if (panel.kind === 'category_time') {
      // The series is named with the display label: find the row (and so the kind) behind it.
      const shown = view ? displayData(panel, data, view.ctx).rows : [];
      const row = shown.findIndex((r) => String(r[1]) === p.seriesName);
      const k = row >= 0 ? pickAt(row) : null;
      if (k) actions.filterCategory(panel.category, k);
    } else if (panel.kind === 'trend') {
      const v = data.rows[p.dataIndex]?.[0];
      const range = typeof v === 'string' ? bucketRange(v, panel.grain) : null;
      if (range) actions.filterDate(range.from, range.to);
    }
  };
  const id = `panel-${panel.id}`;

  const copy = async () => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(data.sql);
      setCopied(true);
    } catch {
      setCopied(false); // clipboard blocked: the SQL stays selectable on screen
    }
  };

  return (
    <section
      className="dash-panel card"
      aria-labelledby={`${id}-h`}
      aria-busy={slot?.status === 'loading'}
    >
      <div className="dash-panel-head">
        <h2 id={`${id}-h`} className="dash-h2">
          {title}
        </h2>
        {data && view?.option && (
          <button
            type="button"
            className="btn btn-secondary"
            aria-pressed={asTable}
            onClick={() => setAsTable((v) => !v)}
          >
            {t('dash.chart.viewTable')}
          </button>
        )}
      </div>

      {(!slot || slot.status === 'loading') && (
        <div
          className="dash-skeleton"
          role="status"
          aria-label={t('dash.panel.loading', { title })}
        />
      )}

      {slot?.status === 'error' && (
        <div role="alert" className="dash-error">
          <p>{t('dash.panel.error')}</p>
          <button type="button" className="btn btn-secondary" onClick={onRetry}>
            {t('dash.panel.retry')}
          </button>
        </div>
      )}

      {data && view && (
        <>
          {view.option ? (
            asTable ? (
              <DataTable
                id={id}
                caption={t('dash.chart.tableOf', { title })}
                model={view.table}
                onFilter={
                  filterable
                    ? (row) => {
                        const k = pickAt(row);
                        if (k) actions.filterCategory(panel.category, k);
                      }
                    : undefined
                }
                t={t}
              />
            ) : (
              <ChartCanvas option={view.option} height={view.height} onPick={pick} />
            )
          ) : (
            <p className="dash-hint">{t('dash.panel.empty')}</p>
          )}
          <p className="dash-summary">{view.summary}</p>
          {panel.kind === 'relationship' && (
            <p className="dash-hint">{t('dash.chart.sampled', { n: panel.sample })}</p>
          )}
          <details className="dash-sql">
            <summary>{t('dash.chart.showSql')}</summary>
            {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable SQL must be keyboard-reachable */}
            <pre tabIndex={0}>
              <code>{data.sql}</code>
            </pre>
            <button type="button" className="btn btn-secondary" onClick={() => void copy()}>
              {copied ? t('dash.chart.copied') : t('dash.chart.copySql')}
            </button>
            <span role="status" className="sr-only">
              {copied ? t('dash.chart.copied') : ''}
            </span>
          </details>
        </>
      )}
    </section>
  );
}
