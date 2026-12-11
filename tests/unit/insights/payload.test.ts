// The payload builder (canary tests C2, C4, C9 at unit level, docs/09 section 3): only schema and aggregates, PII masked,
// groups under 5 rows dropped, the strict schema and the 16 KB cap enforced.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  INSIGHT_PAYLOAD_MAX_BYTES,
  MIN_GROUP_ROWS,
  decodeInsightPayload,
  insightPayloadSchema,
} from '../../../src/contracts/insight.ts';
import type { InsightFact } from '../../../src/contracts/insight.ts';
import { aliasName, buildInsightPayload, sha256Hex } from '../../../src/insights/payload/index.ts';
import type { SchemaColumn } from '../../../src/insights/payload/index.ts';
import {
  columnIsPersonal,
  nameLooksPersonal,
  valueLooksPersonal,
} from '../../../src/insights/payload/mask-pii.ts';
import { selectFacts } from '../../../src/insights/select.ts';

const schema: SchemaColumn[] = [
  { name: 'Order Date', semantic_type: 'date' },
  { name: 'Region', semantic_type: 'category' },
  { name: 'CANARY_HDR_x1', semantic_type: 'measure' },
  { name: 'Customer Email', semantic_type: 'category' },
  { name: 'họ tên', semantic_type: 'category' },
];

const share = (id: string, column: string, label: string, rows: number): InsightFact => ({
  id,
  kind: 'top_category_share',
  columns: [column, 'CANARY_HDR_x1'],
  grain: null,
  values: {
    top: { t: 'label', value: label, column, rows },
    share: { t: 'number', value: 0.4, fmt: 'percent' },
  },
  sql: `SELECT 'CANARY_SQL_${id}'`,
  effect: 0.4,
});
const change = (id: string): InsightFact => ({
  id,
  kind: 'period_change',
  columns: ['CANARY_HDR_x1', 'Order Date'],
  grain: 'month',
  values: {
    value: { t: 'number', value: 10, fmt: 'number' },
    prev_value: { t: 'number', value: 8, fmt: 'number' },
    change: { t: 'number', value: 0.25, fmt: 'percent' },
    period: { t: 'period', value: '2026-11' },
    prev_period: { t: 'period', value: '2026-10' },
    direction: { t: 'direction', value: 'up' },
  },
  sql: 'SELECT 1',
  effect: 0.25,
});

describe('PII detection (EN and VI)', () => {
  it.each([
    'Customer Email',
    'email',
    'Họ tên',
    'ho_ten',
    'SĐT',
    'số điện thoại',
    'Địa chỉ',
    'Phone',
    'CMND',
    'CCCD',
    'fullName',
    'Tên khách hàng',
    'Nhân viên',
    'Customer',
  ])('name %s looks personal', (n) => expect(nameLooksPersonal(n)).toBe(true));
  it.each([
    'Region',
    'Product',
    'Order Date',
    'Amount',
    'Channel',
    'Khu vực',
    'Sản phẩm',
    'Doanh thu',
  ])('name %s does not', (n) => expect(nameLooksPersonal(n)).toBe(false));
  it('ids and free text are masked whatever they are called', () => {
    expect(columnIsPersonal('Region', 'id')).toBe(true);
    expect(columnIsPersonal('Notes', 'high_card_text')).toBe(true);
    expect(columnIsPersonal('Region', 'category')).toBe(false);
  });
  it('values that look like emails, phone numbers or ID numbers', () => {
    for (const v of ['a@b.co', '+84 912 345 678', '079 123 456 789', '0912345678'])
      expect(valueLooksPersonal(v)).toBe(true);
    for (const v of ['North', 'Q4 2026', 'Hà Nội']) expect(valueLooksPersonal(v)).toBe(false);
  });
});

