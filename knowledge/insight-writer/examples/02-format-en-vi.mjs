// Format the facts behind an insight for en-US and vi-VN with Intl (never by the model).
// Run: node knowledge/insight-writer/examples/02-format-en-vi.mjs   (Node ships full ICU; the same results were seen in Chromium by
// knowledge/qa-engineer/examples/02.)
import assert from 'node:assert/strict';

export const fmt = {
  number: (v, l) => new Intl.NumberFormat(l, { maximumFractionDigits: 3 }).format(v),
  vnd: (v, l) => new Intl.NumberFormat(l, { style: 'currency', currency: 'VND' }).format(v),
  pct: (v, l, dp = 1) => new Intl.NumberFormat(l, { style: 'percent', maximumFractionDigits: dp }).format(v),
  change: (v, l) => new Intl.NumberFormat(l, { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' }).format(v),
  compact: (v, l) => new Intl.NumberFormat(l, { notation: 'compact' }).format(v),
  // A data period: first day of the month in UTC, formatted in UTC (no midnight off-by-one).
  month: (y, m, l) => new Intl.DateTimeFormat(l, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(y, m - 1, 1)),
};
const both = (f, ...a) => ({ en: f(...a, 'en-US'), vi: f(...a, 'vi-VN') });
const nb = (s) => s.replace(/ | /g, ' ');   // ICU uses no-break spaces; compare with plain ones

const got = {
  number: both((v, l) => fmt.number(v, l), 1234567.891),
  vnd: both((v, l) => fmt.vnd(v, l), 2690000),
  pct: both((v, l) => fmt.pct(v, l), 0.125),
  change: both((v, l) => fmt.change(v, l), 0.034),
  drop: both((v, l) => fmt.change(v, l), -0.034),
  zero: both((v, l) => fmt.change(v, l), 0),
  month: both((y, m, l) => fmt.month(y, m, l), 2026, 11),
};
const expected = {
  number: { en: '1,234,567.891', vi: '1.234.567,891' },
  vnd: { en: '₫2,690,000', vi: '2.690.000 ₫' },        // VND has 0 minor units: no decimals
  pct: { en: '12.5%', vi: '12,5%' },
  change: { en: '+3.4%', vi: '+3,4%' },
  drop: { en: '-3.4%', vi: '-3,4%' },
  zero: { en: '0%', vi: '0%' },
  month: { en: 'November 2026', vi: 'tháng 11 năm 2026' },
};
for (const k of Object.keys(expected)) for (const l of ['en', 'vi'])
  assert.equal(nb(got[k][l]), expected[k][l], `${k}.${l}`);

// Rounding agrees with DuckDB round() (half away from zero) at the default roundingMode "halfExpand".
assert.equal(fmt.pct(0.12345, 'en-US', 2), '12.35%');
assert.equal(fmt.number(2.0005, 'en-US'), '2.001');
// Compact is for KPI cards only; the insight text uses full numbers so it matches "Show your work".
console.log('compact (KPI cards):', both((v, l) => fmt.compact(v, l), 2690000));
// Plurals: English needs them, Vietnamese doesn't.
assert.equal(new Intl.PluralRules('en-US').select(1), 'one');
assert.equal(new Intl.PluralRules('vi-VN').select(1), 'other');
console.log('PASS: en-US and vi-VN formats match docs/intl-number-date-formatting.md');
