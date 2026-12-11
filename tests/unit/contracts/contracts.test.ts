// Contract tests for src/contracts (ADR 0001, 0002, 0005, 0006, 0007; docs/09 §3 C2, C4, C7). Owner: software-architect.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { dashboardSpecSchema, type DashboardSpec } from '../../../src/contracts/dashboard.ts';
import { healthScoreConfigSchema } from '../../../src/contracts/health-config.ts';
import {
  INSIGHT_PAYLOAD_MAX_BYTES,
  INSIGHT_SEMANTIC_TYPES,
  decodeInsightPayload,
  encodeInsightPayload,
  hasDigitOutsidePlaceholders,
  insightPayloadSchema,
  insightReplyFor,
  insightReplySchema,
  utf8ByteLength,
  type InsightPayload,
} from '../../../src/contracts/insight.ts';
import { kitManifestSchema } from '../../../src/contracts/kit.ts';
import { SEMANTIC_TYPES, profileSchema } from '../../../src/contracts/profile.ts';
import {
  approveRequestSchema,
  proposalSchema,
  proposeChangeInputSchema,
} from '../../../src/contracts/proposal.ts';
import {
  RECIPE_OPS,
  TRIM_CHARS,
  parseRecipeJson,
  recipeSchema,
  recipeStepSchema,
} from '../../../src/contracts/recipe.ts';
import { ERROR_CODES, WORKER_METHODS, parseWorkerRequest } from '../../../src/contracts/worker.ts';

const contractsDir = path.resolve(__dirname, '../../../src/contracts');
const clone = <T>(x: T): T => structuredClone(x);
const msgs = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  (r.error?.issues ?? []).map((i) => i.message).join(' | ');