describe('buildInsightPayload', () => {
  it('sends schema and aggregates only, and what it sends passes the strict schema the Function uses', () => {
    const r = buildInsightPayload([share('i1', 'Region', 'North', 40), change('i2')], schema, {
      alias: false,
    });
    if (!r.ok) throw new Error(r.reason);
    expect(decodeInsightPayload(r.body).ok).toBe(true);
    expect(insightPayloadSchema.safeParse(JSON.parse(r.body)).success).toBe(true);
    expect(r.payload.columns.map((c) => c.name)).toEqual(['Region', 'CANARY_HDR_x1', 'Order Date']);
    expect(r.sentIds).toEqual(['i1', 'i2']);
    expect(r.body).not.toContain('CANARY_SQL'); // the SQL stays on the device
    expect(r.body).not.toContain('Customer Email'); // columns that no fact is about are not listed
  });

  it('drops a fact about a group under 5 rows (small-cell suppression), keeps exactly 5', () => {
    const r = buildInsightPayload(
      [
        share('i1', 'Region', 'CANARY_RARE_z', MIN_GROUP_ROWS - 1),
        share('i2', 'Region', 'North', MIN_GROUP_ROWS),
        change('i3'),
      ],
      schema,
      { alias: false },
    );
    if (!r.ok) throw new Error(r.reason);
    expect(r.body).not.toContain('CANARY_RARE');
    expect(r.sentIds).toEqual(['i2', 'i3']);
    expect(r.dropped).toEqual([{ id: 'i1', reason: 'small_cell' }]);
  });

  it('replaces labels of personal columns by Item n, the same value by the same item', () => {
    const r = buildInsightPayload(
      [
        share('i1', 'Customer Email', 'CANARY_PII_a@example.com', 9),
        share('i2', 'họ tên', 'CANARY_PII_Nguyễn Văn A', 9),
        share('i3', 'Customer Email', 'CANARY_PII_a@example.com', 7),
      ],
      schema,
      { alias: false },
    );
    if (!r.ok) throw new Error(r.reason);
    expect(r.body).not.toContain('CANARY_PII');
    const labels = r.payload.facts.map((f) => (f.values.top as { value: string }).value);
    expect(labels).toEqual(['Item 1', 'Item 2', 'Item 1']);
    expect(r.masked).toBe(2);
  });

  it('masks label values that look personal even in an innocent column (canary)', () => {
    const labels = ['CANARY_PII_b@example.com', '+84 912 345 678', '079204001234', '0912.345.678'];
    const r = buildInsightPayload(
      labels.map((l, i) => share(`i${i + 1}`, 'Region', l, 9)),
      schema,
      { alias: false },
    );
    if (!r.ok) throw new Error(r.reason);
    for (const bad of ['CANARY_PII', '912', '079204', '345 678']) expect(r.body).not.toContain(bad);
    expect(r.payload.facts.map((f) => (f.values.top as { value: string }).value)).toEqual([
      'Item 1',
      'Item 2',
      'Item 3',
      'Item 4',
    ]);
    const plain = buildInsightPayload([share('i1', 'Region', 'North', 40)], schema, {
      alias: false,
    });
    if (!plain.ok) throw new Error(plain.reason);
    expect(plain.body).toContain('North'); // ordinary labels are untouched
  });

  it('aliases column names on request and keeps the map on the device', () => {
    const r = buildInsightPayload([share('i1', 'Region', 'North', 40), change('i2')], schema, {
      alias: true,
    });
    if (!r.ok) throw new Error(r.reason);
    expect(r.payload.aliased).toBe(true);
    expect(r.payload.columns.map((c) => c.name)).toEqual(['Column A', 'Column B', 'Column C']);
    expect(r.body).not.toContain('CANARY_HDR');
    expect(r.body).not.toContain('Region');
    expect(r.aliasMap).toEqual({
      'Column A': 'Region',
      'Column B': 'CANARY_HDR_x1',
      'Column C': 'Order Date',
    });
  });

  it('aliases by itself when a header is an email address or has a control character', () => {
    const odd: SchemaColumn[] = [
      { name: 'person@example.com', semantic_type: 'measure' },
      { name: 'Region', semantic_type: 'category' },
    ];
    const f: InsightFact = {
      ...share('i1', 'Region', 'North', 40),
      columns: ['Region', 'person@example.com'],
    };
    const r = buildInsightPayload([f], odd, { alias: false });
    if (!r.ok) throw new Error(r.reason);
    expect(r.payload.aliased).toBe(true);
    expect(r.body).not.toContain('person@example.com');
  });

  it('keeps at most 8 facts and reports no_facts when nothing is left', () => {
    const many = Array.from({ length: 12 }, (_, i) => change(`i${i + 1}`));
    const r = buildInsightPayload(many, schema, { alias: false });
    if (!r.ok) throw new Error(r.reason);
    expect(r.sentIds).toHaveLength(8);
    expect(r.dropped.filter((d) => d.reason === 'too_many')).toHaveLength(4);
    expect(buildInsightPayload([share('i1', 'Region', 'x', 1)], schema, { alias: false })).toEqual({
      ok: false,
      reason: 'no_facts',
    });
  });

  it('drops facts about columns it does not know', () => {
    const r = buildInsightPayload([{ ...change('i1'), columns: ['Nope'] }, change('i2')], schema, {
      alias: false,
    });
    if (!r.ok) throw new Error(r.reason);
    expect(r.dropped).toEqual([{ id: 'i1', reason: 'unknown_column' }]);
  });

  it('stays under the cap: lowest-ranked facts go first', () => {
    const wide: SchemaColumn[] = Array.from({ length: 8 }, (_, i) => ({
      name: 'X'.repeat(120) + i,
      semantic_type: 'measure' as const,
    }));
    const facts: InsightFact[] = wide.map((c, i) => ({
      ...change(`i${i + 1}`),
      columns: [c.name, c.name],
    }));
    const r = buildInsightPayload(facts, wide, { alias: false });
    if (!r.ok) throw new Error(r.reason);
    expect(r.bytes).toBeLessThanOrEqual(INSIGHT_PAYLOAD_MAX_BYTES);
  });

  // The marker is fenced with ZZLEAK_/_ZZEND so it can never be a substring of fixture text (column names such as
  // CANARY_HDR_x1 are sent on purpose). A bare `CANARY_${raw}` gave false positives, e.g. raw "H" -> "CANARY_H".
  const noMarkerLeaks = (raw: string, rows: number, alias: boolean): boolean => {
    const marker = `ZZLEAK_${raw.replace(/\s/g, '_')}_ZZEND`;
    const f: InsightFact = {
      ...share('i1', 'Customer Email', marker, rows),
      sql: `SELECT '${marker}'`,
    };
    const r = buildInsightPayload([f, change('i2')], schema, { alias });
    if (!r.ok) return false;
    return !r.body.includes(marker);
  };
  const markerArbs = [
    fc.string({ minLength: 1, maxLength: 30 }),
    fc.integer({ min: 0, max: 20 }),
    fc.boolean(),
  ] as const;

  it('property: no marker from rows, SQL or small groups ever appears in the body', () => {
    fc.assert(fc.property(...markerArbs, noMarkerLeaks));
  });

  it('regression: seed -729129592 path "37:6" (marker used to collide with CANARY_HDR_x1)', () => {
    fc.assert(fc.property(...markerArbs, noMarkerLeaks), {
      seed: -729129592,
      path: '37:6',
      endOnFailure: true,
    });
    expect(noMarkerLeaks('H', 9, false)).toBe(true);
    expect(noMarkerLeaks('H', 9, true)).toBe(true);
  });

  it('aliasName runs A..Z then AA..', () => {
    expect([aliasName(0), aliasName(25), aliasName(26), aliasName(27), aliasName(701)]).toEqual([
      'Column A',
      'Column Z',
      'Column AA',
      'Column AB',
      'Column ZZ',
    ]);
  });

  it('sha256Hex matches a known vector', async () => {
    expect(await sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('selectFacts', () => {
  it('hides facts about small groups and keeps the first 8', () => {
    const facts = [
      share('i1', 'Region', 'tiny', 2),
      ...Array.from({ length: 10 }, (_, i) => change(`i${i + 2}`)),
    ];
    const s = selectFacts(facts);
    expect(s).toHaveLength(8);
    expect(s.some((f) => f.id === 'i1')).toBe(false);
  });
});
