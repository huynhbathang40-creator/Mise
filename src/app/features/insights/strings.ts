// Insight copy lookup for components: `useInsightT()` gives `t(key, params)` in the current language and the language itself.
// The same dictionary is used by the template sentences in src/insights/templates.
import { useLocale } from '../../../locales/index.ts';
import { msg } from '../../../insights/templates/index.ts';
import type { InsightKey, Lang } from '../../../insights/templates/index.ts';

export type InsightT = (key: InsightKey, params?: Record<string, string | number>) => string;

export function useInsightT(): { t: InsightT; lang: Lang } {
  const { locale } = useLocale();
  const lang: Lang = locale === 'vi' ? 'vi' : 'en';
  return { t: (key, params) => msg(lang, key, params), lang };
}
