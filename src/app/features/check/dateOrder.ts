// Day/month order helpers (docs/ux/01): which reading each value has, the span each reading would give and a default.
// Pure and deterministic: dates and spans are computed here, never written by an LLM. Values are the user's own text and
// stay on this device.
export type Order = 'dmy' | 'mdy';

const NUMERIC = /^\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\s*$/;
const ISO = /^\s*(\d{4})-(\d{2})-(\d{2})/;

export interface Ymd {
  y: number;
  m: number;
  d: number;
}

export function numericParts(v: string): { a: number; b: number; y: number } | null {
  const m = NUMERIC.exec(v);
  return m ? { a: Number(m[1]), b: Number(m[2]), y: Number(m[3]) } : null;
}

const valid = (y: number, m: number, d: number): boolean => {
  if (m < 1 || m > 12 || d < 1) return false;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= last;
};

/** The date a numeric value reads as under `order`, or null when that reading is impossible (month 13...). */
export function readAs(v: string, order: Order): Ymd | null {
  const p = numericParts(v);
  if (!p) return null;
  const [d, m] = order === 'dmy' ? [p.a, p.b] : [p.b, p.a];
  return valid(p.y, m, d) ? { y: p.y, m, d } : null;
}

/** Ambiguous: both parts 1 to 12 and different from each other (equal parts read the same either way). */
export const isAmbiguous = (v: string): boolean => {
  const p = numericParts(v);
  return !!p && p.a >= 1 && p.a <= 12 && p.b >= 1 && p.b <= 12 && p.a !== p.b;
};

/** A date that is not an ambiguous number: ISO, or text like "Nov 4 2026". Null when it cannot be read. */
export function unambiguousDate(v: string): Ymd | null {
  const iso = ISO.exec(v);
  if (iso) {
    const ymd = { y: Number(iso[1]), m: Number(iso[2]), d: Number(iso[3]) };
    return valid(ymd.y, ymd.m, ymd.d) ? ymd : null;
  }
  if (numericParts(v)) return null;
  const t = Date.parse(`${v} UTC`);
  if (!Number.isFinite(t)) return null;
  const dt = new Date(t);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

const key = (x: Ymd) => x.y * 10000 + x.m * 100 + x.d;
export const toDate = (x: Ymd) => new Date(Date.UTC(x.y, x.m - 1, x.d));

export interface Span {
  start: Ymd;
  end: Ymd;
  /** Numeric values that cannot be read in this order (they would be left empty). */
  misfit: number;
}

export interface Analysis {
  examples: string[];
  neighbours: string[];
  spans: Record<Order, Span | null>;
  /** The column holds proof of both orders: Mise cannot tell which rows are which. */
  mixed: boolean;
  suggestion:
    | { order: Order; reason: 'neighbours'; month: Ymd }
    | { order: Order; reason: 'span' | 'locale' }
    | null;
  rowsSeen: number;
}

function span(values: readonly string[], order: Order, extra: readonly Ymd[]): Span | null {
  const dates: Ymd[] = [...extra];
  let misfit = 0;
  for (const v of values) {
    const r = readAs(v, order);
    if (r) dates.push(r);
    else misfit += 1;
  }
  if (dates.length === 0) return null;
  dates.sort((a, b) => key(a) - key(b));
  return { start: dates[0] as Ymd, end: dates[dates.length - 1] as Ymd, misfit };
}

const days = (s: Span) => (toDate(s.end).getTime() - toDate(s.start).getTime()) / 86_400_000 + 1;

/** `localeOrder`: what the person's language usually writes (vi and en-GB: day first; en-US: month first). */
export function localeOrder(appLocale: 'en' | 'vi', browserLanguage = ''): Order {
  if (appLocale === 'vi') return 'dmy';
  return /^en-US$/i.test(browserLanguage) ||
    browserLanguage === '' ||
    browserLanguage.toLowerCase() === 'en'
    ? 'mdy'
    : 'dmy';
}

export function analyse(
  values: readonly (string | number | boolean | null)[],
  appLocale: 'en' | 'vi',
  browserLanguage = '',
): Analysis {
  const texts = values.filter((v): v is string => typeof v === 'string' && v.trim() !== '');
  const numeric = texts.filter((v) => numericParts(v));
  const ambiguous = [...new Set(texts.filter(isAmbiguous))];
  const others: Ymd[] = [];
  const neighbourText: string[] = [];
  for (const v of texts) {
    if (numericParts(v)) continue;
    const d = unambiguousDate(v);
    if (d) {
      others.push(d);
      if (!neighbourText.includes(v.trim())) neighbourText.push(v.trim());
    }
  }

  // Up to three examples that look different: the first, the smallest first part, the largest first part.
  const byFirst = [...ambiguous].sort(
    (x, y) => (numericParts(x)?.a ?? 0) - (numericParts(y)?.a ?? 0),
  );
  const examples = [
    ...new Set(
      [ambiguous[0], byFirst[0], byFirst[byFirst.length - 1]].filter((x): x is string => !!x),
    ),
  ];

  const dayProof = numeric.some((v) => (numericParts(v)?.a ?? 0) > 12);
  const monthProof = numeric.some((v) => (numericParts(v)?.b ?? 0) > 12);
  const mixed = dayProof && monthProof;

  // Proven values read the same way whatever the answer, so only they are added to both spans as fixed points.
  const spans = {
    dmy: span(numeric, 'dmy', others),
    mdy: span(numeric, 'mdy', others),
  };

  let suggestion: Analysis['suggestion'] = null;
  if (!mixed && ambiguous.length > 0) {
    const months = new Set(others.map((o) => o.y * 100 + o.m));
    const fits = (order: Order) =>
      ambiguous.every((v) => {
        const r = readAs(v, order);
        return r !== null && months.has(r.y * 100 + r.m);
      });
    if (months.size > 0 && fits('dmy') !== fits('mdy')) {
      const order: Order = fits('dmy') ? 'dmy' : 'mdy';
      const r = readAs(ambiguous[0] as string, order) as Ymd;
      suggestion = { order, reason: 'neighbours', month: r };
    } else if (spans.dmy && spans.mdy) {
      const a = days(spans.dmy);
      const b = days(spans.mdy);
      if (a * 3 <= b) suggestion = { order: 'dmy', reason: 'span' };
      else if (b * 3 <= a) suggestion = { order: 'mdy', reason: 'span' };
    }
    suggestion ??= { order: localeOrder(appLocale, browserLanguage), reason: 'locale' };
  }
  return {
    examples,
    neighbours: neighbourText.slice(0, 3),
    spans,
    mixed,
    suggestion,
    rowsSeen: values.length,
  };
}
