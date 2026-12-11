// Home with no file (docs/ux/03 section 1): drop zone + picker, the D8 limits before any choice, samples (World Bank and the
// offline demo), saved recipes to replay, an install hint, progress with Cancel, and plain-language errors with a way forward.
import { useEffect, useRef, useState } from 'react';
import { useLocale, type MessageKey } from '../../../locales/index.ts';
import { DropZone } from '../../../ui/components/DropZone.tsx';
import { PrivacyBadge } from '../../../ui/components/PrivacyBadge.tsx';
import { ProgressBar } from '../../../ui/components/ProgressBar.tsx';
import { SAMPLE_CARDS, sampleUrl } from '../../api/worldbank.ts';
import { useFlag, INSTALL_HIDDEN_KEY } from '../../store/prefs.ts';
import { useActions, useSession } from '../../store/store.tsx';
import type { AppError } from '../../store/session.ts';
import { useShell } from '../shell/ShellContext.tsx';

/** Which World Bank samples are in the service-worker cache (so they work offline). Read-only, no network. */
function useCachedSamples(): ReadonlySet<string> {
  const [cached, setCached] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let live = true;
    void (async () => {
      if (typeof caches === 'undefined') return;
      const hits: (string | null)[] = await Promise.all(
        SAMPLE_CARDS.map(async (c) => ((await caches.match(sampleUrl(c.id))) ? c.id : null)),
      ).catch((): (string | null)[] => []);
      if (live) setCached(new Set(hits.filter((x): x is string => x !== null)));
    })();
    return () => {
      live = false;
    };
  }, []);
  return cached;
}

function useOnline(): boolean {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return online;
}

interface InstallEvent extends Event {
  prompt(): Promise<void>;
}

function InstallHint() {
  const { t } = useLocale();
  const [hidden, setHidden] = useFlag(INSTALL_HIDDEN_KEY, false);
  const [prompt, setPrompt] = useState<InstallEvent | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      e.preventDefault();
      setPrompt(e as InstallEvent);
    };
    window.addEventListener('beforeinstallprompt', on);
    return () => window.removeEventListener('beforeinstallprompt', on);
  }, []);
  const standalone =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as { standalone?: boolean }).standalone === true);
  const ios = typeof navigator !== 'undefined' && /iPhone|iPad|iPod/.test(navigator.userAgent);
  if (hidden || standalone || (!prompt && !ios)) return null;
  return (
    <aside className="card row" aria-label={t('settings.install')}>
      <p>{t(prompt ? 'home.install.android' : 'home.install.ios')}</p>
      {prompt && (
        <button type="button" className="btn btn-primary" onClick={() => void prompt.prompt()}>
          {t('home.install.button')}
        </button>
      )}
      <button type="button" className="btn btn-secondary" onClick={() => setHidden(true)}>
        {t('home.install.dismiss')}
      </button>
    </aside>
  );
}

const ERROR_KEY: Record<AppError['kind'], MessageKey> = {
  tooLarge: 'home.error.tooLarge',
  badType: 'home.error.badType',
  unreadable: 'home.error.unreadable',
  empty: 'home.error.empty',
  memory: 'home.error.memory',
  engine: 'home.error.engine',
};

