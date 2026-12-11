// Golden tests for interview 02's 16-row sales CSV (ADR 0006, D12): 86.1 before and 98.3 after Auto-Clean.
// Runs the real engine (DuckDB-WASM, v1.4.3) in Node. Update deliberately: UPDATE_GOLDEN=1, then review the diff.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { HealthScore, Profile } from '../../../src/contracts/profile.ts';
import type { Recipe } from '../../../src/contracts/recipe.ts';
import { recipeSchema } from '../../../src/contracts/recipe.ts';
import { healthConfig } from '../../../src/engine/config/index.ts';
import { buildAutoCleanRecipe } from '../../../src/engine/recipe/autoclean.ts';
import { withEffectiveSteps } from '../../../src/engine/recipe/run.ts';
import { makeEngine, toBuffer } from '../../helpers/engine.ts';
import { expectGolden, json, r4 } from '../../helpers/golden.ts';

const dir = path.dirname(fileURLToPath(import.meta.url));
const csv = readFileSync(path.join(dir, 'input.csv'));

const scoreJson = (h: HealthScore) => ({
  config_version: h.config_version,
  rows: h.rows,
  columns: h.columns,
  issues: h.issues.map((i) => ({
    id: i.id,
    affected: i.affected,
    denominator: i.denominator,
    severity: r4(i.severity),
    weight: i.weight,
    importance: i.importance,
    penalty: r4(i.penalty),
    sql: i.sql,
  })),
  penalty_total: r4(h.penalty_total),
  score: h.score,
  band: h.band,
  provisional: h.provisional,
});

