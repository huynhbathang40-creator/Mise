// Health Score screen (docs/ux/03 section 2): the ring, the summary, Learn mode, issue cards sorted by penalty and the
// sticky Auto-Clean button. Penalties come from the profile; Learn text and SQL are looked up, never invented.
import { useEffect, useRef } from 'react';
import { useLocale, type MessageKey } from '../../../locales/index.ts';
import { IssueCard } from '../../../ui/components/IssueCard.tsx';
import { PrivacyBadge } from '../../../ui/components/PrivacyBadge.tsx';
import { ScoreRing } from '../../../ui/components/ScoreRing.tsx';
import { Toggle } from '../../../ui/components/Toggle.tsx';
import { useLearnMode } from '../../store/prefs.ts';
import { useActions, useSession } from '../../store/store.tsx';
import { useShell } from '../shell/ShellContext.tsx';
import { BAND_COLOR, BAND_KEY, groupIssues, scoreText, type IssueGroup } from './issues.ts';

export function ScoreView() {
  const { t, locale } = useLocale();
  const s = useSession();
  const actions = useActions();
  const shell = useShell();
  const [learn, setLearn] = useLearnMode();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  const profile = s.profile;
  if (!profile) return null;
  const { health } = profile;
  const groups = groupIssues(profile);
  const ambiguous = profile.ambiguous_date_columns;
  const nothing = groups.length === 0 && ambiguous.length === 0;
  const bandText = t(BAND_KEY[health.band]);
  const score = scoreText(health.score, locale);
  const things = groups.length + ambiguous.length;
  const busy = s.busy?.kind === 'clean';

  const goDashboard = async () => {
    await actions.startClean({ redirect: null });
    await actions.applyClean();
    shell.navigate('/dashboard');
  };

  return (
    <div className="stack">
      <div className="page-head">
        <h1 id="page-title" ref={heading} tabIndex={-1} data-route-heading>
          {t('score.title')}
        </h1>
        <PrivacyBadge
          label={t('badge.privacy')}
          openLabel={t('badge.privacy.open')}
          onOpen={shell.openSend}
        />
      </div>
      <p role="status" className="visually-hidden">
        {t('score.announce', { score, n: things })}
      </p>

      {s.replayNote?.kind === 'dates' && (
        <p className="card" role="alert">
          {t('score.replay.dates', { columns: s.replayNote.columns.join(', ') })}
        </p>
      )}
      {s.mismatch && (
        <section className="card stack" aria-labelledby="mismatch-h">
          <h2 id="mismatch-h">{t('score.mismatch.title', { name: s.mismatch.name })}</h2>
          <p translate="no">
            {t('score.mismatch.missing', { columns: s.mismatch.missing.join(', ') })}
          </p>
          <div className="row">
            {s.mismatch.renames.length >= s.mismatch.missing.length &&
              s.mismatch.renames.length > 0 && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void actions.useSuggestedRenames()}
                >
                  {t('score.mismatch.rename')}
                </button>
              )}
            <button type="button" className="btn btn-secondary" onClick={actions.dropReplay}>
              {t('score.mismatch.drop')}
            </button>
          </div>
        </section>
      )}

      <div className="score-head">
        <ScoreRing
          score={health.score}
          band={BAND_COLOR[health.band]}
          bandLabel={bandText}
          valueText={score}
          label={t('score.ring', { score, band: bandText.toLowerCase() })}
        />
        <div className="stack">
          <p>
            {t('score.summary', {
              rows: new Intl.NumberFormat(locale === 'vi' ? 'vi-VN' : 'en-US').format(profile.rows),
              columns: profile.columns.length,
              file: s.file?.name ?? '',
            })}
          </p>
          {health.provisional && (
            <p>
              <span className="badge badge-amber">{t('score.provisional')}</span>{' '}
              <span className="text-secondary">{t('score.provisional.hint')}</span>
            </p>
          )}
          {s.headerRow > 1 && (
            <p className="text-secondary text-footnote">
              {t('score.header', { row: s.headerRow })}
            </p>
          )}
        </div>
      </div>

      <Toggle
        label={t('learn.toggle')}
        hint={t('learn.toggle.hint')}
        checked={learn}
        onChange={setLearn}
        stateText={t(learn ? 'learn.on' : 'learn.off')}
      />

      {nothing ? (
        <p className="card" role="status">
          {t('score.clean.none')}
        </p>
      ) : (
        <ul className="issue-list" aria-label={t('score.title')}>
          {ambiguous.map((column) => (
            <DateOrderCard key={column} column={column} learn={learn} />
          ))}
          {groups.map((g) => (
            <GroupCard key={g.id} group={g} learn={learn} />
          ))}
        </ul>
      )}

      <div className="sticky-cta">
        <button type="button" className="btn btn-secondary" onClick={actions.reset}>
          {t('score.another')}
        </button>
        {nothing ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void goDashboard()}
          >
            {t('score.cta.dashboard')}
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void actions.startClean()}
          >
            {t('score.cta.clean')}
          </button>
        )}
      </div>
    </div>
  );
}

