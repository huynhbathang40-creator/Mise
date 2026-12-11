// Formatting of fact values with Intl (en-US, vi-VN). The model never writes a number; code does, here.
// Percent: one decimal. Numbers: at most two decimals (the SQL rounds to the same places). Months: first day in UTC.
import type { Grain } from '../../contracts/dashboard.ts';
import { msg } from './messages.ts';
import type { INSIGHT_DICT, Lang } from './messages.ts';

export const INTL: Record<Lang, string> = { en: 'en-US', vi: 'vi-VN' };

export type FormattableValue =
  | { t: 'number'; value: number; fmt: 'number' | 'integer' | 'percent' | 'currency' }
  | { t: 'period'; value: string }
  | { t: 'direction'; value: 'up' | 'down' | 'flat' }
  | { t: 'label'; value: string };

export function formatNumber(
  n: number,
  fmt: 'number' | 'integer' | 'percent' | 'currency',
  lang: Lang,
): string {
  const locale = INTL[lang];
  switch (fmt) {
    case 'percent':
      return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(
        n,
      );
    case 'integer':
      return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(n);
    default:
      return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(n);
  }
}

/** ISO period label (2026, 2026-Q4, 2026-W48, 2026-11, 2026-11-28) to words and numbers for one language. */
export function formatPeriod(label: string, lang: Lang): string {
  const locale = INTL[lang];
  let m = /^(\d{4})$/.exec(label);
  if (m) return msg(lang, 'insight.period.year', { year: m[1] as string });
  m = /^(\d{4})-Q([1-4])$/.exec(label);
  if (m)
    return msg(lang, 'insight.period.quarter', { year: m[1] as string, quarter: m[2] as string });
  m = /^(\d{4})-W(\d{2})$/.exec(label);
  if (m)
    return msg(lang, 'insight.period.week', { year: m[1] as string, week: String(Number(m[2])) });
  m = /^(\d{4})-(\d{2})$/.exec(label);
  if (m)
    return new Intl.DateTimeFormat(locale, {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(label);
  if (m) {
    const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const date =
      lang === 'vi'
        ? new Intl.DateTimeFormat(locale, {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            timeZone: 'UTC',
          }).format(at)
        : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(at);
    return msg(lang, 'insight.period.day', { date });
  }
  return label;
}

export function formatValue(v: FormattableValue, lang: Lang): string {
  switch (v.t) {
    case 'number':
      return formatNumber(v.value, v.fmt, lang);
    case 'period':
      return formatPeriod(v.value, lang);
    case 'direction':
      return msg(lang, `insight.dir.${v.value}` as keyof typeof INSIGHT_DICT.en);
    case 'label':
      return v.value;
  }
}

export const grainWord = (g: Grain | null, lang: Lang): string =>
  g === null ? '' : msg(lang, `insight.grain.${g}` as keyof typeof INSIGHT_DICT.en);
