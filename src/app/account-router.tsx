// The account routes for account.html (path B, ADR 0003): the only entry whose CSP allows the Supabase origin. Like
// router.tsx it is the only place that wires routes; each route is lazy and supabase-js loads on first use (api/auth.ts).
import { useEffect, useRef } from 'react';
import { Outlet, createBrowserRouter, type RouteObject } from 'react-router';
import { LOCALES, useLocale } from '../locales/index.ts';
import { SiteFooter } from '../ui/components/SiteFooter.tsx';
import { SiteHeader, type LinkComponent } from '../ui/components/SiteHeader.tsx';

const lazyRoute = (load: () => Promise<{ default: React.ComponentType }>) => async () => ({
  Component: (await load()).default,
});

export const accountRoutes: RouteObject[] = [
  { path: 'sign-up', lazy: lazyRoute(() => import('./routes/account/sign-up.tsx')) },
  { path: 'log-in', lazy: lazyRoute(() => import('./routes/account/log-in.tsx')) },
  { path: 'forgot', lazy: lazyRoute(() => import('./routes/account/forgot.tsx')) },
  { path: 'callback', lazy: lazyRoute(() => import('./routes/account/callback.tsx')) },
  { path: 'confirm', lazy: lazyRoute(() => import('./routes/account/confirm.tsx')) },
  { path: 'reset', lazy: lazyRoute(() => import('./routes/account/reset.tsx')) },
];

// Account pages link back to the main app with plain anchors: it is a different HTML entry, so it is a full page load.
const HomeLink: LinkComponent = ({ to, className, children }) => (
  <a href={to} className={className}>
    {children}
  </a>
);
function AccountShell() {
  const { t, locale, setLocale } = useLocale();
  const main = useRef<HTMLElement>(null);
  useEffect(() => main.current?.focus({ preventScroll: true }), []);
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        {t('app.skip')}
      </a>
      <SiteHeader
        appName={t('app.name')}
        navLabel={t('nav.label')}
        items={[{ to: '/', label: t('nav.home') }]}
        Link={HomeLink}
        langLabel={t('lang.label')}
        locale={locale}
        languages={LOCALES.map((code) => ({
          code,
          short: t(code === 'en' ? 'lang.en' : 'lang.vi'),
          full: t(code === 'en' ? 'lang.en.full' : 'lang.vi.full'),
        }))}
        onLocaleChange={setLocale}
        themeLabels={{ toDark: t('theme.toDark'), toLight: t('theme.toLight') }}
      />
      <main id="main" ref={main} tabIndex={-1} className="app-main">
        <Outlet />
      </main>
      <SiteFooter label={t('footer.label')} items={[]} Link={HomeLink} note={t('footer.privacy')} />
    </div>
  );
}

export function createAccountRouter() {
  return createBrowserRouter([
    {
      path: '/account',
      Component: AccountShell,
      HydrateFallback: () => null,
      children: accountRoutes,
    },
  ]);
}