function GroupCard({ group, learn }: { group: IssueGroup; learn: boolean }) {
  const { t, locale } = useLocale();
  const { extras } = useSession();
  const actions = useActions();
  const id = group.id;
  const key = (suffix: string) => `issue.${id}.${suffix}` as MessageKey;
  const opt = group.optIn;
  const on = opt ? opt.columns.every((c) => extras[opt.kind].includes(c)) : false;
  return (
    <IssueCard
      band={group.status === 'fix' ? 'red' : group.status === 'flag' ? 'amber' : undefined}
      title={t(key('title'))}
      status={t(`issue.status.${group.status}` as MessageKey)}
      affected={t('score.affected', { n: group.affected, total: group.denominator })}
      example={
        group.example
          ? t('score.example.in', { value: group.example.value, column: group.example.column })
          : undefined
      }
      penalty={t('score.points', {
        points: new Intl.NumberFormat(locale === 'vi' ? 'vi-VN' : 'en-US', {
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
        }).format(group.penalty),
      })}
      learn={{
        whyLabel: t('issue.why'),
        open: learn,
        parts: [
          { label: t('issue.what'), text: t(key('what')) },
          { label: t('issue.why'), text: t(key('why')) },
          { label: t('issue.does'), text: t(key('does')) },
          { label: t('issue.when'), text: t(key('when')) },
        ],
      }}
      sql={
        group.sql
          ? {
              label: t('issue.showSql'),
              hint: t('issue.sql.hint'),
              code: group.sql,
              copyLabel: t('issue.copy'),
              copiedLabel: t('issue.copied'),
            }
          : undefined
      }
    >
      {opt && (
        <Toggle
          label={t(opt.kind === 'fill_median' ? 'issue.include.fill' : 'issue.include.cap')}
          checked={on}
          onChange={(next) => actions.setExtra(opt.kind, opt.columns, next)}
          stateText={t(on ? 'issue.include.on' : 'issue.include.off')}
        />
      )}
    </IssueCard>
  );
}

function DateOrderCard({ column, learn }: { column: string; learn: boolean }) {
  const { t } = useLocale();
  const { answers, profile } = useSession();
  const actions = useActions();
  const answer = answers.date_order?.[column];
  const info = profile?.columns.find((c) => c.name === column);
  const example = info?.min ?? undefined;
  return (
    <IssueCard
      title={t('dateOrder.issue.title')}
      status={
        answer
          ? t('dateOrder.issue.answered', {
              order: t(answer === 'mdy' ? 'dateOrder.order.mdy' : 'dateOrder.order.dmy'),
            })
          : t('dateOrder.issue.status')
      }
      affected={t('score.columns', { columns: column })}
      example={example}
      learn={{
        whyLabel: t('issue.why'),
        open: learn,
        parts: [
          {
            label: t('issue.what'),
            text: t('dateOrder.what', {
              example: '05/11/2026',
              readingA: t('dateOrder.order.dmy'),
              readingB: t('dateOrder.order.mdy'),
            }),
          },
          { label: t('issue.why'), text: t('dateOrder.why') },
          { label: t('issue.does'), text: t('dateOrder.does') },
          { label: t('issue.when'), text: t('dateOrder.when') },
        ],
      }}
    >
      <button type="button" className="btn btn-secondary" onClick={() => void actions.startClean()}>
        {t('dateOrder.issue.cta')}
      </button>
    </IssueCard>
  );
}