export function UploadView() {
  const { t } = useLocale();
  const s = useSession();
  const actions = useActions();
  const shell = useShell();
  const online = useOnline();
  const cached = useCachedSamples();
  const [lastFile, setLastFile] = useState<File | null>(null);
  const [sampleNote, setSampleNote] = useState<string | null>(null);
  const [picked, setPicked] = useState<string>('');
  const heading = useRef<HTMLHeadingElement>(null);
  const loading = s.busy?.kind === 'load' || s.restoring;

  const pick = (file: File) => {
    setLastFile(file);
    setSampleNote(null);
    void actions.openFile(file);
  };
  const trySample = async (id: string, title: string) => {
    setSampleNote(null);
    const r = await actions.openSample(id, title);
    if (r === 'rate_limited') setSampleNote(t('samples.rateLimited'));
    else if (r !== 'ok') setSampleNote(t('samples.error'));
  };
  const err = s.error;
  const label = s.busy ? t(`home.progress.${s.busy.step}` as MessageKey) : '';

  return (
    <div className="stack">
      <div className="page-head">
        <h1 id="page-title" ref={heading} tabIndex={-1} data-route-heading>
          {t('home.title')}
        </h1>
        <PrivacyBadge
          label={t('badge.privacy')}
          openLabel={t('badge.privacy.open')}
          onOpen={shell.openSend}
        />
      </div>
      <p>{t('home.intro')}</p>

      {err && (
        <section className="card stack" role="alert" aria-labelledby="home-error-h">
          <h2 id="home-error-h">{t('home.error.title')}</h2>
          <p>{t(ERROR_KEY[err.kind], { size: err.size ?? '', limit: err.limit ?? '' })}</p>
          <div className="row">
            {err.kind === 'tooLarge' && err.canSample && lastFile && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void actions.retrySample(lastFile)}
              >
                {t('home.error.sample')}
              </button>
            )}
            <button type="button" className="btn btn-secondary" onClick={actions.clearError}>
              {t('home.error.dismiss')}
            </button>
          </div>
        </section>
      )}

      {s.replay && (
        <p className="card row" role="status">
          <span>{t('home.recipes.active', { name: s.replay.name })}</span>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => actions.chooseReplay(null)}
          >
            {t('home.recipes.cancel')}
          </button>
        </p>
      )}

      {s.sheetChoice ? (
        <form
          className="card stack"
          onSubmit={(e) => {
            e.preventDefault();
            void actions.chooseSheet(picked || (s.sheetChoice?.sheets[0] ?? ''));
          }}
        >
          <fieldset className="option-list">
            <legend>{t('home.sheetPicker.title')}</legend>
            {s.sheetChoice.sheets.map((name) => (
              <label key={name} className="option">
                <input
                  type="radio"
                  name="sheet"
                  value={name}
                  checked={(picked || s.sheetChoice?.sheets[0]) === name}
                  onChange={() => setPicked(name)}
                />
                <span className="option-text" translate="no">
                  {name}
                </span>
              </label>
            ))}
          </fieldset>
          <button type="submit" className="btn btn-primary">
            {t('home.sheetPicker.cta')}
          </button>
        </form>
      ) : loading ? (
        <div className="card">
          <ProgressBar
            label={label || t('home.progress.reading')}
            done={s.busy?.done}
            total={s.busy?.total}
            cancelLabel={t('home.progress.cancel')}
            onCancel={actions.cancel}
          />
        </div>
      ) : (
        <DropZone
          hint={t('home.drop.hint')}
          or={t('home.drop.or')}
          cta={t('home.drop.cta')}
          inputLabel={t('home.drop.label')}
          onFile={pick}
        />
      )}

      <p className="text-secondary">
        {t('home.limits')} <span className="text-footnote">{t('home.never')}</span>
      </p>

      <section aria-labelledby="samples-h" className="stack">
        <h2 id="samples-h">{t('home.samples.title')}</h2>
        {sampleNote && <p role="alert">{sampleNote}</p>}
        <ul className="sample-list">
          <li className="card sample-row">
            <div>
              <p>
                <strong>{t('samples.demo.title')}</strong>
              </p>
              <p className="text-secondary">{t('samples.demo.desc')}</p>
              <p className="tag">{t('home.samples.offlineTag')}</p>
            </div>
            <button
              type="button"
              className="btn btn-primary"
              disabled={loading}
              onClick={() => void actions.openDemo()}
            >
              {t('home.samples.try')}
            </button>
          </li>
          {SAMPLE_CARDS.map((c) => {
            const title = t(c.titleKey);
            const usable = online || cached.has(c.id);
            return (
              <li key={c.id} className="card sample-row">
                <div>
                  <p>
                    <strong>{title}</strong>
                  </p>
                  <p className="text-secondary">{t(c.descKey)}</p>
                  {cached.has(c.id) && <p className="tag">{t('home.samples.offlineTag')}</p>}
                  {!usable && <p className="text-secondary">{t('home.samples.needsConnection')}</p>}
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={loading || !usable}
                  onClick={() => void trySample(c.id, title)}
                >
                  {t('home.samples.try')}
                </button>
              </li>
            );
          })}
        </ul>
        <p className="text-footnote text-secondary">{t('samples.attribution')}</p>
      </section>

      {s.recipes.length > 0 && !s.replay && (
        <section aria-labelledby="replay-h" className="stack">
          <h2 id="replay-h">{t('home.recipes.title')}</h2>
          <p className="text-secondary">{t('home.recipes.intro')}</p>
          <ul className="sample-list">
            {s.recipes.map((r) => (
              <li key={r.id} className="card sample-row">
                <p translate="no">
                  <strong>{r.name}</strong>
                </p>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => actions.chooseReplay(r)}
                >
                  {t('home.recipes.use')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <InstallHint />
    </div>
  );
}
