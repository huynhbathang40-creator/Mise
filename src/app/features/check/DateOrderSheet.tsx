// The date-order and number-format questions that come before Auto-Clean (docs/ux/01, D13, D14): one question per
// screen, the person's own values, what each reading would give, and nothing recorded until Continue.
import { useEffect, useState } from 'react';
import { engine } from '../../engine-client.ts';
import { useLocale, type MessageKey } from '../../../locales/index.ts';
import { Sheet } from '../../../ui/components/Sheet.tsx';
import { useActions, useSession } from '../../store/store.tsx';
import type { Question } from '../../store/session.ts';
import { analyse, toDate, type Analysis, type Order, type Ymd } from './dateOrder.ts';

type Loaded = { state: 'loading' } | { state: 'error' } | { state: 'ok'; analysis: Analysis };

const SAMPLE_LIMIT = 200;

function useColumnAnalysis(column: string, enabled: boolean, retry: number): Loaded {
  const { locale } = useLocale();
  const [loaded, setLoaded] = useState<{ key: string; value: Loaded } | null>(null);
  const key = `${column}|${retry}|${locale}`;
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void (async () => {
      try {
        const r = await engine.previewRows({ step: 0, offset: 0, limit: SAMPLE_LIMIT });
        const idx = r.columns.findIndex((c) => c.name === column);
        if (idx < 0) throw new Error('column');
        const analysis = analyse(
          r.rows.map((row) => row[idx] ?? null),
          locale,
          typeof navigator === 'undefined' ? '' : navigator.language,
        );
        if (live) setLoaded({ key, value: { state: 'ok', analysis } });
      } catch {
        if (live) setLoaded({ key, value: { state: 'error' } });
      }
    })();
    return () => {
      live = false;
    };
  }, [column, enabled, key, locale]);
  return loaded && loaded.key === key ? loaded.value : { state: 'loading' };
}

export function DateOrderSheet() {
  const { questions } = useSession();
  const actions = useActions();
  const { t } = useLocale();
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<{ id: string; value: string } | null>(null);
  const [retry, setRetry] = useState(0);
  const q = questions?.[index];
  const isDate = q?.kind === 'date';
  const loaded = useColumnAnalysis(q?.column ?? '', isDate, retry);

  const analysis = loaded.state === 'ok' ? loaded.analysis : null;
  // The suggestion is preselected once it is known (the person still has to press Continue to record it).
  const qid = `${index}:${q?.column ?? ''}`;
  const suggested = isDate ? (analysis?.suggestion?.order ?? null) : null;
  const choice = picked && picked.id === qid ? picked.value : suggested;
  const setChoice = (value: string) => setPicked({ id: qid, value });

  if (!questions || !q) return null;
  const last = index === questions.length - 1;
  const close = () => {
    setIndex(0);
    actions.closeQuestions();
  };
  const next = () => {
    if (!choice) return;
    actions.answerQuestion(q, choice);
    if (last) {
      setIndex(0);
      void actions.finishQuestions();
    } else setIndex(index + 1);
  };

  return (
    <Sheet
      title={t(q.kind === 'date' ? 'dateOrder.sheet.title' : 'numberFormat.sheet.title')}
      closeLabel={t('dateOrder.cta.close')}
      onClose={close}
      footer={
        <>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!choice}
            onClick={next}
            data-autofocus
          >
            {t(last ? 'dateOrder.cta.done' : 'dateOrder.cta.continue')}
          </button>
        </>
      }
    >
      {questions.length > 1 && (
        <p className="text-secondary">
          {t('dateOrder.sheet.progress', { i: index + 1, n: questions.length })}
        </p>
      )}
      <p translate="no">
        {t(q.kind === 'date' ? 'dateOrder.sheet.column' : 'numberFormat.sheet.column', {
          column: q.column,
        })}
      </p>
      {q.kind === 'date' ? (
        <DateQuestion
          column={q.column}
          loaded={loaded}
          choice={choice}
          onChoice={setChoice}
          onRetry={() => setRetry((n) => n + 1)}
        />
      ) : (
        <NumberQuestion q={q} choice={choice} onChoice={setChoice} />
      )}
      {!choice && (
        <p className="field-hint" role="status">
          {t('dateOrder.hint.choose')}
        </p>
      )}
    </Sheet>
  );
}

function fmtDate(x: Ymd, locale: 'en' | 'vi'): string {
  return new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-US', {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(toDate(x));
}

