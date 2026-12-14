import { useEffect, useMemo, useRef, useState } from 'react';
import {
  NavLink,
  Outlet,
  ScrollRestoration,
  createBrowserRouter,
  useLocation,
  useNavigate,
  type RouteObject,
} from 'react-router';
import { LOCALES, useLocale, type MessageKey } from '../locales/index.ts';
import { SiteHeader, type LinkComponent } from '../ui/components/SiteHeader.tsx';
import { SiteFooter } from '../ui/components/SiteFooter.tsx';
import { Notice } from '../ui/components/Notice.tsx';
import { DateOrderSheet } from './features/check/DateOrderSheet.tsx';
import { RecipeSheet } from './features/shell/RecipeSheet.tsx';
import { SettingsSheet } from './features/shell/SettingsSheet.tsx';
import { ShellContext, type ShellActions } from './features/shell/ShellContext.tsx';
import { WhatWeSendSheet } from './features/shell/WhatWeSendSheet.tsx';
import { AccountStatus } from './routes/account/AccountStatus.tsx';
import { scoreText } from './features/check/issues.ts';
import { useActions, useSession } from './store/store.tsx';
import { useUpdatePrompt } from './useUpdatePrompt.ts';

// The only file in src/app that imports react-router (build contract §2). Every route is lazy, one file per route.
const lazyRoute = (load: () => Promise<{ default: React.ComponentType }>) => async () => ({
  Component: (await load()).default,
});

export const routes: RouteObject[] = [
  { index: true, lazy: lazyRoute(() => import('./routes/home.tsx')) },
  { path: 'clean', lazy: lazyRoute(() => import('./routes/clean.tsx')) },
  { path: 'dashboard', lazy: lazyRoute(() => import('./routes/dashboard.tsx')) },
  { path: 'kit', lazy: lazyRoute(() => import('./routes/kit.tsx')) },
  { path: 'learn', lazy: lazyRoute(() => import('./routes/learn.tsx')) },
  { path: 'how-it-works', lazy: lazyRoute(() => import('./routes/how-it-works.tsx')) },
  { path: 'resources', lazy: lazyRoute(() => import('./routes/resources.tsx')) },
  { path: '*', lazy: lazyRoute(() => import('./routes/not-found.tsx')) },
];

const AppLink: LinkComponent = ({ to, className, children }) => (
  <NavLink to={to} className={className} end={to === '/'}>
    {children}
  </NavLink>
);

const NAV: readonly { to: string; key: MessageKey }[] = [
  { to: '/', key: 'nav.home' },
  { to: '/clean', key: 'nav.clean' },
  { to: '/dashboard', key: 'nav.dashboard' },
  { to: '/kit', key: 'nav.kit' },
  { to: '/learn', key: 'nav.learn' },
  { to: '/how-it-works', key: 'footer.howItWorks' },
  { to: '/resources', key: 'footer.resources' },
];
const FOOTER: readonly { to: string; key: MessageKey }[] = [
  { to: '/how-it-works', key: 'footer.howItWorks' },
  { to: '/resources', key: 'footer.resources' },
];

function Loading() {
  const { t } = useLocale();
  return (
    <p role="status" className="loading">
      {t('state.loading')}
    </p>
  );
}

/** Moves focus to the page heading after a client-side navigation (not on first load). */
function useFocusOnNavigate(mainRef: React.RefObject<HTMLElement | null>) {
  const { pathname } = useLocation();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const heading = mainRef.current?.querySelector<HTMLElement>('[data-route-heading]');
    (heading ?? mainRef.current)?.focus({ preventScroll: true });
  }, [pathname, mainRef]);
}

type SheetName = 'send' | 'settings' | 'recipe' | null;

