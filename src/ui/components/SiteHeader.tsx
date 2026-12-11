import type { ComponentType, ReactNode } from 'react';
import type { Locale } from '../../locales/index.ts';

/** Router-agnostic link: src/app/router.tsx supplies the implementation (react-router stays out of src/ui). */
export type LinkComponent = ComponentType<{ to: string; className?: string; children: ReactNode }>;

export interface NavItem {
  to: string;
  label: string;
}

export interface SiteHeaderProps {
  appName: string;
  navLabel: string;
  items: readonly NavItem[];
  Link: LinkComponent;
  langLabel: string;
  locale: Locale;
  languages: readonly { code: Locale; short: string; full: string }[];
  onLocaleChange: (next: Locale) => void;
  /** Extra controls at the end of the bar (account status, settings button). */
  actions?: ReactNode;
}

export function SiteHeader(p: SiteHeaderProps) {
  return (
    <header className="glass-bar top site-header">
      <p className="site-brand">
        <p.Link to="/">{p.appName}</p.Link>
      </p>
      <nav aria-label={p.navLabel} className="site-nav">
        <ul>
          {p.items.map((i) => (
            <li key={i.to}>
              <p.Link to={i.to}>{i.label}</p.Link>
            </li>
          ))}
        </ul>
      </nav>
      <div role="group" aria-label={p.langLabel} className="lang-switch">
        {p.languages.map((l) => (
          <button
            key={l.code}
            type="button"
            className="btn btn-secondary"
            lang={l.code}
            aria-label={`${l.short} – ${l.full}`}
            aria-pressed={p.locale === l.code}
            onClick={() => p.onLocaleChange(l.code)}
          >
            {l.short}
          </button>
        ))}
      </div>
      {p.actions && <div className="site-actions">{p.actions}</div>}
    </header>
  );
}
