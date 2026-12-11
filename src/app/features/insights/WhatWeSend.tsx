// The "What we send" panel (docs/ux/03 global patterns, copy sheet section 3, canary test C3): three blocks, the exact JSON that
// would be posted (read-only, copyable), its size and SHA-256, the AI switch and the "hide column names" switch. With AI off
// it says nothing is sent. Mount it inside the sheet opened by the privacy badge, or use it in place under the insights.
import { useId, useState } from 'react';
import { INSIGHT_PAYLOAD_MAX_BYTES, MIN_GROUP_ROWS } from '../../../contracts/insight.ts';
import { setAiOn, setAlias } from './aiSetting.ts';
import { useInsightT } from './strings.ts';
import type { SendView } from './useInsights.ts';

const kb = (bytes: number, lang: 'en' | 'vi') =>
  `${new Intl.NumberFormat(lang === 'vi' ? 'vi-VN' : 'en-US', { maximumFractionDigits: 1 }).format(bytes / 1024)} KB`;

export interface WhatWeSendProps {
  ai: boolean;
  alias: boolean;
  send: SendView | null;
  /** Called after the AI switch changes, so the screen can announce it. */
  onAnnounce?(text: string): void;
}

export function WhatWeSend({ ai, alias, send, onAnnounce }: WhatWeSendProps) {
  const { t, lang } = useInsightT();
  const id = useId();
  const [copied, setCopied] = useState<'body' | 'hash' | null>(null);
  const copy = async (what: 'body' | 'hash', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
    } catch {
      setCopied(null);
    }
  };
  const built = send?.built;
  const toggle = (next: boolean) => {
    setAiOn(next);
    onAnnounce?.(next ? t('ai.announce.on') : t('ai.announce.off'));
  };
  return (
    <section className="card what-we-send" aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`} className="dash-h2">
        {t('whatWeSend.title')}
      </h3>

      <div className="wws-switch">
        <button
          type="button"
          role="switch"
          aria-checked={ai}
          aria-describedby={`${id}-ai-hint`}
          className="btn btn-secondary"
          onClick={() => toggle(!ai)}
        >
          {t('ai.toggle.label')}: {ai ? t('ai.state.on') : t('ai.state.off')}
        </button>
        <p id={`${id}-ai-hint`} className="dash-hint">
          {t('ai.toggle.hint')}
        </p>
      </div>

      <h4>{t('whatWeSend.stays.title')}</h4>
      <p className="dash-hint">{t('whatWeSend.stays.body')}</p>

      <h4>{t('whatWeSend.sent.title')}</h4>
      {!ai ? (
        <p>{t('whatWeSend.aiOff')}</p>
      ) : built === undefined || !built.ok ? (
        <p>{t('whatWeSend.empty')}</p>
      ) : (
        <>
          <p className="dash-hint">{t('whatWeSend.sent.body')}</p>
          <p className="dash-hint">{t('whatWeSend.exact')}</p>
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable payload must be keyboard-reachable */}
          <pre className="wws-body" tabIndex={0} aria-label={t('whatWeSend.title')}>
            <code data-testid="what-we-send-body">{built.body}</code>
          </pre>
          <p className="dash-hint">
            {t('whatWeSend.size', {
              size: kb(built.bytes, lang),
              limit: kb(INSIGHT_PAYLOAD_MAX_BYTES, lang),
            })}
          </p>
          <p className="dash-hint">
            {t('whatWeSend.removed', { item: 'Item 1', minRows: MIN_GROUP_ROWS })}
            {built.dropped.length > 0
              ? ` ${t('whatWeSend.leftOut', { n: built.dropped.length })}`
              : ''}
          </p>
          <p>
            <strong>{t('whatWeSend.fingerprint.label')}</strong>
          </p>
          <p className="wws-hash">
            <code data-testid="what-we-send-sha">{send?.sha ?? '...'}</code>
          </p>
          <p className="dash-hint">{t('whatWeSend.fingerprint.help')}</p>
          <div className="wws-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void copy('body', built.body)}
            >
              {t('whatWeSend.copyBody')}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!send?.sha}
              onClick={() => void copy('hash', send?.sha ?? '')}
            >
              {t('whatWeSend.fingerprint.copy')}
            </button>
            <span role="status" className="sr-only">
              {copied ? t('whatWeSend.copied') : ''}
            </span>
          </div>
          <div className="wws-alias">
            <input
              id={`${id}-alias`}
              type="checkbox"
              checked={alias}
              onChange={(e) => setAlias(e.target.checked)}
            />
            <label htmlFor={`${id}-alias`}>
              <strong>{t('whatWeSend.alias.label')}</strong>
              <br />
              <span className="dash-hint">{t('whatWeSend.alias.help')}</span>
            </label>
          </div>
        </>
      )}

      <h4>{t('whatWeSend.never.title')}</h4>
      <p className="dash-hint">{t('whatWeSend.never.body')}</p>
      <p>
        <a href="/learn#check">{t('whatWeSend.verifyLink')}</a>
      </p>
    </section>
  );
}
