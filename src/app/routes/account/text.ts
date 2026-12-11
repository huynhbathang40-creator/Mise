// Account copy (src/locales/{en,vi}/account.json). Kept local until frontend-engineer registers the area in
// src/locales/index.ts; then this can become a thin wrapper over the shared t().
import enAccount from '../../../locales/en/account.json';
import viAccount from '../../../locales/vi/account.json';
import { useLocale, type Locale, type Params } from '../../../locales/index.ts';

export type AccountKey = keyof typeof enAccount;
const vi: Record<AccountKey, string> = viAccount;
const messages: Record<Locale, Record<AccountKey, string>> = { en: enAccount, vi };

export function accountText(locale: Locale, key: AccountKey, params?: Params): string {
  const raw = messages[locale][key] ?? messages.en[key] ?? key;
  if (!params) return raw;
  return raw.replace(/\{(\w+)\}/g, (m, name: string) =>
    name in params ? String(params[name]) : m,
  );
}

/** Hook: `a(key)` for account copy, `t(key)` for the shared common copy. Re-renders on language change. */
export function useAccountText() {
  const { locale, t } = useLocale();
  const a = (key: AccountKey, params?: Params) => accountText(locale, key, params);
  return { a, t, locale };
}
