// Starter Kit (docs/ux/03 section 6): builds the zip in the worker from the cleaned data, lists the files with Copy and
// Download, shows the expected KPI values (from code) and a 3-step how-to per tool.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildDashboardSpec } from '../../../charts/autopick.ts';
import type { KitManifest } from '../../../contracts/kit.ts';
import { useLocale, type MessageKey } from '../../../locales/index.ts';
import { EmptyState } from '../../../ui/components/EmptyState.tsx';
import { PrivacyBadge } from '../../../ui/components/PrivacyBadge.tsx';
import { ProgressBar } from '../../../ui/components/ProgressBar.tsx';
import { SegmentedControl } from '../../../ui/components/SegmentedControl.tsx';
import { engine } from '../../engine-client.ts';
import { slug } from '../../store/session.ts';
import { useSession } from '../../store/store.tsx';
import { copyText, downloadBlob } from '../shell/download.ts';
import { useShell } from '../shell/ShellContext.tsx';
import { unzip } from './unzip.ts';

type Tool = 'pbi' | 'tableau';
type Built =
  | { status: 'loading' }
  | { status: 'error' }
  | {
      status: 'ready';
      manifest: KitManifest;
      zip: ArrayBuffer;
      files: Map<string, Uint8Array> | null;
    };

/** A kit name the contract accepts: lowercase letters, digits, `_` and `-`, starting with a letter or digit. */
const kitName = (name: string): string => {
  const s = slug(name).replace(/^[_-]+/, '');
  return /^[a-z0-9][a-z0-9_-]{0,63}$/.test(s) ? s : 'data';
};

const ORDER: Record<Tool, readonly string[]> = {
  pbi: [
    'readme',
    'power_query',
    'dax',
    'clean_csv',
    'fact_csv',
    'dim_csv',
    'dim_date_csv',
    'star_schema',
    'data_dictionary',
    'tableau_calcs',
    'recipe',
  ],
  tableau: [
    'readme',
    'tableau_calcs',
    'clean_csv',
    'fact_csv',
    'dim_csv',
    'dim_date_csv',
    'star_schema',
    'data_dictionary',
    'power_query',
    'dax',
    'recipe',
  ],
};

