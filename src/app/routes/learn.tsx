import { useLocale, type MessageKey } from '../../locales/index.ts';
import { useShell } from '../features/shell/ShellContext.tsx';
import { REPO_URL } from '../resources.ts';

const STEPS = [1, 2, 3, 4] as const;

export default function LearnRoute() {
  const { t } = useLocale();
  const shell = useShell();
  return (
    <div className="stack">
      <h1 id="page-title" tabIndex={-1} data-route-heading>
        {t('learnPage.title')}
      </h1>
      <p>{t('learnPage.intro')}</p>
      {(['score', 'clean', 'recipe'] as const).map((k) => (
        <section key={k} className="card stack" aria-labelledby={`learn-${k}`}>
          <h2 id={`learn-${k}`}>{t(`learnPage.${k}.title` as MessageKey)}</h2>
          <p>{t(`learnPage.${k}.body` as MessageKey)}</p>
        </section>
      ))}
      <shell.Link to="/" className="btn btn-primary">
        {t('learnPage.cta')}
      </shell.Link>

      <section className="card stack" aria-labelledby="learn-check">
        <h2 id="learn-check">{t('learnPage.check.title')}</h2>
        <p>{t('learnPage.check.intro')}</p>
        <p className="text-secondary">{t('learnPage.check.device')}</p>
        <ol className="steps-list">
          {STEPS.map((n) => (
            <li key={n}>
              <h3>{t(`learnPage.check.step${n}.title` as MessageKey)}</h3>
              <p>{t(`learnPage.check.step${n}.body` as MessageKey)}</p>
              {n === 4 && (
                <p>
                  <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
                    {t('resources.repo')} ({t('resources.newTab')})
                  </a>
                </p>
              )}
            </li>
          ))}
        </ol>
        <p className="text-secondary">{t('learnPage.check.after')}</p>
      </section>
    </div>
  );
}
