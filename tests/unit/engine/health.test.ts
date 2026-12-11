// Health Score arithmetic without DuckDB (ADR 0006): the interview 02 counts, rounding, bands, properties.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ISSUE_IDS, healthScoreConfigSchema, type IssueId } from '../../../src/contracts/health-config.ts';
import { healthConfig } from '../../../src/engine/config/index.ts';
import raw from '../../../src/engine/config/health-score.json';
import {
  bandFor,
  computeHealth,
  isGeneratedHeader,
  isIdLike,
  nameTokens,
  roundHalfUp,
  severity,
  type HealthCounts,
} from '../../../src/engine/health/score.ts';

const counts = (c: Record<IssueId, [number, number]>): HealthCounts =>
  Object.fromEntries(ISSUE_IDS.map((id) => [id, { affected: c[id][0], denominator: c[id][1] }])) as HealthCounts;
const meta = { rows: 16, columns: 7, provisional: false };

const BEFORE = counts({
  missing_values: [3, 112],
  duplicate_rows: [2, 16],
  wrong_or_mixed_types: [1, 7],
  outliers: [1, 30],
  inconsistent_categories: [2, 3],
  structure: [0, 7],
});
const AFTER = counts({
  missing_values: [3, 98],
  duplicate_rows: [0, 14],
  wrong_or_mixed_types: [0, 7],
  outliers: [2, 26],
  inconsistent_categories: [0, 3],
  structure: [0, 7],
});

describe('config', () => {
  it('is valid, weights sum to 100, tokens are the docs list', () => {
    expect(healthScoreConfigSchema.safeParse(raw).success).toBe(true);
    expect(Object.values(healthConfig.weights).reduce((a, b) => a + b, 0)).toBe(100);
    expect(healthConfig.tokens.missing).toEqual(['', 'NA', 'N/A', 'null', '-', '#N/A']);
    expect(healthConfig.version).toBe(1);
  });
  it('rejects weights that do not sum to 100', () => {
    const bad = { ...raw, weights: { ...raw.weights, structure: 6 } };
    expect(healthScoreConfigSchema.safeParse(bad).success).toBe(false);
  });
});

describe('computeHealth (interview 02, D12)', () => {
  it('gives 86.1 before with total 13.875', () => {
    const h = computeHealth(BEFORE, meta, healthConfig);
    expect(h.penalty_total).toBeCloseTo(13.875, 10);
    expect(h.score).toBe(86.1);
    expect(h.band).toBe('needs_a_little_prep');
    expect(h.issues.map((i) => Number(i.penalty.toFixed(2)))).toEqual([0.8, 2.5, 3.57, 0.33, 6.67, 0]);
  });
  it('gives 98.3 after', () => {
    const h = computeHealth(AFTER, { rows: 14, columns: 7, provisional: false }, healthConfig);
    expect(h.score).toBe(98.3);
    expect(h.band).toBe('ready_to_cook');
  });
  it('a file wrong in every way scores exactly 0', () => {
    const all = Object.fromEntries(ISSUE_IDS.map((id) => [id, { affected: 10, denominator: 10 }])) as HealthCounts;
    expect(computeHealth(all, meta, healthConfig).score).toBe(0);
  });
  it('a clean file scores 100 and an empty denominator counts as 0', () => {
    const none = Object.fromEntries(ISSUE_IDS.map((id) => [id, { affected: 0, denominator: 0 }])) as HealthCounts;
    expect(computeHealth(none, meta, healthConfig).score).toBe(100);
    expect(severity({ affected: 5, denominator: 0 })).toBe(0);
    expect(severity({ affected: 9, denominator: 3 })).toBe(1);
  });
  it('rounds once, half-up, and picks the band from the rounded value', () => {
    expect(roundHalfUp(86.125, 1)).toBe(86.1);
    expect(roundHalfUp(86.15, 1)).toBe(86.2);
    expect(roundHalfUp(89.95, 1)).toBe(90);
    expect(bandFor(90, healthConfig)).toBe('ready_to_cook');
    expect(bandFor(89.9, healthConfig)).toBe('needs_a_little_prep');
    expect(bandFor(70, healthConfig)).toBe('needs_a_little_prep');
    expect(bandFor(69.9, healthConfig)).toBe('needs_prep');
    // 89.95 shows as 90.0 and must be labelled "Ready to cook", not "Needs a little prep".
    const c = counts({ missing_values: [0, 1], duplicate_rows: [0, 1], wrong_or_mixed_types: [0, 1], outliers: [0, 1], inconsistent_categories: [0, 1], structure: [0, 1] });
    c.structure = { affected: 1, denominator: 100 }; // 5 x 0.01 = 0.05 penalty -> 99.95
    const h = computeHealth(c, meta, healthConfig);
    expect(h.score).toBe(100);
    expect(h.band).toBe('ready_to_cook');
  });
  it('stays in 0 to 100 and never rises when an affected count rises (property)', () => {
    const arb = fc.record({
      id: fc.constantFrom(...ISSUE_IDS),
      base: fc.array(fc.tuple(fc.nat(50), fc.integer({ min: 0, max: 60 })), { minLength: 6, maxLength: 6 }),
      more: fc.integer({ min: 1, max: 20 }),
    });
    fc.assert(
      fc.property(arb, ({ id, base, more }) => {
        const c = Object.fromEntries(ISSUE_IDS.map((k, i) => [k, { affected: Math.min((base[i] as number[])[0] as number, (base[i] as number[])[1] as number), denominator: (base[i] as number[])[1] as number }])) as HealthCounts;
        const a = computeHealth(c, meta, healthConfig);
        const worse = { ...c, [id]: { ...c[id], affected: c[id].affected + more } } as HealthCounts;
        const b = computeHealth(worse, meta, healthConfig);
        expect(a.score).toBeGreaterThanOrEqual(0);
        expect(a.score).toBeLessThanOrEqual(100);
        expect(b.score).toBeLessThanOrEqual(a.score);
      }),
    );
  });
});

describe('identifier and header rules', () => {
  it('splits names on non-letters and camelCase', () => {
    expect(nameTokens('Order ID')).toEqual(['order', 'id']);
    expect(nameTokens('orderID')).toEqual(['order', 'id']);
    expect(nameTokens('customer_code')).toEqual(['customer', 'code']);
    expect(nameTokens('Mã đơn')).toEqual(['mã', 'đơn']);
  });
  it('treats Paid and Valid as ordinary columns (the tighter rule of docs/02)', () => {
    for (const n of ['Order ID', 'SKU', 'customerKey', 'Mã đơn', 'Item Code']) expect(isIdLike(n, healthConfig), n).toBe(true);
    for (const n of ['Paid', 'Valid', 'Amount', 'Video', 'Identity']) expect(isIdLike(n, healthConfig), n).toBe(false);
  });
  it('spots generated headers', () => {
    for (const n of ['Column1', 'column12', 'Unnamed: 0', 'Field3', '_c4']) expect(isGeneratedHeader(n), n).toBe(true);
    for (const n of ['Amount', 'Column name', 'Region 2']) expect(isGeneratedHeader(n), n).toBe(false);
  });
});
