// The insight copy (src/locales/{en,vi}/insights.json) with a tiny `{name}` filler. Sentence templates use `{{name}}`.
import en from '../../locales/en/insights.json';
import vi from '../../locales/vi/insights.json';

export type Lang = 'en' | 'vi';
export type InsightKey = keyof typeof en;
export const INSIGHT_DICT: Record<Lang, Record<InsightKey, string>> = { en, vi };

/** A UI string with `{name}` parameters. Missing keys fall back to English, then to the key. */
export function msg(lang: Lang, key: InsightKey, params?: Record<string, string | number>): string {
  const raw = INSIGHT_DICT[lang][key] ?? INSIGHT_DICT.en[key] ?? key;
  return params
    ? raw.replace(/\{(\w+)\}/g, (m, n: string) => (n in params ? String(params[n]) : m))
    : raw;
}