function DateQuestion({
  column,
  loaded,
  choice,
  onChoice,
  onRetry,
}: {
  column: string;
  loaded: Loaded;
  choice: string | null;
  onChoice(v: string): void;
  onRetry(): void;
}) {
  const { t, locale } = useLocale();
  const a = loaded.state === 'ok' ? loaded.analysis : null;
  const example = a?.examples[0];
  const reading = (o: Order) => {
    if (!example || !a) return null;
    const parts = /^\D*(\d{1,2})\D+(\d{1,2})\D+(\d{4})/.exec(example);
    if (!parts) return null;
    const [x, y, yr] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
    const [d, m] = o === 'dmy' ? [x, y] : [y, x];
    return fmtDate({ y: yr, m, d }, locale);
  };
  const tag = (o: Order): string | null => {
    const s = a?.suggestion;
    if (!s || s.order !== o) return null;
    if (s.reason === 'neighbours') {
      const month = new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-US', {
        month: 'long',
        timeZone: 'UTC',
      }).format(toDate(s.month));
      return t('dateOrder.suggest.neighbours', { month, year: s.month.y });
    }
    return t(s.reason === 'span' ? 'dateOrder.suggest.span' : 'dateOrder.suggest.locale');
  };

  return (
    <div className="stack" aria-busy={loaded.state === 'loading'}>
      {loaded.state === 'loading' && <p role="status">{t('dateOrder.loading')}</p>}
      {loaded.state === 'error' && (
        <p role="alert">
          {t('dateOrder.error')}{' '}
          <button type="button" className="btn btn-secondary" onClick={onRetry}>
            {t('state.retry')}
          </button>
        </p>
      )}
      {a && a.examples.length > 0 && (
        <div>
          <h3>{t('dateOrder.sheet.yourDates')}</h3>
          <ul translate="no">
            {a.examples.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
          {a.neighbours.length > 0 && (
            <p className="text-secondary">
              {t('dateOrder.sheet.neighbours', { list: a.neighbours.join(', ') })}
            </p>
          )}
          {a.rowsSeen >= SAMPLE_LIMIT && (
            <p className="field-hint">{t('dateOrder.sheet.sample', { n: a.rowsSeen })}</p>
          )}
        </div>
      )}
      {a?.mixed && <p>{t('dateOrder.mixed.note')}</p>}
      <fieldset className="option-list">
        <legend className="visually-hidden">{t('dateOrder.sheet.title')}</legend>
        {(['dmy', 'mdy'] as const).map((o) => {
          const span = a?.spans[o];
          const read = reading(o);
          return (
            <label key={o} className="option">
              <input
                type="radio"
                name={`order-${column}`}
                value={o}
                checked={choice === o}
                onChange={() => onChoice(o)}
              />
              <span className="option-text">
                <span className="option-title">
                  {t(o === 'dmy' ? 'dateOrder.option.dmy' : 'dateOrder.option.mdy')}
                </span>
                {read && example && (
                  <span translate="no">
                    {t('dateOrder.option.reading', { example, date: read })}
                  </span>
                )}
                {span && (
                  <span className="text-secondary">
                    {t('dateOrder.option.span', {
                      start: fmtDate(span.start, locale),
                      end: fmtDate(span.end, locale),
                    })}
                  </span>
                )}
                {a?.mixed && span && span.misfit > 0 && (
                  <span className="text-secondary">
                    {t('dateOrder.option.misfit', { n: span.misfit })}
                  </span>
                )}
                {tag(o) && <span className="tag">{tag(o)}</span>}
              </span>
            </label>
          );
        })}
        <label className="option">
          <input
            type="radio"
            name={`order-${column}`}
            value="text"
            checked={choice === 'text'}
            onChange={() => onChoice('text')}
          />
          <span className="option-text">
            <span className="option-title">{t('dateOrder.option.text')}</span>
            <span className="text-secondary">{t('dateOrder.option.textHelp')}</span>
          </span>
        </label>
      </fieldset>
    </div>
  );
}

function NumberQuestion({
  q,
  choice,
  onChoice,
}: {
  q: Extract<Question, { kind: 'number' }>;
  choice: string | null;
  onChoice(v: string): void;
}) {
  const { t } = useLocale();
  return (
    <fieldset className="option-list">
      <legend className="visually-hidden">{t('numberFormat.sheet.title')}</legend>
      {q.candidates.map((c) => (
        <label key={c} className="option">
          <input
            type="radio"
            name={`num-${q.column}`}
            value={c}
            checked={choice === c}
            onChange={() => onChoice(c)}
          />
          <span className="option-text option-title" translate="no">
            {t(`numberFormat.option.${c}` as MessageKey)}
          </span>
        </label>
      ))}
      <label className="option">
        <input
          type="radio"
          name={`num-${q.column}`}
          value="text"
          checked={choice === 'text'}
          onChange={() => onChoice('text')}
        />
        <span className="option-text option-title">{t('numberFormat.option.text')}</span>
      </label>
    </fieldset>
  );
}
