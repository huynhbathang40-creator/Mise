// Number and date text for axes, tooltips and tables. `Intl` with the current locale (en-US / vi-VN); never hand-rolled.
import type { Grain } from '../contracts/dashboard.ts';

export type ChartLocale = 'en' | 'vi';
const tag = (l: ChartLocale) => (l === 'vi' ? 'vi-VN' : 'en-US');

export function formatNumber(
  n: number,
  locale: ChartLocale,
  opts?: Intl.NumberFormatOptions,
): string {
  return new Intl.NumberFormat(tag(locale), { maximumFractionDigits: 2, ...opts }).format(n);
}

/** Short form for axis ticks and bar labels (1.2K, 3,4 tr). */
export function formatCompact(n: number, locale: ChartLocale): string {
  return new Intl.NumberFormat(tag(locale), {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(n);
}

export function formatPercent(fraction: number, locale: ChartLocale): string {
  return new Intl.NumberFormat(tag(locale), { style: 'percent', maximumFractionDigits: 1 }).format(
    fraction,
  );
}

const parts = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } : null;
};

/** A bucket start (`YYYY-MM-DD`) as text for its grain: "Mar 2026", "Q1 2026", "2026", "12 Mar 2026". Time zone free (UTC). */
export function formatBucket(iso: string, grain: Grain, locale: ChartLocale): string {
  const p = parts(iso);
  if (!p) return iso;
  const date = new Date(Date.UTC(p.y, p.m - 1, p.d));
  const fmt = (o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(tag(locale), { timeZone: 'UTC', ...o }).format(date);
  switch (grain) {
    case 'year':
      return String(p.y);
    case 'quarter':
      return `Q${Math.floor((p.m - 1) / 3) + 1} ${p.y}`;
    case 'month':
      return fmt({ month: 'short', year: 'numeric' });
    default:
      return fmt({ day: 'numeric', month: 'short', year: 'numeric' });
  }
}

/** The inclusive ISO date range a bucket covers, for "click a point to filter to that period". */
export function bucketRange(iso: string, grain: Grain): { from: string; to: string } | null {
  const p = parts(iso);
  if (!p) return null;
  const start = Date.UTC(p.y, p.m - 1, p.d);
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  let end: number;
  switch (grain) {
    case 'day':
      end = start;
      break;
    case 'week':
      end = start + 6 * 86_400_000;
      break;
    case 'month':
      end = Date.UTC(p.y, p.m, 0);
      break;
    case 'quarter':
      end = Date.UTC(p.y, Math.floor((p.m - 1) / 3) * 3 + 3, 0);
      break;
    case 'year':
      end = Date.UTC(p.y, 12, 0);
      break;
  }
  return { from: day(start), to: day(end) };
}
