// Template sentences: both languages for every kind and variant, no digits, only known placeholders, short, natural output.
import { describe, expect, it } from 'vitest';
import { INSIGHT_KINDS } from '../../../src/contracts/insight.ts';
import type { InsightFact, InsightKind } from '../../../src/contracts/insight.ts';
import {
  INSIGHT_DICT,
  PLACEHOLDER_RULES,
  formatNumber,
  formatPeriod,
  renderTemplate,
  templateKey,
  templateText,
} from '../../../src/insights/templates/index.ts';
import type { Lang } from '../../../src/insights/templates/index.ts';
import { MAX_WORDS, SPELLED } from '../../../src/insights/validator/index.ts';
import { hasDigitOutsidePlaceholders, placeholdersIn } from '../../../src/contracts/insight.ts';

const nb = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');
const num = (value: number, fmt: 'number' | 'integer' | 'percent' = 'number') => ({
  t: 'number' as const,
  value,
  fmt,
});
const dir = (value: 'up' | 'down' | 'flat') => ({ t: 'direction' as const, value });
const per = (value: string) => ({ t: 'period' as const, value });

const fact = (kind: InsightKind, over: Partial<InsightFact> = {}): InsightFact => {
  const base: Record<InsightKind, InsightFact> = {
    top_category_share: {
      id: 'i1',
      kind,
      columns: ['Region', 'Amount'],
      grain: null,
      values: {
        top: { t: 'label', value: 'North', column: 'Region', rows: 40 },
        share: num(0.4252, 'percent'),
      },
      sql: 's',
      effect: 1,
    },
    concentration_top3: {
      id: 'i1',
      kind,
      columns: ['Region'],
      grain: null,
      values: {
        share: num(0.8, 'percent'),
        n_groups: num(12, 'integer'),
        top_n: num(3, 'integer'),
      },
      sql: 's',
      effect: 1,
    },
    period_change: {
      id: 'i1',
      kind,
      columns: ['Amount', 'Order Date'],
      grain: 'month',
      values: {
        value: num(125430.5),
        prev_value: num(111200),
        change: num(0.128, 'percent'),
        period: per('2026-11'),
        prev_period: per('2026-10'),
        direction: dir('up'),
      },
      sql: 's',
      effect: 1,
    },
    best_period: {
      id: 'i1',
      kind,
      columns: ['Amount', 'Order Date'],
      grain: 'quarter',
      values: { period: per('2026-Q4'), value: num(2690000) },
      sql: 's',
      effect: 1,
    },
    worst_period: {
      id: 'i1',
      kind,
      columns: ['Order Date'],
      grain: 'week',
      values: { period: per('2026-W07'), value: num(12, 'integer') },
      sql: 's',
      effect: 1,
    },
    trend_direction: {
      id: 'i1',
      kind,
      columns: ['Amount', 'Order Date'],
      grain: 'year',
      values: {
        direction: dir('down'),
        from_period: per('2022'),
        to_period: per('2026'),
        periods: num(5, 'integer'),
      },
      sql: 's',
      effect: 1,
    },
    outlier_count: {
      id: 'i1',
      kind,
      columns: ['Amount'],
      grain: null,
      values: { outliers: num(3, 'integer'), share: num(0.021, 'percent') },
      sql: 's',
      effect: 1,
    },
    data_quality: {
      id: 'i1',
      kind,
      columns: ['Amount'],
      grain: null,
      values: { score: num(86.1), issues: num(5, 'integer') },
      sql: 's',
      effect: 1,
    },
  };
  return { ...base[kind], ...over };
};