function Shell() {
  const { t, locale, setLocale } = useLocale();
  const mainRef = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  const session = useSession();
  const actions = useActions();
  const [sheet, setSheet] = useState<SheetName>(null);
  const update = useUpdatePrompt();
  const [updateDismissed, setUpdateDismissed] = useState(false);
  useFocusOnNavigate(mainRef);

  // The store asks for a move (replay and Auto-Clean go straight to the preview).
  useEffect(() => {
    if (!session.redirect) return;
    void navigate(session.redirect);
    actions.consumeRedirect();
  }, [session.redirect, navigate, actions]);

  const shell = useMemo<ShellActions>(
    () => ({
      openSend: () => setSheet('send'),
      openSettings: () => setSheet('settings'),
      openRecipe: () => setSheet('recipe'),
      navigate: (to) => void navigate(to),
      Link: AppLink,
    }),
    [navigate],
  );
  const notice = session.notice;
  return (
    <ShellContext value={shell}>
      <div className="app-shell">
        <a className="skip-link" href="#main">
          {t('app.skip')}
        </a>
        <SiteHeader
          appName={t('app.name')}
          navLabel={t('nav.label')}
          items={NAV.map((n) => ({ to: n.to, label: t(n.key) }))}
          Link={AppLink}
          langLabel={t('lang.label')}
          locale={locale}
          languages={LOCALES.map((code) => ({
            code,
            short: t(code === 'en' ? 'lang.en' : 'lang.vi'),
            full: t(code === 'en' ? 'lang.en.full' : 'lang.vi.full'),
          }))}
          onLocaleChange={setLocale}
          themeLabels={{ toDark: t('theme.toDark'), toLight: t('theme.toLight') }}
          actions={
            <>
              <button
                type="button"
                className="icon-btn"
                aria-label={t('nav.settings')}
                title={t('nav.settings')}
                onClick={() => setSheet('settings')}
              >
                <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
                  <path
                    fill="currentColor"
                    d="M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.4 7.4 0 0 0-1.7-1l-.4-2.7h-4l-.4 2.7a7.4 7.4 0 0 0-1.7 1l-2.5-1-2 3.5L4.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.4 7.4 0 0 0 1.7 1l.4 2.7h4l.4-2.7a7.4 7.4 0 0 0 1.7-1l2.5 1 2-3.5L19.4 13ZM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z"
                  />
                </svg>
              </button>
              <AccountStatus />
            </>
          }
        />
        <main id="main" ref={mainRef} tabIndex={-1} className="app-main">
          {update.waiting && !updateDismissed && (
            <Notice
              dismissLabel={t('clean.dismiss')}
              onDismiss={() => setUpdateDismissed(true)}
              actionLabel={t('update.reload')}
              onAction={update.reload}
            >
              {t('update.available')}
            </Notice>
          )}
          {notice && (
            <Notice
              dismissLabel={t('clean.dismiss')}
              onDismiss={actions.dismissNotice}
              actionLabel={notice.kind === 'cleaned' ? t('clean.undo') : undefined}
              onAction={notice.kind === 'cleaned' ? () => void actions.undoClean() : undefined}
            >
              {notice.kind === 'cleaned'
                ? t('clean.done', { score: scoreText(notice.score, locale) })
                : notice.kind === 'undone'
                  ? t('clean.undone')
                  : t('settings.deleted')}
            </Notice>
          )}
          <Outlet />
        </main>
        <SiteFooter
          label={t('footer.label')}
          items={FOOTER.map((n) => ({ to: n.to, label: t(n.key) }))}
          Link={AppLink}
          note={t('footer.privacy')}
        />
        <ScrollRestoration />
        <DateOrderSheet />
        {sheet === 'send' && <WhatWeSendSheet onClose={() => setSheet(null)} />}
        {sheet === 'settings' && (
          <SettingsSheet onClose={() => setSheet(null)} onOpenSend={() => setSheet('send')} />
        )}
        {sheet === 'recipe' && <RecipeSheet onClose={() => setSheet(null)} />}
      </div>
    </ShellContext>
  );
}

export function createAppRouter() {
  return createBrowserRouter([
    { path: '/', Component: Shell, HydrateFallback: Loading, children: routes },
  ]);
}
