// The Insights list under the dashboard (docs/ux/03 section 4) with the What-we-send panel and the AI switch.
// Mount: `<InsightsPanel engine={engine} spec={spec} columns={columns} dataKey={dataKey} />` below the chart grid.
// The engine client must offer `insightFacts` (ADR 0002).
import { useState } from 'react';
import type { DashboardSpec } from '../../../contracts/dashboard.ts';
import type { SchemaColumn } from '../../../insights/payload/index.ts';
import { useAiOn, useAlias } from './aiSetting.ts';
import { InsightCard } from './InsightCard.tsx';
import './insights.css';
import { useInsightT } from './strings.ts';
import { useInsights } from './useInsights.ts';
import type { InsightsEngine, Notice } from './useInsights.ts';
import { WhatWeSend } from './WhatWeSend.tsx';

export interface InsightsPanelProps {
  engine: InsightsEngine;
  spec: DashboardSpec;
  /** The columns of the current step: name and semantic type (`Profile['columns']` fits). */
  columns: readonly SchemaColumn[];
  dataKey: string;
}

const NOTICE_KEY = {
  off: 'insight.off',
  paused: 'insight.paused',
  offline: 'insight.offline',
  rate_limited: 'insight.rateLimited',
} as const satisfies Record<Exclude<Notice, 'none'>, string>;

export function InsightsPanel({ engine, spec, columns, dataKey }: InsightsPanelProps) {
  const { t } = useInsightT();
  const ai = useAiOn();
  const alias = useAlias();
  const [announce, setAnnounce] = useState('');
  const state = useInsights({ engine, spec, columns, dataKey, ai, alias });

  const status =
    announce ||
    (state.phase === 'loading'
      ? t('insight.loading')
      : state.phase === 'ready' && state.insights.length > 0
        ? t('insight.ready', { n: state.insights.length })
        : '');

  return (
    <section
      className="insights"
      aria-labelledby="insights-h"
      aria-busy={state.phase === 'loading'}
    >
      <h2 id="insights-h" className="dash-h2">
        {t('insight.title')}
      </h2>
      <p role="status" className="sr-only">
        {status}
      </p>

      {state.notice !== 'none' && (
        <p className="dash-hint insight-banner">
          {t(NOTICE_KEY[state.notice])}
          {state.notice !== 'off' && (
            <>
              {' '}
              <button type="button" className="btn btn-secondary" onClick={state.retry}>
                {t('insight.retry')}
              </button>
            </>
          )}
        </p>
      )}

      {state.phase === 'loading' && <div className="dash-skeleton" aria-hidden="true" />}
      {state.phase !== 'loading' && state.insights.length === 0 && (
        <p className="dash-hint">{t('insight.empty')}</p>
      )}
      {state.insights.length > 0 && (
        <ul className="insight-list" aria-label={t('insight.aria.list')}>
          {state.insights.map((i) => (
            <InsightCard key={i.id} insight={i} />
          ))}
        </ul>
      )}

      <details className="dash-sql insight-learn">
        <summary>{t('insight.learn.link')}</summary>
        <p>{t('insight.learn.body')}</p>
      </details>

      <details className="dash-sql insight-send">
        <summary>{t('whatWeSend.title')}</summary>
        <WhatWeSend ai={ai} alias={alias} send={state.send} onAnnounce={setAnnounce} />
      </details>
    </section>
  );
}