describe('template catalogue', () => {
  it('has the same keys in English and Vietnamese', () => {
    expect(Object.keys(INSIGHT_DICT.vi).sort()).toEqual(Object.keys(INSIGHT_DICT.en).sort());
  });

  const tplKeys = Object.keys(INSIGHT_DICT.en).filter((k) => k.startsWith('insight.tpl.'));
  const SUBJECT_WORDS = ['subject', 'subject_mid', 'category', 'column', 'grain'];

  it.each(tplKeys.flatMap((k) => (['en', 'vi'] as const).map((l) => [k, l] as const)))(
    '%s (%s): no digits, no number words, short, known placeholders, NFC',
    (key, lang) => {
      const text = INSIGHT_DICT[lang][key as keyof (typeof INSIGHT_DICT)['en']];
      expect(hasDigitOutsidePlaceholders(text), 'digit').toBe(false);
      expect(SPELLED.test(text.replace(/\{\{[a-z0-9_]+\}\}/g, ' ')), 'number word').toBe(false);
      expect(text.split(/\s+/).length).toBeLessThanOrEqual(MAX_WORDS);
      expect(text).toBe(text.normalize('NFC'));
      const kind = key.split('.')[2] as InsightKind;
      const allowed = new Set([...Object.keys(fact(kind).values), ...SUBJECT_WORDS]);
      for (const p of placeholdersIn(text))
        expect(allowed.has(p), `${key} uses {{${p}}}`).toBe(true);
      // Every required placeholder is in the template, so the template itself passes the model-output rules.
      for (const r of PLACEHOLDER_RULES[kind].required) expect(placeholdersIn(text)).toContain(r);
      // No placeholder twice.
      expect(new Set(placeholdersIn(text)).size).toBe(placeholdersIn(text).length);
    },
  );

  it('every kind has a template in both languages', () => {
    for (const kind of INSIGHT_KINDS) {
      expect(
        tplKeys.some((k) => k.startsWith(`insight.tpl.${kind}`)),
        kind,
      ).toBe(true);
      for (const l of ['en', 'vi'] as Lang[])
        expect(templateText(fact(kind), l).length).toBeGreaterThan(10);
    }
  });

  it('selects the variant by direction and by one or many', () => {
    expect(templateKey(fact('period_change'))).toBe('insight.tpl.period_change.up');
    expect(
      templateKey(
        fact('period_change', {
          values: { ...fact('period_change').values, direction: dir('flat') },
        }),
      ),
    ).toBe('insight.tpl.period_change.flat');
    expect(templateKey(fact('trend_direction'))).toBe('insight.tpl.trend_direction.down');
    expect(
      templateKey(
        fact('outlier_count', {
          values: { outliers: num(1, 'integer'), share: num(0.1, 'percent') },
        }),
      ),
    ).toBe('insight.tpl.outlier_count.one');
    expect(templateKey(fact('outlier_count'))).toBe('insight.tpl.outlier_count.other');
    expect(
      templateKey(fact('data_quality', { values: { score: num(90), issues: num(1, 'integer') } })),
    ).toBe('insight.tpl.data_quality.one');
  });
});

describe('rendered sentences (numbers formatted by Intl, nothing left unfilled)', () => {
  const cases: [InsightKind, string, string][] = [
    [
      'top_category_share',
      'North is the largest group in Region, with 42.5% of total Amount.',
      'North là nhóm lớn nhất trong Region, chiếm 42,5% tổng Amount.',
    ],
    [
      'concentration_top3',
      'The top 3 groups in Region make up 80% of the number of rows. There are 12 groups in all.',
      '3 nhóm lớn nhất trong Region chiếm 80% số dòng. Tổng cộng có 12 nhóm.',
    ],
    [
      'period_change',
      'Total Amount rose 12.8% in November 2026, to 125,430.5 from 111,200 in October 2026.',
      'Tổng Amount tăng 12,8% trong tháng 11 năm 2026, đạt 125.430,5 so với 111.200 trong tháng 10 năm 2026.',
    ],
    [
      'best_period',
      'Q4 2026 was the best quarter for total Amount, at 2,690,000.',
      'Quý 4 năm 2026 là quý cao nhất về tổng Amount, đạt 2.690.000.',
    ],
    [
      'worst_period',
      'Week 7 of 2026 was the weakest week for the number of rows, at 12.',
      'Tuần 7 năm 2026 là tuần thấp nhất về số dòng, chỉ đạt 12.',
    ],
    [
      'trend_direction',
      'Total Amount trended down from 2022 to 2026, over 5 periods.',
      'Tổng Amount có xu hướng giảm từ năm 2022 đến năm 2026, qua 5 kỳ.',
    ],
    [
      'outlier_count',
      'Amount has 3 unusual values, 2.1% of its values.',
      'Amount có 3 giá trị bất thường, chiếm 2,1% số giá trị.',
    ],
    [
      'data_quality',
      'The Health Score of this data is 86.1, with 5 kinds of issues still open. Read the insights with that in mind.',
      'Health Score của dữ liệu này là 86,1, còn 5 loại vấn đề chưa xử lý. Hãy đọc các nhận định với lưu ý đó.',
    ],
  ];
  it.each(cases)('%s', (kind, en, vi) => {
    // The count measure has no measure column: use it for concentration to cover "the number of rows".
    const f = fact(kind);
    expect(nb(renderTemplate(f, 'en'))).toBe(en);
    expect(nb(renderTemplate(f, 'vi'))).toBe(vi);
  });
  it('leaves no placeholder behind for any kind, variant or language', () => {
    for (const kind of INSIGHT_KINDS)
      for (const l of ['en', 'vi'] as Lang[])
        expect(renderTemplate(fact(kind), l)).not.toMatch(/\{\{|\}\}/);
  });
});

describe('number and period formats', () => {
  it('follows en-US and vi-VN', () => {
    expect(nb(formatNumber(1234567.891, 'number', 'en'))).toBe('1,234,567.89');
    expect(nb(formatNumber(1234567.891, 'number', 'vi'))).toBe('1.234.567,89');
    expect(formatNumber(0.125, 'percent', 'vi')).toBe('12,5%');
    expect(formatPeriod('2026-11', 'en')).toBe('November 2026');
    expect(formatPeriod('2026-11', 'vi')).toBe('tháng 11 năm 2026');
    expect(nb(formatPeriod('2026-11-05', 'vi'))).toBe('ngày 05/11/2026');
    expect(nb(formatPeriod('2026-11-05', 'en'))).toBe('Nov 5, 2026');
    expect(formatPeriod('weird', 'en')).toBe('weird');
  });
});
