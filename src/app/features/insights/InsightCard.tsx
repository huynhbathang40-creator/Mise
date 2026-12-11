// One insight: the sentence (numbers from code), where it came from (AI or template), and "Show your work" (the SQL).
import { useState } from 'react';
import type { RenderedInsight } from '../../../insights/validator/index.ts';
import { useInsightT } from './strings.ts';

export function InsightCard({ insight }: { insight: RenderedInsight }) {
  const { t, lang } = useInsightT();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(insight.sql);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <li className="card insight-card" data-source={insight.source} data-kind={insight.kind}>
      <p className="insight-text" lang={lang}>
        {insight.text[lang]}
      </p>
      <p className="insight-meta">
        <span className="insight-tag">
          {insight.source === 'ai' ? t('insight.tag.ai') : t('insight.tag.template')}
        </span>
      </p>
      <details className="dash-sql insight-work">
        <summary>{t('insight.showWork')}</summary>
        <p className="dash-hint">{t('insight.sql.note')}</p>
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable SQL must be keyboard-reachable */}
        <pre tabIndex={0} aria-label={t('insight.sql.label')}>
          <code>{insight.sql}</code>
        </pre>
        <button type="button" className="btn btn-secondary" onClick={() => void copy()}>
          {copied ? t('insight.copied') : t('insight.copySql')}
        </button>
        <span role="status" className="sr-only">
          {copied ? t('insight.copied') : ''}
        </span>
      </details>
    </li>
  );
}
