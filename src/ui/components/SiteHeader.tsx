import type { ComponentType, ReactNode } from 'react';
import type { Locale } from '../../locales/index.ts';
import { useTheme } from '../theme.ts';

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
  /** Accessible names for the light/dark button. */
  themeLabels: { toDark: string; toLight: string };
  /** Extra controls at the right end of the bar (settings button, account avatar). */
  actions?: ReactNode;
}

/** The Mise mark: five bars whose tops trace an "M" (same drawing as public/icons/mise.svg). */
function MiseMark() {
  return (
    <svg className="site-mark" viewBox="0 0 100 100" width="28" height="28" aria-hidden="true" focusable="false">
      <rect width="100" height="100" rx="22" fill="#1f6f5c" />
      <rect x="19.50" y="28" width="8" height="44" rx="2" fill="#ffffff" />
      <rect x="32.75" y="41" width="8" height="31" rx="2" fill="#9fe3cc" />
      <rect x="46.00" y="52" width="8" height="20" rx="2" fill="#9fe3cc" />
      <rect x="59.25" y="41" width="8" height="31" rx="2" fill="#9fe3cc" />
      <rect x="72.50" y="28" width="8" height="44" rx="2" fill="#ffffff" />
    </svg>
  );
}

function SunIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="4.2" fill="currentColor" />
      <g stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" />
      </g>
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path d="M20.5 14.6A8.6 8.6 0 0 1 9.4 3.5a8.6 8.6 0 1 0 11.1 11.1Z" fill="currentColor" />
    </svg>
  );
}

export function SiteHeader(p: SiteHeaderProps) {
  const { theme, toggle } = useTheme();
  const active = Math.max(0, p.languages.findIndex((l) => l.code === p.locale));
  return (
    <header className="glass-bar top site-header">
      <p className="site-brand">
        <p.Link to="/">
          <MiseMark />
          {p.appName}
        </p.Link>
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
      <div className="site-tools">
        <button
          type="button"
          className="icon-btn theme-toggle"
          aria-label={theme === 'dark' ? p.themeLabels.toLight : p.themeLabels.toDark}
          title={theme === 'dark' ? p.themeLabels.toLight : p.themeLabels.toDark}
          onClick={toggle}
        >
          {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
        </button>
        <div
          role="group"
          aria-label={p.langLabel}
          className="lang-switch"
          style={{ '--seg-count': p.languages.length, '--seg-index': active } as React.CSSProperties}
        >
          {p.languages.map((l) => (
            <button
              key={l.code}
              type="button"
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
      </div>
    </header>
  );
}