export function KitView() {
  const { t, locale } = useLocale();
  const s = useSession();
  const shell = useShell();
  const [result, setResult] = useState<(Built & { key: string }) | null>(null);
  const [tool, setTool] = useState<Tool>('pbi');
  const [downloaded, setDownloaded] = useState(false);
  const [copied, setCopied] = useState('');
  const [attempt, setAttempt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const recipe = s.stage === 'cleaned' ? s.recipe : null;
  const columns = s.cleanProfile?.columns;
  const key = `${s.dataKey}|${attempt}`;
  const built = useMemo<Built>(
    () => (result && result.key === key ? result : { status: 'loading' }),
    [result, key],
  );

  useEffect(() => {
    if (!recipe || !columns) return;
    let live = true;
    void (async () => {
      try {
        const spec = recipe.dashboard ?? buildDashboardSpec(columns);
        const r = await engine.buildKit({
          recipe,
          spec,
          name: kitName(recipe.name),
          created: new Date().toISOString(),
        });
        if (!live) return;
        setResult({ key, status: 'ready', manifest: r.manifest, zip: r.zip, files: null });
        try {
          const files = await unzip(r.zip.slice(0));
          if (live) setResult({ key, status: 'ready', manifest: r.manifest, zip: r.zip, files });
        } catch {
          /* per-file copy is unavailable; "Download all" still works */
        }
      } catch {
        if (live) setResult({ key, status: 'error' });
      }
    })();
    return () => {
      live = false;
    };
    // The kit is rebuilt when the data changes, not when the dashboard spec object is re-saved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, !!recipe]);

  useEffect(() => {
    if (built.status === 'ready') heading.current?.focus({ preventScroll: true });
  }, [built.status]);

  const downloadAll = useCallback(() => {
    if (built.status !== 'ready') return;
    downloadBlob(built.manifest.zip_name, built.zip.slice(0), 'application/zip');
    setDownloaded(true);
  }, [built]);

  if (!recipe)
    return (
      <EmptyState title={t('kit.title')} body={t('kit.empty')}>
        <shell.Link to="/" className="btn btn-primary">
          {t('kit.empty.cta')}
        </shell.Link>
      </EmptyState>
    );
  if (built.status === 'error')
    return (
      <EmptyState tone="error" title={t('kit.title')} body={t('kit.error')}>
        <button type="button" className="btn btn-primary" onClick={() => setAttempt((n) => n + 1)}>
          {t('kit.retry')}
        </button>
      </EmptyState>
    );
  if (built.status === 'loading')
    return (
      <div className="stack" aria-busy="true">
        <h1 id="page-title" tabIndex={-1} data-route-heading>
          {t('kit.title')}
        </h1>
        <ProgressBar label={t('kit.building')} />
      </div>
    );

  const { manifest, files } = built;
  const sorted = [...manifest.files].sort(
    (a, b) => ORDER[tool].indexOf(a.kind) - ORDER[tool].indexOf(b.kind),
  );
  const size = (n: number) =>
    new Intl.NumberFormat(locale === 'vi' ? 'vi-VN' : 'en-US', { maximumFractionDigits: 1 }).format(
      n / 1024,
    );
  const fileName = (p: string) => p.split('/').pop() ?? p;

  return (
    <div className="stack">
      <div className="page-head">
        <h1 id="page-title" ref={heading} tabIndex={-1} data-route-heading>
          {t('kit.title')}
        </h1>
        <PrivacyBadge
          label={t('badge.privacy')}
          openLabel={t('badge.privacy.open')}
          onOpen={shell.openSend}
        />
      </div>
      <p>{t('kit.intro')}</p>
      <p role="status">
        {t('kit.ready', { n: manifest.files.length })} {downloaded && t('kit.downloaded')}
      </p>

      {manifest.expected_kpis.length > 0 && (
        <section className="card stack" aria-labelledby="kit-kpi-h">
          <h2 id="kit-kpi-h">{t('kit.expected')}</h2>
          <p className="text-secondary">{t('kit.expected.hint')}</p>
          <dl className="kpi-list">
            {manifest.expected_kpis.map((k) => (
              <div key={k.id}>
                <dt translate="no">{k.label}</dt>
                <dd translate="no">{k.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      <section className="stack" aria-labelledby="kit-tool-h">
        <h2 id="kit-tool-h">{t('kit.tool')}</h2>
        <SegmentedControl<Tool>
          label={t('kit.tool')}
          value={tool}
          onChange={setTool}
          options={[
            { value: 'pbi', label: t('kit.tool.pbi') },
            { value: 'tableau', label: t('kit.tool.tableau') },
          ]}
        />
        <ol className="steps-list">
          {([1, 2, 3] as const).map((n) => (
            <li key={n}>{t(`kit.howto.${tool}.${n}` as MessageKey)}</li>
          ))}
        </ol>
      </section>

      <section className="stack" aria-labelledby="kit-files-h">
        <h2 id="kit-files-h">{t('kit.files')}</h2>
        <ul className="file-list">
          {sorted.map((f) => {
            const data = files?.get(f.path);
            const textual = !f.path.endsWith('.csv');
            return (
              <li key={f.path} className="card file-row">
                <div>
                  <p translate="no">
                    <strong>{fileName(f.path)}</strong>
                  </p>
                  <p className="text-secondary text-footnote">
                    {t(`kit.kind.${f.kind}` as MessageKey)},{' '}
                    {t('kit.size', { size: size(f.bytes) })}
                  </p>
                </div>
                <div className="row">
                  {data && textual && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() =>
                        void copyText(new TextDecoder().decode(data)).then((ok) =>
                          setCopied(ok ? f.path : ''),
                        )
                      }
                    >
                      {copied === f.path ? t('kit.copied') : t('kit.copy')}
                    </button>
                  )}
                  {data && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() =>
                        downloadBlob(
                          fileName(f.path),
                          data.slice(),
                          f.path.endsWith('.csv') ? 'text/csv' : 'text/plain',
                        )
                      }
                    >
                      {t('kit.download')}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
      <p className="text-secondary text-footnote">{t('kit.roadmap')}</p>

      <div className="sticky-cta">
        <button type="button" className="btn btn-primary" onClick={downloadAll}>
          {t('kit.downloadAll')}
        </button>
      </div>
    </div>
  );
}
