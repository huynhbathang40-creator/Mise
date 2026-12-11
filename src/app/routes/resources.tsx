import { useLocale } from '../../locales/index.ts';
import { RESOURCE_GROUPS } from '../resources.ts';

/** Static reference page: no engine, no store, no network. External links say they open in a new tab. */
export default function ResourcesRoute() {
  const { t } = useLocale();
  return (
    <div className="stack">
      <h1 id="page-title" tabIndex={-1} data-route-heading>
        {t('resources.title')}
      </h1>
      <p>{t('resources.intro')}</p>
      {RESOURCE_GROUPS.map((g, i) => (
        <section key={g.title} className="card stack" aria-labelledby={`res-${i}`}>
          <h2 id={`res-${i}`}>{t(g.title)}</h2>
          <ul className="link-list">
            {g.links.map((l) => (
              <li key={l.href}>
                <a href={l.href} target="_blank" rel="noopener noreferrer">
                  {t(l.key)}
                  <span className="visually-hidden"> ({t('resources.newTab')})</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
