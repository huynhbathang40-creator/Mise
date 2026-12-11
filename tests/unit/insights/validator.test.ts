// The digit/placeholder validator and the template fallback (docs/05 step 4, D4): the model may phrase, never count.
import { describe, expect, it } from 'vitest';
import type { InsightFact, InsightPayload, InsightReply } from '../../../src/contracts/insight.ts';
import { insightReplyFor } from '../../../src/contracts/insight.ts';
import { buildInsightPayload } from '../../../src/insights/payload/index.ts';
import { resolveInsights, validateSentence } from '../../../src/insights/validator/index.ts';

const share: InsightFact = {
  id: 'i1',
  kind: 'top_category_share',
  columns: ['Region', 'Amount'],
  grain: null,
  values: {
    top: { t: 'label', value: 'North', column: 'Region', rows: 40 },
    share: { t: 'number', value: 0.425, fmt: 'percent' },
  },
  sql: 'SELECT 1',
  effect: 0.4,
};
const chg: InsightFact = {
  id: 'i2',
  kind: 'period_change',
  columns: ['Amount', 'Order Date'],
  grain: 'month',
  values: {
    value: { t: 'number', value: 125430.5, fmt: 'number' },
    prev_value: { t: 'number', value: 111200, fmt: 'number' },
    change: { t: 'number', value: 0.128, fmt: 'percent' },
    period: { t: 'period', value: '2026-11' },
    prev_period: { t: 'period', value: '2026-10' },
    direction: { t: 'direction', value: 'up' },
  },
  sql: 'SELECT 2',
  effect: 0.1,
};
const schema = [
  { name: 'Region', semantic_type: 'category' as const },
  { name: 'Amount', semantic_type: 'measure' as const },
  { name: 'Order Date', semantic_type: 'date' as const },
];

const built = (alias = false) => {
  const r = buildInsightPayload([share, chg], schema, { alias });
  if (!r.ok) throw new Error(r.reason);
  return r;
};
const pf = (f: InsightFact) =>
  built().payload.facts.find((x) => x.id === f.id) as InsightPayload['facts'][number];

describe('validateSentence', () => {
  const ok = (s: string, f = share) => validateSentence(s, pf(f), ['Region', 'Amount']);

  it('accepts a rephrased sentence that keeps every required placeholder once', () => {
    expect(ok('The largest share, {{share}}, comes from {{top}}.')).toEqual([]);
    expect(ok('{{top}} dẫn đầu với {{share}} tổng.')).toEqual([]);
    expect(ok('{{top}} không đổi so với năm trước, vẫn chiếm {{share}}.')).toEqual([]); // "không" and "năm" are not numbers
    expect(ok('{{top}} có một khách hàng lớn chiếm {{share}}.')).toEqual([]);
  });

  it.each([
    ['North brings in 42.5% of revenue, {{top}} {{share}}.', 'digit'],
    ['{{top}} brings in almost half of it, {{share}}.', 'spelled_number'],
    ['{{top}} chiếm {{share}}, gấp đôi miền Nam.', 'spelled_number'],
    ['{{top}} brings in {{share}} percent.', 'spelled_number'],
    ['{{top}} brings in {{share}} of revenue (٤٢%).', 'digit'],
    ['{{top}} brings in {{share}} of revenue ４２.', 'digit'],
    ['{{top}} leads.', 'missing_placeholder'],
    ['{{top}} brings in {{share}}, ahead of {{rival}}.', 'unknown_placeholder'],
    ['{{top}} brings in {{share}} and {{share}}.', 'repeated_placeholder'],
    ['{{top}} brings in {{share}} <b>of</b> it.', 'markup'],
    ['See https://example.com: {{top}} {{share}}.', 'markup'],
    ['{{top}1}} brings in {{share}}.', 'digit'],
    ['', 'empty'],
    [`{{top}} ${'word '.repeat(50)}{{share}}`, 'too_long'],
  ])('rejects %j (%s)', (s, why) => {
    expect(ok(s)).toContain(why);
  });

  it('a column called Quarter is a name, not a number, but a digit in it is still a digit', () => {
    const f = pf(share);
    expect(validateSentence('Quarter: {{top}} brings in {{share}}.', f, ['Quarter'])).toEqual([]);
    expect(validateSentence('Quarter: {{top}} brings in {{share}}.', f, [])).toContain(
      'spelled_number',
    );
    expect(validateSentence('Revenue 2026: {{top}} {{share}}.', f, ['Revenue 2026'])).toContain(
      'digit',
    );
  });

  it('optional placeholders may be left out but not repeated', () => {
    const f = pf(chg);
    expect(validateSentence('{{change}} in {{period}}.', f, [])).toEqual([]);
    expect(validateSentence('{{change}} in {{period}}, {{value}} and {{value}}.', f, [])).toContain(
      'repeated_placeholder',
    );
    expect(validateSentence('{{change}} in {{period}}.', pf(chg), [])).not.toContain(
      'missing_placeholder',
    );
    expect(validateSentence('{{period}} only.', f, [])).toContain('missing_placeholder');
  });
});

