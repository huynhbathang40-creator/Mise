// Dashboard copy (EN/VI). Drafted here as `src/locales/{en,vi}/dashboard.json`; frontend-engineer can spread these into
// `src/locales/index.ts` later and swap this lookup for the shared `t()` (same keys, same `{param}` syntax).
import { useSyncExternalStore } from 'react';
import { getLocale } from '../../../locales/index.ts';
import type { Locale } from '../../../locales/index.ts';
import en from '../../../locales/en/dashboard.json';
import vi from '../../../locales/vi/dashboard.json';

export type DashKey = keyof typeof en;
export type DashT = (key: DashKey, params?: Record<string, string | number>) => string;

const messages: Record<Locale, Record<DashKey, string>> = { en, vi };

export function dashTranslate(
  locale: Locale,
  key: DashKey,
  params?: Record<string, string | number>,
): string {
  const raw = messages[locale][key] ?? en[key] ?? key;
  return params
    ? raw.replace(/\{(\w+)\}/g, (m, n: string) => (n in params ? String(params[n]) : m))
    : raw;
}

export const makeT =
  (locale: Locale): DashT =>
  (key, params) =>
    dashTranslate(locale, key, params);

/** Re-renders on a language change (the shared locale module owns the state; it also keeps `<html lang>`). */
export function useDashT(): { t: DashT; locale: Locale } {
  const locale = useSyncExternalStore(
    (cb) => {
      // The locale module has no public subscribe; <html lang> changes with it, so watch that attribute.
      const mo = new MutationObserver(cb);
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
      return () => mo.disconnect();
    },
    getLocale,
    getLocale,
  );
  return { t: makeT(locale), locale };
}
