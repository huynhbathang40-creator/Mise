import { useLocale, type MessageKey } from '../../locales/index.ts';
import { useShell } from '../features/shell/ShellContext.tsx';
import { useActions } from '../store/store.tsx';

const STEPS = [1, 2, 3, 4] as const;
const ICONS = ['①', '②', '③', '④'] as const;
const PRIVACY = ['device', 'ai', 'account'] as const;
const FAQ = ['size', 'offline', 'lang'] as const;

/** Static page: four plain steps, three privacy cards, a sample button and a short FAQ. */
export default function HowItWorksRoute() {
  const { t } = useLocale();
  const shell = useShell();
  const actions = useActions();
  return (
    <div className="stack">
      <h1 id="page-title" tabIndex={-1} data-route-heading>
        {t('how.title')}
      </h1>
      <p>{t('how.intro')}</p>

      <section className="stack" aria-labelledby="how-steps">
        <h2 id="how-steps">{t('how.steps.title')}</h2>
        <ol className="stack">
          {STEPS.map((n) => (
            <li key={n} className="card">
              <h3>
                <span aria-hidden="true">{ICONS[n - 1]} </span>
                {t(`how.step${n}.title` as MessageKey)}
              </h3>
              <p>{t(`how.step${n}.body` as MessageKey)}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="stack" aria-labelledby="how-privacy" id="privacy">
        <h2 id="how-privacy">{t('how.privacy.title')}</h2>
        <div className="cards-3">
          {PRIVACY.map((k) => (
            <article key={k} className="card">
              <h3>{t(`how.privacy.${k}.title` as MessageKey)}</h3>
              <p>{t(`how.privacy.${k}.body` as MessageKey)}</p>
            </article>
          ))}
        </div>
      </section>

      <button
        type="button"
        className="btn btn-primary"
        onClick={() => {
          shell.navigate('/');
          void actions.openDemo();
        }}
      >
        {t('how.cta')}
      </button>

      <section className="stack" aria-labelledby="how-faq">
        <h2 id="how-faq">{t('how.faq.title')}</h2>
        {FAQ.map((k) => (
          <details key={k} className="card">
            <summary>{t(`how.faq.${k}.q` as MessageKey)}</summary>
            <p>{t(`how.faq.${k}.a` as MessageKey)}</p>
          </details>
        ))}
      </section>
    </div>
  );
}
