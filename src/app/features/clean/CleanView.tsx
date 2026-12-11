// Auto-Clean before/after (docs/ux/03 section 3): scores in words, Before | After over a table of the first 50 rows with
// changed cells marked, one line per recipe step, opt-in switches, and Apply. The recipe comes from buildAutoCleanRecipe
// on the main thread and is saved with its effective steps.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocale, type MessageKey } from '../../../locales/index.ts';
import type { RecipeStep } from '../../../contracts/recipe.ts';
import { DataTable } from '../../../ui/components/DataTable.tsx';
import { EmptyState } from '../../../ui/components/EmptyState.tsx';
import { PrivacyBadge } from '../../../ui/components/PrivacyBadge.tsx';
import { ProgressBar } from '../../../ui/components/ProgressBar.tsx';
import { SegmentedControl } from '../../../ui/components/SegmentedControl.tsx';
import { Toggle } from '../../../ui/components/Toggle.tsx';
import { BAND_COLOR, BAND_KEY, groupIssues, scoreText } from '../check/issues.ts';
import { engine } from '../../engine-client.ts';
import { useActions, useSession } from '../../store/store.tsx';
import { useShell } from '../shell/ShellContext.tsx';

const PREVIEW_ROWS = 50;
const ENGINE_ROW_ID = '_mise_row';
type Rows = { columns: string[]; rows: (string | number | boolean | null)[][] };

function useWide(): boolean {
  const q = '(min-width: 768px)';
  const [wide, setWide] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches,
  );
  useEffect(() => {
    const m = window.matchMedia?.(q);
    if (!m) return;
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}

export function stepCount(step: RecipeStep): number {
  if ('columns' in step && Array.isArray(step.columns)) return step.columns.length;
  if (step.op === 'rename') return step.renames.length;
  return 1;
}

/** English only: "1 columns" -> "1 column", "1 cells" -> "1 cell", "1 rows" -> "1 row". */
export function fixOnePlural(text: string, locale: string): string {
  return locale === 'en' ? text.replace(/\b1 (column|cell|row)s\b/g, '1 $1') : text;
}

export function CleanView() {
  const { t, locale } = useLocale();
  const s = useSession();
  const actions = useActions();
  const shell = useShell();
  const heading = useRef<HTMLHeadingElement>(null);
  const lastRun = useRef('');

  const extrasKey = JSON.stringify(s.extras);
  useEffect(() => {
    const key = `${s.dataKey}|${extrasKey}`;
    if (
      s.stage === 'scored' &&
      s.profile &&
      !s.draft &&
      !s.busy &&
      !s.cleanError &&
      !s.questions &&
      lastRun.current !== key
    ) {
      lastRun.current = key;
      void actions.startClean({ redirect: null });
    }
  }, [
    s.stage,
    s.profile,
    s.draft,
    s.busy,
    s.cleanError,
    s.questions,
    s.dataKey,
    extrasKey,
    actions,
  ]);

  useEffect(() => {
    if (s.draft) heading.current?.focus({ preventScroll: true });
  }, [s.draft]);

  if (s.stage === 'empty')
    return (
      <EmptyState title={t('clean.title')} body={t('clean.empty')}>
        <shell.Link to="/" className="btn btn-primary">
          {t('clean.empty.cta')}
        </shell.Link>
      </EmptyState>
    );

  if (s.cleanError)
    return (
      <EmptyState tone="error" title={t('clean.title')} body={t('clean.error')}>
        <div className="row">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void actions.startClean({ redirect: null })}
          >
            {t('clean.error.retry')}
          </button>
          <shell.Link to="/" className="btn btn-secondary">
            {t('clean.cta.back')}
          </shell.Link>
        </div>
      </EmptyState>
    );

  if (s.stage === 'cleaned' && !s.draft)
    return (
      <EmptyState
        title={t('clean.title')}
        body={t('clean.done', { score: scoreText(s.cleanProfile?.health.score ?? 0, locale) })}
      >
        <div className="row">
          <shell.Link to="/dashboard" className="btn btn-primary">
            {t('score.cta.dashboard')}
          </shell.Link>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void actions.undoClean()}
          >
            {t('clean.undo')}
          </button>
        </div>
      </EmptyState>
    );

  if (!s.draft || s.busy)
    return (
      <div className="stack" aria-busy="true">
        <h1 id="page-title" ref={heading} tabIndex={-1} data-route-heading>
          {t('clean.title')}
        </h1>
        {s.busy ? (
          <ProgressBar
            label={t('clean.loading')}
            done={s.busy.done}
            total={s.busy.total}
            cancelLabel={t('home.progress.cancel')}
            onCancel={actions.cancel}
          />
        ) : s.questions ? null : (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void actions.startClean({ redirect: null })}
          >
            {t('clean.cta.start')}
          </button>
        )}
      </div>
    );

  return <Preview heading={heading} />;
}