describe('sales_messy (86.1 before, 98.3 after)', () => {
  const engine = makeEngine();
  let before: Profile;
  let recipe: Recipe;
  let applied: Awaited<ReturnType<typeof engine.call<'applyRecipe'>>>;

  beforeAll(async () => {
    const info = await engine.call('inspectFile', { bytes: toBuffer(csv), file_name: 'sales_messy.csv', kind: 'csv' });
    await engine.call('loadFile', {
      bytes: toBuffer(csv),
      file_name: 'sales_messy.csv',
      kind: 'csv',
      delimiter: info.delimiter,
      encoding: info.encoding,
      sheet: null,
      header_row: info.header_row,
      sample_rows: null,
    });
    before = await engine.call('profile', { step: null });
    const built = buildAutoCleanRecipe(
      before,
      { date_order: { 'Order Date': 'dmy' } },
      {
        name: 'Sales demo',
        created: '2026-12-11T00:00:00Z',
        source: { kind: 'csv', delimiter: info.delimiter, encoding: info.encoding, header_row: info.header_row, sheet: null },
        tokens: healthConfig.tokens.missing,
      },
    );
    if (!built.ok) throw new Error('Auto-Clean asked a question it was already answered');
    recipe = built.recipe;
    applied = await engine.call('applyRecipe', { recipe });
  }, 60_000);

  it('scores 86.1 before, with the five penalties of interview 02', () => {
    const h = before.health;
    expect(h.score).toBe(86.1);
    expect(h.band).toBe('needs_a_little_prep');
    expect(h.provisional).toBe(true); // the day/month order of Order Date is not confirmed yet (D13)
    const penalty = Object.fromEntries(h.issues.map((i) => [i.id, i.penalty]));
    expect(penalty.missing_values).toBeCloseTo(0.8036, 4);
    expect(penalty.duplicate_rows).toBeCloseTo(2.5, 4);
    expect(penalty.wrong_or_mixed_types).toBeCloseTo(3.5714, 4);
    expect(penalty.outliers).toBeCloseTo(0.3333, 4);
    expect(penalty.inconsistent_categories).toBeCloseTo(6.6667, 4);
    expect(penalty.structure).toBe(0);
    expect(h.penalty_total).toBeCloseTo(13.875, 10);
    expect(h.issues.map((i) => [i.id, i.affected, i.denominator])).toEqual([
      ['missing_values', 3, 112],
      ['duplicate_rows', 2, 16],
      ['wrong_or_mixed_types', 1, 7],
      ['outliers', 1, 30],
      ['inconsistent_categories', 2, 3],
      ['structure', 0, 7],
    ]);
  });

  it('asks for the day/month order of Order Date (D13) and nothing else', () => {
    expect(before.ambiguous_date_columns).toEqual(['Order Date']);
    expect(before.ambiguous_number_columns).toEqual([]);
    const col = before.columns.find((c) => c.name === 'Order Date');
    expect(col?.date_order).toMatchObject({ verdict: 'ambiguous', day_first_proof: 0, month_first_proof: 0, ambiguous: 3 });
    const none = buildAutoCleanRecipe(before, {}, { name: 'x', created: '2026-12-11T00:00:00Z', source: recipe.source as never, tokens: healthConfig.tokens.missing });
    expect(none).toEqual({ ok: false, needs: { date_order: ['Order Date'], number_format: [] } });
  });

  it('scores 98.3 after Auto-Clean: 0.92 missing and 0.77 outliers are all that is left', () => {
    const h = applied.profile.health;
    expect(h.score).toBe(98.3);
    expect(h.band).toBe('ready_to_cook');
    expect(h.provisional).toBe(false);
    expect(h.rows).toBe(14);
    expect(h.columns).toBe(7); // is_outlier_Amount is Mise's own column and is never scored
    expect(h.issues.map((i) => [i.id, i.affected, i.denominator])).toEqual([
      ['missing_values', 3, 98],
      ['duplicate_rows', 0, 14],
      ['wrong_or_mixed_types', 0, 7],
      ['outliers', 2, 26],
      ['inconsistent_categories', 0, 3],
      ['structure', 0, 7],
    ]);
    expect(h.issues[0]?.penalty).toBeCloseTo(0.9184, 4);
    expect(h.issues[3]?.penalty).toBeCloseTo(0.7692, 4);
    expect(h.penalty_total).toBeCloseTo(1.6876, 4);
  });

  it('keeps the recipe stable: the effective steps equal the steps Auto-Clean wrote', () => {
    expect(withEffectiveSteps(recipe, applied).steps).toEqual(recipe.steps);
    expect(recipeSchema.safeParse(withEffectiveSteps(recipe, applied)).success).toBe(true);
    expect(applied.steps.map((s) => [s.id, s.rows_before, s.rows_after])).toContainEqual(['s8', 16, 14]);
    expect(applied.steps.every((s) => s.null_after === 0)).toBe(true); // nothing was lost to a failed parse
  });

  it('cleans to 14 rows in file order with the right types and total', async () => {
    const view = await engine.call('previewRows', { step: null, offset: 0, limit: 200 });
    expect(view.total_rows).toBe(14);
    expect(view.rows.map((r) => r[0])).toEqual(Array.from({ length: 14 }, (_, i) => String([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15, 16][i])));
    expect(view.columns.map((c) => c.type)).toEqual(['BIGINT', 'BIGINT', 'DATE', 'VARCHAR', 'VARCHAR', 'VARCHAR', 'BIGINT', 'DECIMAL(6,2)', 'BOOLEAN']);
    const amount = view.columns.findIndex((c) => c.name === 'Amount');
    const total = view.rows.reduce((a, r) => a + Number(r[amount] ?? 0), 0);
    expect(Math.round(total * 100) / 100).toBe(10281.75);
    const flag = view.columns.findIndex((c) => c.name === 'is_outlier_Amount');
    expect(view.rows.filter((r) => r[flag] === 'true').map((r) => r[amount])).toEqual(['48.00', '9999.00']);
  });

  it('matches the golden files', () => {
    expectGolden(dir, 'profile.json', json(before));
    expectGolden(dir, 'score.json', json(scoreJson(before.health)));
    expectGolden(dir, 'score.after.json', json(scoreJson(applied.profile.health)));
    expectGolden(dir, 'recipe.json', json(recipe));
    expectGolden(dir, 'recipe.sql', applied.sql);
  });
});