// ---------------------------------------------------------------------------------------------------------
describe('src/contracts stays importable by Functions (ADR 0001)', () => {
  it('imports nothing but zod and sibling contracts', () => {
    for (const f of readdirSync(contractsDir).filter((f) => f.endsWith('.ts'))) {
      const text = readFileSync(path.join(contractsDir, f), 'utf8');
      for (const m of text.matchAll(/from\s+['"]([^'"]+)['"]/g))
        expect([f, m[1]]).toSatisfy(
          ([, s]) => s === 'zod' || /^\.\/[a-z-]+\.ts$/.test(s as string),
        );
    }
  });
  it('lists every ADR 0001 contract file', () => {
    const files = readdirSync(contractsDir)
      .filter((f) => f.endsWith('.ts'))
      .sort();
    expect(files).toEqual([
      'dashboard.ts',
      'health-config.ts',
      'insight-rules.ts',
      'insight.ts',
      'kit.ts',
      'profile.ts',
      'proposal.ts',
      'recipe.ts',
      'worker.ts',
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------
const spec: DashboardSpec = {
  mise_dashboard: 1,
  kpis: [
    { id: 'k_sum', measure: { agg: 'sum', column: 'Amount' } },
    { id: 'k_rows', measure: { agg: 'count', column: null } },
  ],
  panels: [
    {
      id: 'trend',
      kind: 'trend',
      chart: 'line',
      measure: { agg: 'sum', column: 'Amount' },
      date: 'Order Date',
      grain: 'month',
    },
    {
      id: 'by_region',
      kind: 'breakdown',
      chart: 'bar',
      measure: { agg: 'sum', column: 'Amount' },
      category: 'Region',
    },
  ],
  filters: { date: 'Order Date', categories: ['Region'] },
};

// docs/02 "Cleaning Recipe" example, with the dashboard in the structured DashboardSpec form.
const recipe = {
  mise_recipe: 1,
  name: 'Monthly sales export',
  created: '2026-12-10T10:00:00Z',
  source: {
    kind: 'csv',
    delimiter: ',',
    encoding: 'utf-8',
    header_row: 1,
    sheet: null,
    expected_columns: [
      { name: 'Order Date', type: 'date' },
      { name: 'Amount', type: 'decimal' },
      { name: 'Ref', type: 'text', keep_as_text: true },
    ],
  },
  steps: [
    { id: 's1', op: 'trim', columns: ['Customer', 'Region'] },
    { id: 's2', op: 'nullify_tokens', columns: ['*'], tokens: ['', 'N/A', '-'] },
    {
      id: 's3',
      op: 'parse_date',
      column: 'Order Date',
      formats: ['%Y-%m-%d', '%d/%m/%Y', '%b %d %Y'],
      day_month_order: {
        value: 'dmy',
        source: 'user',
        evidence: { day_first: 0, month_first: 0, ambiguous: 12 },
      },
    },
    {
      id: 's4',
      op: 'cast',
      column: 'Amount',
      to: 'decimal',
      precision: 12,
      scale: 2,
      number_format: { label: 'eu', decimal: ',', group: '.', source: 'user' },
    },
    {
      id: 's5',
      op: 'cast',
      column: 'Quantity',
      to: 'integer',
      number_format: { label: 'none', decimal: '.', group: null, source: 'none_needed' },
    },
    { id: 's6', op: 'dedupe', columns: null },
    { id: 's7', op: 'standardize_case', columns: ['Region'], case: 'upper' },
    { id: 's8', op: 'flag_outliers', column: 'Amount', method: 'iqr', k: 1.5, recompute: true },
    { id: 's9', op: 'cap_outliers', column: 'Amount', method: 'iqr', k: 1.5, recompute: true },
    { id: 's10', op: 'fill', column: 'Amount', method: 'median' },
    { id: 's11', op: 'remove_null_rows', columns: ['Amount'] },
    { id: 's12', op: 'rename', renames: [{ from: 'Amount', to: 'Revenue' }] },
    { id: 's13', op: 'remove_columns', columns: ['Notes'] },
  ],
  dashboard: spec,
};

describe('recipe (ADR 0007)', () => {
  it('accepts the docs/02 recipe with every op', () => {
    const r = recipeSchema.safeParse(recipe);
    expect(msgs(r)).toBe('');
    expect(new Set(recipe.steps.map((s) => s.op))).toEqual(new Set(RECIPE_OPS));
  });

  it('TRIM_CHARS is the 25 White_Space code points, without U+200B and U+FEFF', () => {
    expect(TRIM_CHARS).toHaveLength(25);
    expect(new Set(TRIM_CHARS).size).toBe(25);
    expect(TRIM_CHARS).toContain('\u00a0');
    expect(TRIM_CHARS).toContain('\u3000');
    expect(TRIM_CHARS).not.toContain('\u200b');
    expect(TRIM_CHARS).not.toContain('\ufeff');
    expect(TRIM_CHARS).not.toContain('\u0008');
    // Every member matches JS \s except U+0085, which is White_Space but not in ECMAScript's \s.
    expect(TRIM_CHARS.filter((c) => !/\s/.test(c))).toEqual(['\u0085']);
    expect(Object.isFrozen(TRIM_CHARS)).toBe(true);
  });

  it('rejects an unknown op with a clear message', () => {
    const r = recipeStepSchema.safeParse({ id: 's1', op: 'drop_table', column: 'x' });
    expect(r.success).toBe(false);
    expect(msgs(r)).toContain('Unknown recipe op "drop_table"');
    expect(msgs(r)).toContain('parse_date');
  });

  it('rejects unknown fields everywhere (strict)', () => {
    for (const mutate of [
      (x: typeof recipe) => Object.assign(x, { extra: 1 }),
      (x: typeof recipe) => Object.assign(x.source, { locale: 'vi-VN' }),
      (x: typeof recipe) => Object.assign(x.steps[0] as object, { sql: 'DROP TABLE x' }),
      (x: typeof recipe) =>
        Object.assign((x.steps[3] as { number_format: object }).number_format, {
          culture: 'vi-VN',
        }),
    ]) {
      const bad = clone(recipe);
      mutate(bad);
      expect(recipeSchema.safeParse(bad).success).toBe(false);
    }
  });

  const dateStep = (formats: string[], value: string, source = 'user') => ({
    id: 's1',
    op: 'parse_date',
    column: 'D',
    formats,
    day_month_order: { value, source, evidence: { day_first: 0, month_first: 0, ambiguous: 3 } },
  });

  it('parse_date: D13 rules', () => {
    expect(recipeStepSchema.safeParse(dateStep(['%d/%m/%Y'], 'dmy')).success).toBe(true);
    expect(recipeStepSchema.safeParse(dateStep(['%m/%d/%Y', '%Y-%m-%d'], 'mdy')).success).toBe(
      true,
    );
    expect(
      recipeStepSchema.safeParse(dateStep(['%Y-%m-%d', '%b %d %Y'], 'none', 'none_needed')).success,
    ).toBe(true);
    // numeric format without an order
    expect(
      msgs(recipeStepSchema.safeParse(dateStep(['%d/%m/%Y'], 'none', 'none_needed'))),
    ).toContain('needs day_month_order');
    // value disagrees with the formats
    expect(msgs(recipeStepSchema.safeParse(dateStep(['%m/%d/%Y'], 'dmy')))).toContain('disagrees');
    // a pattern and its swap in one list
    expect(msgs(recipeStepSchema.safeParse(dateStep(['%d/%m/%Y', '%m/%d/%Y'], 'dmy')))).toContain(
      'silent guess',
    );
    // tokens outside the subset, and no %Y
    expect(recipeStepSchema.safeParse(dateStep(['%d/%m/%y'], 'dmy')).success).toBe(false);
    expect(recipeStepSchema.safeParse(dateStep(['%d/%m/%Y %H'], 'dmy')).success).toBe(false);
    expect(recipeStepSchema.safeParse(dateStep(['%d/%m'], 'dmy')).success).toBe(false);
    // there is no "guess" source, and "none" goes only with "none_needed"
    expect(recipeStepSchema.safeParse(dateStep(['%d/%m/%Y'], 'dmy', 'guess')).success).toBe(false);
    expect(recipeStepSchema.safeParse(dateStep(['%Y-%m-%d'], 'none', 'user')).success).toBe(false);
    expect(recipeStepSchema.safeParse(dateStep(['%Y-%m-%d'], 'dmy', 'none_needed')).success).toBe(
      false,
    );
  });

  it('a column kept as text gets no parse_date step (ADR 0007 change one)', () => {
    const bad = clone(recipe);
    (bad.steps[2] as { column: string }).column = 'Ref';
    expect(msgs(recipeSchema.safeParse(bad))).toContain('kept as text');
    const bad2 = clone(recipe);
    (bad2.source.expected_columns[2] as { type: string }).type = 'date';
    expect(recipeSchema.safeParse(bad2).success).toBe(false);
  });

  it('cast: logical types, number_format and precision rules (D14)', () => {
    const cast = (o: object) =>
      recipeStepSchema.safeParse({ id: 's1', op: 'cast', column: 'A', ...o });
    const en = { label: 'en', decimal: '.', group: ',', source: 'evidence' };
    expect(cast({ to: 'decimal', precision: 6, scale: 2, number_format: en }).success).toBe(true);
    expect(cast({ to: 'integer', number_format: en }).success).toBe(true);
    expect(cast({ to: 'boolean' }).success).toBe(true);
    expect(cast({ to: 'double', number_format: en }).success).toBe(false);
    expect(cast({ to: 'BIGINT', number_format: en }).success).toBe(false);
    expect(cast({ to: 'decimal', number_format: en }).success).toBe(false);
    expect(cast({ to: 'decimal', precision: 2, scale: 3, number_format: en }).success).toBe(false);
    expect(cast({ to: 'integer' }).success).toBe(false);
    expect(cast({ to: 'integer', precision: 18, number_format: en }).success).toBe(false);
    expect(cast({ to: 'text', number_format: en }).success).toBe(false);
    expect(cast({ to: 'integer', number_format: { ...en, decimal: ',' } }).success).toBe(false);
    expect(
      cast({
        to: 'integer',
        number_format: { label: 'space', decimal: ',', group: 'space', source: 'user' },
      }).success,
    ).toBe(true);
    expect(
      cast({
        to: 'integer',
        number_format: { label: 'none', decimal: '.', group: null, source: 'evidence' },
      }).success,
    ).toBe(false);
  });

  it('other op rules', () => {
    const step = (o: object) => recipeStepSchema.safeParse({ id: 's1', ...o });
    expect(
      step({ op: 'cap_outliers', column: 'A', method: 'iqr', k: 1.5, recompute: false }).success,
    ).toBe(false);
    expect(
      step({
        op: 'cap_outliers',
        column: 'A',
        method: 'iqr',
        k: 1.5,
        recompute: false,
        pinned: { lo: 0, hi: 10 },
      }).success,
    ).toBe(true);
    expect(step({ op: 'fill', column: 'A', method: 'value' }).success).toBe(false);
    expect(step({ op: 'fill', column: 'A', method: 'value', value: 0 }).success).toBe(true);
    expect(step({ op: 'nullify_tokens', columns: ['A'], tokens: ['NA', 'NA'] }).success).toBe(
      false,
    );
    expect(step({ op: 'standardize_case', columns: ['A'], case: 'lower' }).success).toBe(false);
    expect(step({ op: 'trim', columns: [] }).success).toBe(false);
  });

  it('recipe-level rules: unique step ids, source kind', () => {
    const dup = clone(recipe);
    (dup.steps[1] as { id: string }).id = 's1';
    expect(recipeSchema.safeParse(dup).success).toBe(false);
    const xlsx = clone(recipe);
    (xlsx.source as { kind: string }).kind = 'xlsx';
    expect(recipeSchema.safeParse(xlsx).success).toBe(false);
  });

  it('parseRecipeJson reports version and validation errors in plain words', () => {
    expect(parseRecipeJson(JSON.stringify(recipe)).ok).toBe(true);
    expect(parseRecipeJson('{not json')).toEqual({
      ok: false,
      message: 'This file is not valid JSON.',
    });
    const v2 = parseRecipeJson(JSON.stringify({ ...recipe, mise_recipe: 2 }));
    expect(v2.ok === false && v2.message).toContain('Unsupported recipe version 2');
    const unknown = parseRecipeJson(
      JSON.stringify({ ...recipe, steps: [{ id: 's1', op: 'shell' }] }),
    );
    expect(unknown.ok === false && unknown.message).toContain('Unknown recipe op "shell"');
  });
});

// ---------------------------------------------------------------------------------------------------------
describe('health-config (ADR 0006)', () => {
  const config = {
    version: 1,
    importance: 'equal',
    weights: {
      missing_values: 30,
      duplicate_rows: 20,
      wrong_or_mixed_types: 25,
      outliers: 10,
      inconsistent_categories: 10,
      structure: 5,
    },
    bands: [
      { id: 'ready_to_cook', min: 90 },
      { id: 'needs_a_little_prep', min: 70 },
      { id: 'needs_prep', min: 0 },
    ],
    tokens: { missing: ['', 'NA', 'N/A', 'null', '-', '#N/A'] },
    thresholds: {
      types_unparseable_share: 0.05,
      dominant_type_min_share: 0.5,
      outlier_iqr_k: 1.5,
      id_like_tokens: ['id', 'ids', 'code', 'sku', 'key', 'mã'],
    },
    rounding: { score_decimals: 1 },
  };
  it('accepts the docs/02 config', () =>
    expect(msgs(healthScoreConfigSchema.safeParse(config))).toBe(''));
  it('weights must sum to exactly 100', () => {
    const c = clone(config);
    c.weights.structure = 4;
    expect(msgs(healthScoreConfigSchema.safeParse(c))).toContain('sum to 100');
  });
  it('bands sorted descending and ending at 0; tokens unique; strict', () => {
    const c1 = clone(config);
    c1.bands.reverse();
    expect(healthScoreConfigSchema.safeParse(c1).success).toBe(false);
    const c2 = clone(config);
    c2.bands[2] = { id: 'needs_prep', min: 10 };
    expect(healthScoreConfigSchema.safeParse(c2).success).toBe(false);
    const c3 = clone(config);
    c3.tokens.missing.push('NA');
    expect(healthScoreConfigSchema.safeParse(c3).success).toBe(false);
    expect(healthScoreConfigSchema.safeParse({ ...config, trim_chars: [] }).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------
describe('profile (ADR 0002, 0006)', () => {
  const issue = (id: string, affected: number, denominator: number, weight: number) => ({
    id,
    affected,
    denominator,
    severity: denominator ? affected / denominator : 0,
    weight,
    importance: 1,
    penalty: denominator ? (weight * affected) / denominator : 0,
    sql: id,
  });
  const profile = {
    mise_profile: 1,
    step: 0,
    rows: 16,
    columns: [
      {
        index: 0,
        name: 'Order Date',
        engine_type: 'VARCHAR',
        dominant_type: 'date',
        semantic_type: 'date',
        id_like: false,
        count: 16,
        missing: 0,
        distinct_approx: 14,
        min: null,
        max: null,
        mean: null,
        std: null,
        q25: null,
        q50: null,
        q75: null,
        date_order: {
          verdict: 'ambiguous',
          n_numeric_dates: 3,
          day_first_proof: 0,
          month_first_proof: 0,
          ambiguous: 3,
          same_either_way: 0,
          impossible: 0,
        },
        number_format: null,
      },
    ],
    issues: [
      {
        id: 'missing_values',
        column: 'Amount',
        affected_count: 2,
        example_values: ['N/A'],
        sql: 'missing_cells',
        fix_step: 'nullify_tokens',
      },
    ],
    // interview 02 fixture, 86.1 before cleaning (ADR 0006)
    health: {
      config_version: 1,
      rows: 16,
      columns: 7,
      issues: [
        issue('missing_values', 3, 112, 30),
        issue('duplicate_rows', 2, 16, 20),
        issue('wrong_or_mixed_types', 1, 7, 25),
        issue('outliers', 1, 30, 10),
        issue('inconsistent_categories', 2, 3, 10),
        issue('structure', 0, 7, 5),
      ],
      penalty_total: 13.875,
      score: 86.1,
      band: 'needs_a_little_prep',
      provisional: true,
    },
    ambiguous_date_columns: ['Order Date'],
    ambiguous_number_columns: [],
  };
  it('accepts the interview 02 breakdown', () => {
    expect(msgs(profileSchema.safeParse(profile))).toBe('');
    const total = profile.health.issues.reduce((a, i) => a + i.penalty, 0);
    expect(Math.round(total * 1e4) / 1e4).toBe(13.875);
  });
  it('rejects importance other than 1 and a score above 100', () => {
    const p = clone(profile);
    (p.health.issues[0] as { importance: number }).importance = 2;
    expect(profileSchema.safeParse(p).success).toBe(false);
    const q = clone(profile);
    q.health.score = 100.1;
    expect(profileSchema.safeParse(q).success).toBe(false);
  });
  it('semantic types are the same list in profile.ts and insight.ts', () =>
    expect([...INSIGHT_SEMANTIC_TYPES]).toEqual([...SEMANTIC_TYPES]));
});

// ---------------------------------------------------------------------------------------------------------
describe('insight payload (privacy boundary, docs/09 C2, C4, C7)', () => {
  const payload: InsightPayload = {
    v: 1,
    aliased: false,
    columns: [
      { name: 'Order Date', semantic_type: 'date' },
      { name: 'Amount', semantic_type: 'measure' },
      { name: 'Region', semantic_type: 'category' },
    ],
    facts: [
      {
        id: 'i1',
        kind: 'period_change',
        columns: [1, 0],
        grain: 'month',
        values: {
          v1: { t: 'number', value: 125430.5, fmt: 'currency' },
          v2: { t: 'number', value: 0.128, fmt: 'percent' },
          period: { t: 'period', value: '2026-11' },
          prev_period: { t: 'period', value: '2026-10' },
          direction: { t: 'direction', value: 'up' },
        },
      },
      {
        id: 'i2',
        kind: 'top_category_share',
        columns: [1, 2],
        grain: null,
        values: {
          label: { t: 'label', value: 'Item 1', rows: 12 },
          v1: { t: 'number', value: 0.41, fmt: 'percent' },
        },
      },
    ],
  };

  it('accepts schema + aggregates', () =>
    expect(msgs(insightPayloadSchema.safeParse(payload))).toBe(''));

  it('has no place for rows, samples, example values, SQL, file or sheet names', () => {
    for (const extra of [
      { rows: [['a', 1]] },
      { sample_values: ['x'] },
      { example_values: ['x'] },
      { file_name: 'CANARY_FILE.csv' },
      { sheet: 'CANARY_SHEET' },
      { sql: 'SELECT 1' },
    ]) {
      expect(insightPayloadSchema.safeParse({ ...payload, ...extra }).success).toBe(false);
      const f = clone(payload);
      Object.assign(f.facts[0] as object, extra);
      expect(insightPayloadSchema.safeParse(f).success).toBe(false);
      const c = clone(payload);
      Object.assign(c.columns[0] as object, extra);
      expect(insightPayloadSchema.safeParse(c).success).toBe(false);
    }
  });

  it('column names appear only in the columns field (facts use indexes)', () => {
    const f = clone(payload);
    (f.facts[0] as unknown as { columns: unknown[] }).columns = ['Amount'];
    expect(insightPayloadSchema.safeParse(f).success).toBe(false);
    const g = clone(payload);
    (g.facts[0] as { columns: number[] }).columns = [7];
    expect(msgs(insightPayloadSchema.safeParse(g))).toContain('out of range');
  });

  it('small-cell suppression: a label for a group under 5 rows is refused', () => {
    const p = clone(payload);
    (p.facts[1]!.values.label as { rows: number }).rows = 4;
    expect(insightPayloadSchema.safeParse(p).success).toBe(false);
    const q = clone(payload);
    delete (q.facts[1]!.values.label as { rows?: number }).rows;
    expect(insightPayloadSchema.safeParse(q).success).toBe(false);
  });

  it('aliased payloads use Column A style names only', () => {
    expect(insightPayloadSchema.safeParse({ ...payload, aliased: true }).success).toBe(false);
    const a = clone(payload);
    a.aliased = true;
    a.columns = a.columns.map((c, i) => ({ ...c, name: `Column ${'ABC'[i]}` }));
    expect(insightPayloadSchema.safeParse(a).success).toBe(true);
  });

  it('periods are ISO labels; numbers are finite', () => {
    const p = clone(payload);
    (p.facts[0]!.values.period as { value: string }).value = 'November';
    expect(insightPayloadSchema.safeParse(p).success).toBe(false);
    const q = clone(payload);
    (q.facts[0]!.values.v1 as { value: number }).value = Number.POSITIVE_INFINITY;
    expect(insightPayloadSchema.safeParse(q).success).toBe(false);
  });

  it('encode and decode: the posted body is exactly what was validated; 16 KB cap with 413', () => {
    const enc = encodeInsightPayload(payload);
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;
    expect(enc.body).toBe(JSON.stringify(payload));
    expect(enc.bytes).toBe(Buffer.byteLength(enc.body, 'utf8'));
    const dec = decodeInsightPayload(enc.body);
    expect(dec.ok && dec.payload).toEqual(payload);

    // exactly at the cap: size check passes (then JSON fails), one byte over: 413 before JSON.parse
    const atCap = ' '.repeat(INSIGHT_PAYLOAD_MAX_BYTES);
    expect(decodeInsightPayload(atCap)).toMatchObject({ ok: false, status: 400 });
    expect(decodeInsightPayload(atCap + ' ')).toMatchObject({ ok: false, status: 413 });
    // a schema-valid payload that is too big is refused on the browser side too
    const big = clone(payload);
    big.columns = Array.from({ length: 100 }, (_, i) => ({
      name: `${'x'.repeat(120)}${String(i).padStart(3, '0')}`,
      semantic_type: 'measure' as const,
    }));
    expect(encodeInsightPayload(big)).toMatchObject({ ok: false, status: 413 });
    // reasons never echo payload content
    const r = decodeInsightPayload(JSON.stringify({ ...payload, rows: [['CANARY_CELL_x']] }));
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain('CANARY');
  });

  it('utf8ByteLength matches Buffer for Vietnamese, emoji and lone surrogates', () => {
    for (const s of [
      '',
      'abc',
      'Doanh thu tháng 11 tăng',
      'Hà Nội',
      '😀x',
      '\ud800',
      '€',
      '\u0085',
    ])
      expect(utf8ByteLength(s)).toBe(Buffer.byteLength(s, 'utf8'));
  });

  it('reply: no digit outside a placeholder, in any script', () => {
    expect(
      hasDigitOutsidePlaceholders(
        'Doanh thu tháng {{period}} tăng {{v2}} so với tháng {{prev_period}}, đạt {{v1}}.',
      ),
    ).toBe(false);
    expect(hasDigitOutsidePlaceholders('Revenue rose 12% to {{v1}}.')).toBe(true);
    expect(hasDigitOutsidePlaceholders('Revenue rose １２ percent.')).toBe(true);
    expect(hasDigitOutsidePlaceholders('Up {{V1}}')).toBe(true);
    const ok = {
      insights: [
        {
          id: 'i1',
          en: 'Revenue rose {{v2}} to {{v1}} in {{period}}.',
          vi: 'Doanh thu tăng {{v2}}, đạt {{v1}}.',
        },
      ],
    };
    expect(insightReplySchema.safeParse(ok).success).toBe(true);
    expect(
      insightReplySchema.safeParse({ insights: [{ id: 'i1', en: 'Rose 5 points.', vi: 'Tăng.' }] })
        .success,
    ).toBe(false);
    expect(insightReplySchema.safeParse({ fallback: true }).success).toBe(true);
    expect(insightReplySchema.safeParse({ fallback: true, insights: [] }).success).toBe(false);
  });

  it('reply bound to the payload: known fact ids and placeholders only', () => {
    const schema = insightReplyFor(payload);
    expect(
      schema.safeParse({
        insights: [
          { id: 'i2', en: '{{label}} leads with {{v1}}.', vi: '{{label}} dẫn đầu với {{v1}}.' },
        ],
      }).success,
    ).toBe(true);
    expect(
      schema.safeParse({
        insights: [{ id: 'i2', en: '{{label}} leads with {{v9}}.', vi: '{{label}}.' }],
      }).success,
    ).toBe(false);
    expect(schema.safeParse({ insights: [{ id: 'i7', en: 'x', vi: 'y' }] }).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------
describe('dashboard (mise_dashboard: 1)', () => {
  it('accepts the auto-pick spec and rejects bad measures', () => {
    expect(msgs(dashboardSpecSchema.safeParse(spec))).toBe('');
    const bad = clone(spec);
    (bad.kpis[1] as { measure: { column: string | null } }).measure.column = 'Amount';
    expect(dashboardSpecSchema.safeParse(bad).success).toBe(false);
    expect(dashboardSpecSchema.safeParse({ ...spec, mise_dashboard: 2 }).success).toBe(false);
    const dupe = clone(spec);
    dupe.panels[1]!.id = 'trend';
    expect(dashboardSpecSchema.safeParse(dupe).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------
describe('kit manifest (D6)', () => {
  const manifest = {
    mise_kit: 1,
    name: 'sales',
    created: '2026-12-11T08:00:00Z',
    zip_name: 'mise-starter-kit-sales-2026-12-11.zip',
    recipe_version: 1,
    files: [
      { path: 'README.txt', kind: 'readme', bytes: 900, encoding: 'utf-8' },
      { path: 'mise.recipe.json', kind: 'recipe', bytes: 1200, encoding: 'utf-8' },
      { path: 'data/clean_sales.csv', kind: 'clean_csv', bytes: 5000, encoding: 'utf-8-bom' },
      { path: 'data/dim_date.csv', kind: 'dim_date_csv', bytes: 800, encoding: 'utf-8-bom' },
      { path: 'powerbi/recipe.pq', kind: 'power_query', bytes: 3000, encoding: 'utf-8' },
      { path: 'powerbi/measures.dax', kind: 'dax', bytes: 700, encoding: 'utf-8' },
      {
        path: 'tableau/calculated_fields.md',
        kind: 'tableau_calcs',
        bytes: 600,
        encoding: 'utf-8',
      },
      { path: 'schema/star_schema.md', kind: 'star_schema', bytes: 400, encoding: 'utf-8' },
      {
        path: 'schema/data_dictionary.csv',
        kind: 'data_dictionary',
        bytes: 300,
        encoding: 'utf-8',
      },
    ],
    tables: [{ name: 'clean_sales', role: 'flat', rows: 14, columns: 8 }],
    expected_kpis: [
      {
        id: 'k_sum',
        label: 'Total Amount',
        value: '10,281.75',
        sql: 'SELECT sum("Amount") FROM step_9',
      },
    ],
  };
  it('accepts the docs/04 layout', () =>
    expect(msgs(kitManifestSchema.safeParse(manifest))).toBe(''));
  it('rejects roadmap files, path tricks and CSVs without BOM', () => {
    for (const p of [
      'powerbi/sales.pbip',
      'tableau/sales.tds',
      '../README.txt',
      'data/../x.csv',
      '/README.txt',
    ]) {
      const m = clone(manifest);
      m.files[2]!.path = p;
      expect(kitManifestSchema.safeParse(m).success).toBe(false);
    }
    const m = clone(manifest);
    m.files[2]!.encoding = 'utf-8';
    expect(kitManifestSchema.safeParse(m).success).toBe(false);
    const n = clone(manifest);
    n.files.splice(1, 1);
    expect(msgs(kitManifestSchema.safeParse(n))).toContain('mise.recipe.json');
  });
});

// ---------------------------------------------------------------------------------------------------------
describe('proposal (ADR 0005, docs/08 AC1.3-AC1.6)', () => {
  const content = 'export const x = 1;\n';
  const record = {
    id: 'AbCdEfGhIjKlMnOpQrStUv',
    status: 'pending',
    source: { kind: 'chat', id: 'sess1' },
    agent: 'insight-writer',
    modelId: 'model-id-for-audit',
    title: 'Tighten the period change template',
    rationale: 'Shorter EN sentence.',
    baseSha: 'a'.repeat(40),
    files: [
      {
        path: 'src/insights/templates/en.ts',
        action: 'update',
        content,
        bytes: content.length,
        sha256: 'b'.repeat(64),
      },
    ],
    screening: { blocked: [], flags: [] },
    usage: {
      input_tokens: 10,
      output_tokens: 5,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
    createdAt: '2026-12-11T08:00:00Z',
    createdBy: '0b6b6c8e-2f1d-4c3a-9a57-6f0f0d1c2b3a',
  };
  it('accepts a pending record', () => expect(msgs(proposalSchema.safeParse(record))).toBe(''));
  it('titles never name a model', () => {
    for (const t of [
      'Use claude-haiku for this',
      'Switch to Opus',
      'sonnet tweaks',
      'Claude 5 copy',
    ])
      expect(proposalSchema.safeParse({ ...record, title: t }).success).toBe(false);
    expect(proposalSchema.safeParse({ ...record, title: 'two\nlines' }).success).toBe(false);
    expect(proposalSchema.safeParse({ ...record, title: 'x'.repeat(73) }).success).toBe(false);
  });
  it('path syntax: no traversal, absolute, backslash, control chars or trailing dot', () => {
    for (const p of [
      '../x.ts',
      'src/../netlify.toml',
      '/etc/passwd',
      'C:/x',
      'src\\x.ts',
      'src/x.ts.',
      'src/x.ts ',
      'src//x.ts',
      './src/x.ts',
      'src/\u0000x',
    ]) {
      const r = clone(record);
      r.files[0]!.path = p;
      expect(proposalSchema.safeParse(r).success, p).toBe(false);
    }
  });
  it('caps: 20 files and 200 KB; blocked screening is never stored', () => {
    const file = { path: 'docs/a.md', action: 'create' as const, content: 'x' };
    const files21 = Array.from({ length: 21 }, (_, i) => ({ ...file, path: `docs/a${i}.md` }));
    expect(
      proposeChangeInputSchema.safeParse({ title: 't', rationale: 'r', files: files21 }).success,
    ).toBe(false);
    expect(
      proposeChangeInputSchema.safeParse({
        title: 't',
        rationale: 'r',
        files: files21.slice(0, 20),
      }).success,
    ).toBe(true);
    const big = { title: 't', rationale: 'r', files: [{ ...file, content: 'é'.repeat(102_401) }] };
    expect(proposeChangeInputSchema.safeParse(big).success).toBe(false);
    expect(
      proposeChangeInputSchema.safeParse({
        title: 't',
        rationale: 'r',
        files: [file, { ...file, path: 'DOCS/A.md' }],
      }).success,
    ).toBe(false);
    expect(
      proposeChangeInputSchema.safeParse({
        title: 't',
        rationale: 'r',
        files: [{ ...file, action: 'delete' }],
      }).success,
    ).toBe(false);
    expect(
      proposeChangeInputSchema.safeParse({
        title: 't',
        rationale: 'r',
        files: [file],
        attachments: [],
      }).success,
    ).toBe(false);
    expect(
      proposalSchema.safeParse({
        ...record,
        screening: { blocked: [{ path: 'src/a.ts', line: 1, rule: 'network' }], flags: [] },
      }).success,
    ).toBe(false);
  });
  it('record consistency: bytes, committed fields, revert author', () => {
    const r = clone(record);
    r.files[0]!.bytes = 1;
    expect(proposalSchema.safeParse(r).success).toBe(false);
    expect(proposalSchema.safeParse({ ...record, status: 'committed' }).success).toBe(false);
    expect(
      proposalSchema.safeParse({ ...record, source: { kind: 'revert', id: 'x' } }).success,
    ).toBe(false);
  });
  it('ApproveRequest is strict', () => {
    const ok = { proposalId: record.id, expectedBaseSha: record.baseSha, acknowledgedFlags: false };
    expect(approveRequestSchema.safeParse(ok).success).toBe(true);
    expect(approveRequestSchema.safeParse({ ...ok, force: true }).success).toBe(false);
    expect(approveRequestSchema.safeParse({ ...ok, expectedBaseSha: 'main' }).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------
describe('worker RPC (ADR 0002)', () => {
  it('has every version 1 method and the closed error list', () => {
    expect([...WORKER_METHODS].sort()).toEqual(
      [
        'aggregate',
        'applyRecipe',
        'buildKit',
        'checkSchema',
        'dispose',
        'goToStep',
        'init',
        'insightFacts',
        'inspectFile',
        'loadFile',
        'previewRows',
        'profile',
        'reset',
      ].sort(),
    );
    expect(ERROR_CODES).toContain('NEEDS_DATE_ORDER');
    expect(ERROR_CODES).toHaveLength(10);
  });
  it('parseWorkerRequest returns typed errors, never throws', () => {
    expect(
      parseWorkerRequest({ v: 1, id: 1, method: 'init', params: { api_version: 1 } }),
    ).toMatchObject({ ok: true });
    expect(parseWorkerRequest({ v: 2, id: 1, method: 'init', params: {} })).toMatchObject({
      ok: false,
      response: { id: 1, error: { code: 'VERSION_MISMATCH' } },
    });
    expect(parseWorkerRequest({ v: 1, id: 2, method: 'toString', params: {} })).toMatchObject({
      ok: false,
      response: { error: { code: 'UNKNOWN_METHOD' } },
    });
    expect(
      parseWorkerRequest({
        v: 1,
        id: 3,
        method: 'previewRows',
        params: { step: null, offset: 0, limit: 201 },
      }),
    ).toMatchObject({
      ok: false,
      response: { error: { code: 'BAD_PARAMS' } },
    });
    expect(
      parseWorkerRequest({
        v: 1,
        id: 4,
        method: 'applyRecipe',
        params: { recipe: { ...recipe, steps: [{ id: 's1', op: 'x' }] } },
      }),
    ).toMatchObject({
      ok: false,
      response: { error: { code: 'BAD_RECIPE' } },
    });
    expect(parseWorkerRequest(null)).toMatchObject({ ok: false, response: { id: -1 } });
    const load = parseWorkerRequest({
      v: 1,
      id: 5,
      method: 'loadFile',
      params: {
        bytes: new ArrayBuffer(8),
        file_name: 'a.csv',
        kind: 'csv',
        delimiter: ',',
        encoding: 'utf-8',
        sheet: null,
        header_row: 1,
        sample_rows: null,
      },
    });
    expect(load.ok).toBe(true);
  });
});