function Preview({ heading }: { heading: React.RefObject<HTMLHeadingElement | null> }) {
  const { t, locale } = useLocale();
  const s = useSession();
  const actions = useActions();
  const shell = useShell();
  const wide = useWide();
  const [view, setView] = useState<'before' | 'after'>('after');
  const [data, setData] = useState<{ key: string; before: Rows; after: Rows } | null>(null);
  const [tableError, setTableError] = useState(false);
  const draft = s.draft;
  const key = `${s.dataKey}|${draft?.applied.steps.length ?? 0}|${JSON.stringify(s.extras)}`;

  useEffect(() => {
    if (!draft) return;
    let live = true;
    const last = draft.applied.steps.length;
    void (async () => {
      try {
        const [b, a] = await Promise.all([
          engine.previewRows({ step: 0, offset: 0, limit: PREVIEW_ROWS }),
          engine.previewRows({ step: last === 0 ? 0 : last, offset: 0, limit: PREVIEW_ROWS }),
        ]);
        // The engine's row id (`_mise_row`) is internal: it drives the changed-cell marks but is never shown.
        const shape = (r: typeof b): Rows => {
          const keep = r.columns.map((c, i) => (c.name === ENGINE_ROW_ID ? -1 : i)).filter((i) => i >= 0);
          return {
            columns: keep.map((i) => r.columns[i]?.name ?? ''),
            rows: r.rows.map((x) => keep.map((i) => x[i] ?? null)),
          };
        };
        if (live) {
          setData({ key, before: shape(b), after: shape(a) });
          setTableError(false);
        }
      } catch {
        if (live) setTableError(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [draft, key]);

  const changed = useMemo(() => {
    const set = new Set<string>();
    if (!data || data.before.rows.length !== data.after.rows.length) return set;
    const same =
      data.before.columns.length === data.after.columns.length &&
      data.before.columns.every((c, i) => c === data.after.columns[i]);
    if (!same) return set;
    data.after.rows.forEach((row, r) =>
      row.forEach((cell, c) => {
        if (cell !== data.before.rows[r]?.[c]) set.add(`${r}:${c}`);
      }),
    );
    return set;
  }, [data]);

  if (!draft || !s.profile) return null;
  const before = s.profile.health;
  const after = draft.profile.health;
  const [bs, as] = [scoreText(before.score, locale), scoreText(after.score, locale)];
  const optIns = groupIssues(s.profile).flatMap((g) => (g.optIn ? [g.optIn] : []));
  const ready = data && data.key === key;
  const render = (which: 'before' | 'after') => {
    const d = data?.[which];
    if (!d) return null;
    return (
      <DataTable
        caption={t('clean.table.caption', {
          n: d.rows.length,
          view: t(which === 'before' ? 'clean.tab.before' : 'clean.tab.after'),
        })}
        columns={d.columns}
        rows={d.rows}
        changed={which === 'after' ? changed : undefined}
        changedLabel={t('clean.table.changed')}
      />
    );
  };

  return (
    <div className="stack">
      <div className="page-head">
        <h1 id="page-title" ref={heading} tabIndex={-1} data-route-heading>
          {t('clean.title')}
        </h1>
        <PrivacyBadge
          label={t('badge.privacy')}
          openLabel={t('badge.privacy.open')}
          onOpen={shell.openSend}
        />
      </div>
      <p
        role="status"
        aria-label={t('clean.scores.label', {
          before: bs,
          after: as,
          bandBefore: t(BAND_KEY[before.band]),
          bandAfter: t(BAND_KEY[after.band]),
        })}
      >
        <strong>{t('clean.scores', { before: bs, after: as })}</strong>{' '}
        <span className={`badge badge-${BAND_COLOR[before.band]}`}>{t(BAND_KEY[before.band])}</span>
        <span aria-hidden="true"> → </span>
        <span className={`badge badge-${BAND_COLOR[after.band]}`}>{t(BAND_KEY[after.band])}</span>
      </p>
      <p className="visually-hidden" role="status">
        {t('clean.ready', { before: bs, after: as })}
      </p>

      {optIns.map((o) => {
        const on = o.columns.every((c) => s.extras[o.kind].includes(c));
        return (
          <Toggle
            key={o.kind}
            label={t(o.kind === 'fill_median' ? 'issue.include.fill' : 'issue.include.cap')}
            checked={on}
            onChange={(next) => actions.setExtra(o.kind, o.columns, next)}
            stateText={t(on ? 'issue.include.on' : 'issue.include.off')}
          />
        );
      })}

      {tableError ? (
        <p role="alert">{t('clean.error')}</p>
      ) : !ready ? (
        <p role="status">{t('clean.loading')}</p>
      ) : wide ? (
        <div className="compare is-side">
          <div>
            <h2>{t('clean.tab.before')}</h2>
            {render('before')}
          </div>
          <div>
            <h2>{t('clean.tab.after')}</h2>
            {render('after')}
          </div>
        </div>
      ) : (
        <div className="compare">
          <SegmentedControl<'before' | 'after'>
            label={t('clean.tabs')}
            value={view}
            onChange={setView}
            options={[
              { value: 'before', label: t('clean.tab.before') },
              { value: 'after', label: t('clean.tab.after') },
            ]}
          />
          {render(view)}
        </div>
      )}

      <section aria-labelledby="steps-h" className="card stack">
        <h2 id="steps-h">{t('clean.steps.title')}</h2>
        <ul className="stack">
          {draft.applied.steps.map((r) => {
            const e = r.effective;
            return (
              <li key={r.id}>
                <p>
                  {fixOnePlural(
                    t(`clean.step.${e.op}` as MessageKey, {
                      n: stepCount(e),
                      column: 'column' in e ? e.column : '',
                      type: e.op === 'cast' ? e.to : '',
                    }),
                    locale,
                  )}
                </p>
                <p className="text-secondary text-footnote">
                  {fixOnePlural(
                    t('clean.step.rows', { changed: r.cells_changed, rows: r.rows_after }),
                    locale,
                  )}
                </p>
                {r.null_after > 0 && (
                  <p className="text-footnote">{t('clean.step.nulls', { n: r.null_after })}</p>
                )}
                {e.op === 'parse_date' && e.day_month_order.value !== 'none' && (
                  <p className="text-footnote">
                    {t('dateOrder.preview.line', {
                      order: t(
                        e.day_month_order.value === 'mdy'
                          ? 'dateOrder.order.mdy'
                          : 'dateOrder.order.dmy',
                      ),
                    })}{' '}
                    {e.day_month_order.source === 'user' && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => void actions.changeDateOrder(e.column)}
                      >
                        {t('dateOrder.preview.change')}
                      </button>
                    )}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <div className="sticky-cta">
        <shell.Link to="/" className="btn btn-secondary">
          {t('clean.cta.back')}
        </shell.Link>
        <button
          type="button"
          className="btn btn-primary"
          onClick={async () => {
            await actions.applyClean();
            shell.navigate('/dashboard');
          }}
        >
          {t('clean.cta.apply')}
        </button>
      </div>
    </div>
  );
}