describe('resolveInsights', () => {
  const reply = (en1: string, vi1: string): InsightReply => ({
    insights: [
      { id: 'i1', en: en1, vi: vi1 },
      { id: 'i2', en: '{{change}} in {{period}}.', vi: '{{change}} trong {{period}}.' },
    ],
  });
  const ctx = (alias = false) => {
    const b = built(alias);
    return { payload: b.payload, aliasMap: b.aliasMap };
  };

  it('uses the AI sentences when valid and fills them with code-formatted numbers', () => {
    const out = resolveInsights(
      [share, chg],
      reply(
        'The largest share, {{share}}, comes from {{top}}.',
        '{{top}} dẫn đầu với {{share}} tổng.',
      ),
      ctx(),
    );
    expect(out[0]?.source).toBe('ai');
    expect(out[0]?.text.en).toBe('The largest share, 42.5%, comes from North.');
    expect(out[0]?.text.vi).toBe('North dẫn đầu với 42,5% tổng.');
    expect(out[1]?.text.en).toBe('12.8% in November 2026.');
    expect(out[1]?.text.vi).toBe('12,8% trong tháng 11 năm 2026.');
    expect(out.map((o) => o.sql)).toEqual(['SELECT 1', 'SELECT 2']);
  });

  it('falls back to the template for a fact when one language fails, and says why (codes only)', () => {
    const out = resolveInsights(
      [share, chg],
      reply('North brings in 42.5%. {{top}} {{share}}', '{{top}} dẫn đầu với {{share}} tổng.'),
      ctx(),
    );
    expect(out[0]?.source).toBe('template');
    expect(out[0]?.rejected).toEqual(['digit']);
    expect(out[0]?.text.en).toBe(
      'North is the largest group in Region, with 42.5% of total Amount.',
    );
    expect(out[0]?.text.vi).toBe('North là nhóm lớn nhất trong Region, chiếm 42,5% tổng Amount.');
    expect(out[1]?.source).toBe('ai'); // the other fact is not affected
  });

  it('uses templates for everything with no reply, with a fallback reply, or with AI off (no payload)', () => {
    for (const r of [null, { fallback: true } as const])
      for (const c of [ctx(), { payload: null, aliasMap: {} }]) {
        const out = resolveInsights([share, chg], r, c);
        expect(out.every((o) => o.source === 'template')).toBe(true);
      }
  });

  it('ignores an AI sentence for a fact that was not sent', () => {
    const out = resolveInsights([share, chg], reply('x {{top}} {{share}}', 'y {{top}} {{share}}'), {
      payload: { ...ctx().payload, facts: ctx().payload.facts.filter((f) => f.id === 'i2') },
      aliasMap: {},
    });
    expect(out[0]?.source).toBe('template');
  });

  it('puts real column names back when the payload was aliased', () => {
    const c = ctx(true);
    const out = resolveInsights(
      [share, chg],
      reply('{{top}} leads {{share}} of Column B.', '{{top}} dẫn đầu, {{share}} của Column B.'),
      c,
    );
    expect(out[0]?.text.en).toBe('North leads 42.5% of Amount.');
    expect(out[0]?.text.vi).toBe('North dẫn đầu, 42,5% của Amount.');
  });

  it('a reply that passes the contract schema for the payload also passes the validator', () => {
    const r = reply('{{top}} is first with {{share}}.', '{{top}} đứng đầu với {{share}}.');
    expect(insightReplyFor(ctx().payload).safeParse(r).success).toBe(true);
  });
});
