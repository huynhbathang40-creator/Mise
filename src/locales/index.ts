// Small typed i18n (no library). Keys are flat, area-prefixed: "nav.home".
// To add an area: drop en/<area>.json + vi/<area>.json and spread them below (orchestrator task: this file is frontend-owned).
import { useSyncExternalStore } from 'react';
import enAccount from './en/account.json';
import enApp from './en/app.json';
import enCommon from './en/common.json';
import enDashboard from './en/dashboard.json';
import enInsights from './en/insights.json';
import enSamples from './en/samples.json';
import viAccount from './vi/account.json';
import viApp from './vi/app.json';
import viCommon from './vi/common.json';
import viDashboard from './vi/dashboard.json';
import viInsights from './vi/insights.json';
import viSamples from './vi/samples.json';

export type Locale = 'en' | 'vi';
export const LOCALES: readonly Locale[] = ['en', 'vi'];

// Areas: common (shell), app (screens), account, dashboard, insights, samples. Keys are unique across areas
// (the locales test checks it); each area keeps its own JSON so its owner edits one file.
const en = { ...enCommon, ...enApp, ...enAccount, ...enDashboard, ...enInsights, ...enSamples };
const vi: Record<keyof typeof en, string> = {
  ...viCommon,
  ...viApp,
  ...viAccount,
  ...viDashboard,
  ...viInsights,
  ...viSamples,
};
export type MessageKey = keyof typeof en;

const messages: Record<Locale, Record<MessageKey, string>> = { en, vi };
const STORAGE_KEY = 'mise.lang';

export function detectLocale(
  saved: string | null | undefined,
  languages: readonly string[] = [],
): Locale {
  if (saved === 'en' || saved === 'vi') return saved;
  for (const l of languages) {
    const base = l.toLowerCase().split('-')[0];
    if (base === 'vi') return 'vi';
    if (base === 'en') return 'en';
  }
  return 'en';
}

function readSaved(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

let current: Locale = detectLocale(
  readSaved(),
  typeof navigator === 'undefined' ? [] : navigator.languages,
);
const listeners = new Set<() => void>();

function applyDocumentLang(): void {
  if (typeof document !== 'undefined') document.documentElement.lang = current;
}
applyDocumentLang();

export function getLocale(): Locale {
  return current;
}

export function setLocale(next: Locale): void {
  if (next === current) return;
  current = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* storage unavailable: the choice lasts for this session only */
  }
  applyDocumentLang();
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export type Params = Record<string, string | number>;

export function translate(locale: Locale, key: MessageKey, params?: Params): string {
  const raw = messages[locale][key] ?? messages.en[key] ?? key;
  if (!params) return raw;
  return raw.replace(/\{(\w+)\}/g, (m, name: string) =>
    name in params ? String(params[name]) : m,
  );
}

export function t(key: MessageKey, params?: Params): string {
  return translate(current, key, params);
}

/** React hook: re-renders on language change. */
export function useLocale(): { locale: Locale; t: typeof t; setLocale: typeof setLocale } {
  const locale = useSyncExternalStore(subscribe, getLocale, getLocale);
  return { locale, t: (key, params) => translate(locale, key, params), setLocale };
}

export function formatNumber(
  value: number,
  locale: Locale = current,
  opts?: Intl.NumberFormatOptions,
): string {
  return new Intl.NumberFormat(locale === 'vi' ? 'vi-VN' : 'en-US', opts).format(value);
}
