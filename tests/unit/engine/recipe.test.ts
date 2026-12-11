// The recipe runner on the real engine: every op, the effective-step rules (D14), replay with its schema check (D13),
// undo, and the replay properties.
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Recipe, RecipeStep } from '../../../src/contracts/recipe.ts';
import { healthConfig } from '../../../src/engine/config/index.ts';
import { buildAutoCleanRecipe } from '../../../src/engine/recipe/autoclean.ts';
import { withEffectiveSteps } from '../../../src/engine/recipe/run.ts';
import { makeEngine, RpcError, toBuffer } from '../../helpers/engine.ts';

type Engine = ReturnType<typeof makeEngine>;
const NONE = { label: 'none', decimal: '.', group: null, source: 'none_needed' } as const;
const DMY = { value: 'dmy', source: 'user', evidence: { day_first: 0, month_first: 0, ambiguous: 1 } } as const;

async function load(e: Engine, text: string) {
  const bytes = new TextEncoder().encode(text);
  const info = await e.call('inspectFile', { bytes: toBuffer(bytes), file_name: 'f.csv', kind: 'csv' });
  const loaded = await e.call('loadFile', { bytes: toBuffer(bytes), file_name: 'f.csv', kind: 'csv', delimiter: info.delimiter, encoding: info.encoding, sheet: null, header_row: info.header_row, sample_rows: null });
  return { info, loaded };
}
function recipeFor(columns: string[], steps: unknown[], extra: Partial<Recipe['source']> = {}): Recipe {
  return {
    mise_recipe: 1,
    name: 'test',
    created: '2026-12-11T00:00:00Z',
    source: { kind: 'csv', delimiter: ',', encoding: 'utf-8', header_row: 1, sheet: null, expected_columns: columns.map((name) => ({ name, type: 'text' as const })), ...extra },
    steps: steps as RecipeStep[],
  };
}
async function run(e: Engine, text: string, steps: unknown[]) {
  const { loaded } = await load(e, text);
  const applied = await e.call('applyRecipe', { recipe: recipeFor(loaded.columns, steps) });
  const view = await e.call('previewRows', { step: null, offset: 0, limit: 200 });
  const names = view.columns.map((c) => c.name);
  const col = (n: string) => view.rows.map((r) => r[names.indexOf(n)]);
  return { applied, view, col, types: Object.fromEntries(view.columns.map((c) => [c.name, c.type])) };
}
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (err) {
    return err instanceof RpcError ? err.error.code : String(err);
  }
};

describe('ops', () => {
  const e = makeEngine();
  const csv = 'id,name,amount,flag,day\n1,a,10,TRUE,2026-11-01\n2,,N/A,false,2026-11-02\n3,c,12.5,x,2026-11-03\n4,d,,,\n';

  it('fill value, fill down and remove_null_rows', async () => {
    const a = await run(e, csv, [
      { id: 's1', op: 'fill', column: 'name', method: 'value', value: '?' },
      { id: 's2', op: 'fill', column: 'amount', method: 'down' },
    ]);
    expect(a.col('name')).toEqual(['a', '?', 'c', 'd']);
    expect(a.col('amount')).toEqual(['10', 'N/A', '12.5', '12.5']); // down fills NULL only; "N/A" is text until nullified
    const b = await run(e, csv, [
      { id: 's1', op: 'nullify_tokens', columns: ['*'], tokens: ['', 'N/A'] },
      { id: 's2', op: 'fill', column: 'amount', method: 'down' },
      { id: 's3', op: 'remove_null_rows', columns: ['name'] },
    ]);
    expect(b.col('amount')).toEqual(['10', '12.5', '12.5']); // down fills the NULL left by "N/A" and the empty cell; row 2 then goes (no name)
    expect(b.applied.steps[2]).toMatchObject({ rows_before: 4, rows_after: 3 });
  });
  it('fill down leaves leading NULLs alone', async () => {
    const a = await run(e, 'v\n\n5\n\n', [{ id: 's1', op: 'fill', column: 'v', method: 'down' }]);
    expect(a.col('v')).toEqual([null, '5', '5']);
  });
  it('cast to boolean counts what it cannot read; cast to date is ISO only; cast to text is exact', async () => {
    const b = await run(e, csv, [{ id: 's1', op: 'cast', column: 'flag', to: 'boolean' }]);
    expect(b.col('flag')).toEqual(['true', 'false', null, null]);
    expect(b.types.flag).toBe('BOOLEAN');
    expect(b.applied.steps[0]?.null_after).toBe(1); // "x" could not be read; the empty cell was already NULL
    const d = await run(e, csv, [{ id: 's1', op: 'cast', column: 'day', to: 'date' }]);
    expect(d.col('day')).toEqual(['2026-11-01', '2026-11-02', '2026-11-03', null]);
    const t = await run(e, csv, [
      { id: 's1', op: 'cast', column: 'day', to: 'date' },
      { id: 's2', op: 'cast', column: 'day', to: 'text' },
    ]);
    expect(t.types.day).toBe('VARCHAR');
  });
  it('rename and remove_columns', async () => {
    const r = await run(e, csv, [
      { id: 's1', op: 'rename', renames: [{ from: 'amount', to: 'Doanh thu' }] },
      { id: 's2', op: 'remove_columns', columns: ['flag', 'day'] },
    ]);
    expect(r.view.columns.map((c) => c.name)).toEqual(['_mise_row', 'id', 'name', 'Doanh thu']);
  });
  it('dedupe on a key keeps the first row in file order', async () => {
    const r = await run(e, 'k,v\na,1\nb,2\na,3\nb,4\n', [{ id: 's1', op: 'dedupe', columns: ['k'] }]);
    expect(r.col('v')).toEqual(['1', '2']);
    expect(r.col('_mise_row')).toEqual(['1', '2']);
  });
  it('fill median and cap use DOUBLE quartiles, keep NULL as NULL, and make a DOUBLE column', async () => {
    const f = await run(e, 'v\n1.00\n1.01\n1.02\n1.03\n\n', [
      { id: 's1', op: 'cast', column: 'v', to: 'decimal', precision: 3, scale: 2, number_format: NONE },
      { id: 's2', op: 'fill', column: 'v', method: 'median' },
    ]);
    expect(Number(f.col('v')[4])).toBeCloseTo(1.015, 12); // quantile_cont on the DECIMAL column would have rounded to 1.01
    expect(f.types.v).toBe('DOUBLE');
    const c = await run(e, 'v\n1\n2\n3\n4\n100\n\n', [
      { id: 's1', op: 'cast', column: 'v', to: 'integer', number_format: NONE },
      { id: 's2', op: 'cap_outliers', column: 'v', method: 'iqr', k: 1.5, recompute: true },
    ]);
    expect(c.col('v')).toEqual(['1.0', '2.0', '3.0', '4.0', '7.0', null]); // Q1=2 Q3=4 hi=7: 100 is capped, NULL stays NULL
    expect(c.types.v).toBe('DOUBLE');
  });
  it('a pinned outlier flag does not recompute', async () => {
    const r = await run(e, 'v\n1\n2\n50\n', [
      { id: 's1', op: 'cast', column: 'v', to: 'integer', number_format: NONE },
      { id: 's2', op: 'flag_outliers', column: 'v', method: 'iqr', k: 1.5, recompute: false, pinned: { lo: 0, hi: 10 } },
    ]);
    expect(r.col('is_outlier_v')).toEqual(['false', 'false', 'true']);
    expect(r.applied.steps[1]?.cells_changed).toBe(1);
  });
  it('rejects a step on a missing column as BAD_RECIPE, without quoting values', async () => {
    const { loaded } = await load(e, csv);
    const err = await e.raw({ v: 1, id: 1, method: 'applyRecipe', params: { recipe: recipeFor(loaded.columns, [{ id: 's1', op: 'trim', columns: ['nope'] }]) } });
    expect(err).toMatchObject({ ok: false, error: { code: 'BAD_RECIPE', details: { step: 's1', column: 'nope' } } });
  });
});

describe('numbers (D14)', () => {
  const e = makeEngine();
  const cast = (label: 'en' | 'eu' | 'space' | 'apostrophe', to = 'decimal', p = 12, s = 3) => ({
    id: 's1',
    op: 'cast',
    column: 'v',
    to,
    ...(to === 'decimal' ? { precision: p, scale: s } : {}),
    number_format: { label, decimal: label === 'en' || label === 'apostrophe' ? '.' : ',', group: label === 'en' ? ',' : label === 'eu' ? '.' : label, source: 'user' },
  });
  it('reads each format strictly: 1,2,3 is never 123, a value that does not fit becomes NULL and is counted', async () => {
    const en = await run(e, 'v\n"1,234.5"\n1\n"1,2,3"\n"12,34,56"\n', [cast('en')]);
    expect(en.col('v')).toEqual(['1234.500', '1.000', null, null]);
    expect(en.applied.steps[0]?.null_after).toBe(2);
    const eu = await run(e, 'v\n"1.234,5"\n"12,5"\n"5.000"\n"1,234.5"\n', [cast('eu')]);
    expect(eu.col('v')).toEqual(['1234.500', '12.500', '5000.000', null]);
    const space = await run(e, `v\n"1 234,5"\n"1\u00a0234,5"\n"1\u202f234,5"\n"1  234"\n"12 34"\n`, [cast('space')]);
    expect(space.col('v')).toEqual(['1234.500', '1234.500', '1234.500', null, null]);
    const apos = await run(e, "v\n\"1'234.5\"\n7\n", [cast('apostrophe')]);
    expect(apos.col('v')).toEqual(['1234.500', '7.000']);
  });
  it('never rounds: an integer step on 2.5 is compiled as DECIMAL(2,1) and says so', async () => {
    const r = await run(e, 'v\n2\n2.5\n', [{ id: 's1', op: 'cast', column: 'v', to: 'integer', number_format: NONE }]);
    expect(r.col('v')).toEqual(['2.0', '2.5']);
    expect(r.applied.steps[0]?.effective).toMatchObject({ to: 'decimal', precision: 2, scale: 1 });
    expect(r.applied.steps[0]?.notes).toEqual(['integer_to_decimal']);
    expect(r.applied.sql).toContain('TRY_CAST(mise_num_none("v") AS DECIMAL(2,1))');
    expect(r.applied.sql).not.toContain('mise_whole');
  });
  it('keeps whole numbers whole (2.0 and 5.00 are 2 and 5), and wide integers as DECIMAL(p,0)', async () => {
    const r = await run(e, 'v\n2.0\n5.00\n', [{ id: 's1', op: 'cast', column: 'v', to: 'integer', number_format: NONE }]);
    expect(r.col('v')).toEqual(['2', '5']);
    expect(r.types.v).toBe('BIGINT');
    const big = await run(e, 'v\n12345678901234567890\n1\n', [{ id: 's1', op: 'cast', column: 'v', to: 'integer', number_format: NONE }]);
    expect(big.types.v).toBe('DECIMAL(20,0)');
    expect(big.applied.steps[0]?.notes).toEqual(['integer_too_wide_to_decimal']);
  });
  it('leading zeros are a code: the column stays text', async () => {
    const r = await run(e, 'v\n007\n4567\n', [{ id: 's1', op: 'cast', column: 'v', to: 'integer', number_format: NONE }]);
    expect(r.col('v')).toEqual(['007', '4567']);
    expect(r.applied.steps[0]?.effective).toMatchObject({ to: 'text' });
    expect(r.applied.steps[0]?.notes).toEqual(['leading_zeros_kept_text']);
  });
  it('widens a stored precision and never narrows it', async () => {
    const r = await run(e, 'v\n1234.567\n', [{ id: 's1', op: 'cast', column: 'v', to: 'decimal', precision: 4, scale: 1, number_format: NONE }]);
    expect(r.applied.steps[0]?.effective).toMatchObject({ precision: 7, scale: 3 });
    expect(r.col('v')).toEqual(['1234.567']);
    const keep = await run(e, 'v\n1\n', [{ id: 's1', op: 'cast', column: 'v', to: 'decimal', precision: 10, scale: 2, number_format: NONE }]);
    expect(keep.applied.steps[0]?.effective).toMatchObject({ precision: 10, scale: 2 });
  });
  it('an ambiguous format (1,234 as en or eu) is a question, never a guess, and is recorded when answered', async () => {
    await load(e, 'Total\n"1,234"\n"5,000"\n12\n');
    const p = await e.call('profile', { step: null });
    expect(p.ambiguous_number_columns).toEqual(['Total']);
    expect(p.health.provisional).toBe(true);
    expect(p.columns[0]?.number_format).toMatchObject({ verdict: 'ambiguous', candidates: ['en', 'eu', 'space'] }); // 1,234 is also 1.234 with a decimal comma
    const o = { name: 'x', created: '2026-12-11T00:00:00Z', source: { kind: 'csv' as const, delimiter: ',', encoding: 'utf-8', header_row: 1, sheet: null }, tokens: healthConfig.tokens.missing };
    expect(buildAutoCleanRecipe(p, {}, o)).toEqual({ ok: false, needs: { date_order: [], number_format: ['Total'] } });
    const done = buildAutoCleanRecipe(p, { number_format: { Total: 'eu' } }, o);
    expect(done.ok && done.recipe.steps[0]).toMatchObject({ op: 'cast', to: 'integer', number_format: { label: 'eu', source: 'user' } });
    if (done.ok) {
      const applied = await e.call('applyRecipe', { recipe: done.recipe });
      expect(applied.profile.health.provisional).toBe(false);
    }
  });
});

describe('dates (D13)', () => {
  const e = makeEngine();
  const step = (formats: string[], order = DMY) => ({ id: 's1', op: 'parse_date', column: 'd', formats, day_month_order: order });
  it('reads padded dates through mise_trim, rejects 2-digit years, keeps the first matching format', async () => {
    const r = await run(e, `d\n"\u00a05/11/2026\u3000"\n5/11/26\n2026-11-05\n31/02/2026\n`, [step(['%Y-%m-%d', '%d/%m/%Y'])]);
    expect(r.col('d')).toEqual(['2026-11-05', null, '2026-11-05', null]); // 5/11/26 has a 2-digit year; 31 February does not exist
    expect(r.applied.steps[0]?.null_after).toBe(2);
  });
  it('profiles every ambiguity case and only blocks on ambiguous or conflict', async () => {
    const verdict = async (values: string[]) => {
      await load(e, 'd\n' + values.map((v) => `"${v}"`).join('\n') + '\n');
      const p = await e.call('profile', { step: null });
      return [p.columns[0]?.date_order?.verdict, p.ambiguous_date_columns.length];
    };
    expect(await verdict(['05/11/2026', '06/11/2026', '10/11/2026'])).toEqual(['ambiguous', 1]);
    expect(await verdict(['05/11/2026', '25/11/2026'])).toEqual(['day_first_evidence', 0]);
    expect(await verdict(['05/11/2026', '11/25/2026'])).toEqual(['month_first_evidence', 0]);
    expect(await verdict(['05/11/2026', '25/11/2026', '11/25/2026'])).toEqual(['conflict', 1]);
    expect(await verdict(['05/05/2026', '12/12/2026'])).toEqual(['indifferent', 0]);
    expect(await verdict(['5.11.2026', '6-11-2026'])).toEqual(['ambiguous', 1]);
    expect(await verdict(['2026-11-01', 'Nov 4 2026'])).toEqual(['none', 0]);
  });
  it('the Health Score does not depend on the order the user will choose', async () => {
    await load(e, 'd\n05/11/2026\n06/11/2026\n');
    const before = (await e.call('profile', { step: null })).health;
    const o = { name: 'x', created: '2026-12-11T00:00:00Z', source: { kind: 'csv' as const, delimiter: ',', encoding: 'utf-8', header_row: 1, sheet: null }, tokens: healthConfig.tokens.missing };
    const p = await e.call('profile', { step: null });
    const dmy = buildAutoCleanRecipe(p, { date_order: { d: 'dmy' } }, o);
    const mdy = buildAutoCleanRecipe(p, { date_order: { d: 'mdy' } }, o);
    expect(dmy.ok && mdy.ok).toBe(true);
    expect(before.issues.find((i) => i.id === 'wrong_or_mixed_types')?.affected).toBe(0);
    const a = dmy.ok ? (await e.call('applyRecipe', { recipe: dmy.recipe })).profile.health.score : -1;
    const b = mdy.ok ? (await e.call('applyRecipe', { recipe: mdy.recipe })).profile.health.score : -2;
    expect(a).toBe(b);
  });
});

describe('replay on a new file (docs/02 replay rules)', () => {
  const sales = readFileSync(new URL('../../golden/sales_messy/input.csv', import.meta.url), 'utf8');
  const e = makeEngine();
  const opts = { name: 'Monthly', created: '2026-12-11T00:00:00Z', source: { kind: 'csv' as const, delimiter: ',', encoding: 'utf-8', header_row: 1, sheet: null }, tokens: healthConfig.tokens.missing };
  async function november() {
    await load(e, sales);
    const p = await e.call('profile', { step: null });
    const built = buildAutoCleanRecipe(p, { date_order: { 'Order Date': 'dmy' } }, opts);
    if (!built.ok) throw new Error('needs answers');
    const applied = await e.call('applyRecipe', { recipe: built.recipe });
    return withEffectiveSteps(built.recipe, applied);
  }
  const header = 'Order ID,Order Date,Customer,Region,Product,Quantity,Amount\n';

  it('runs the saved recipe on next month without asking again', async () => {
    const recipe = await november();
    await load(e, header + '2001,2026-12-01,Lan,North,Tea,2,10.50\n2002,03/12/2026,Minh,north,Tea,1,N/A\n2002,03/12/2026,Minh,north,Tea,1,N/A\n2003,2026-12-05,An,South,Cake,4,"1.5"\n');
    const check = await e.call('checkSchema', { recipe });
    expect(check).toMatchObject({ matches: true, missing: [], extra: [], needs_date_order: [], needs_number_format: [] });
    const applied = await e.call('applyRecipe', { recipe });
    expect(applied.steps.at(-2)).toMatchObject({ id: 's8', rows_before: 4, rows_after: 3 });
    expect(applied.profile.rows).toBe(3);
  });
  it('stops on a renamed column, suggests the match, and runs after the mapping is stored in the recipe', async () => {
    const recipe = await november();
    await load(e, header.replace('Amount', 'amount ') + '2001,2026-12-01,Lan,North,Tea,2,10.50\n');
    const check = await e.call('checkSchema', { recipe });
    expect(check).toMatchObject({ matches: false, missing: ['Amount'], extra: ['amount '], rename_suggestions: [{ expected: 'Amount', actual: 'amount ' }] });
    expect(await code(e.call('applyRecipe', { recipe }))).toBe('SCHEMA_MISMATCH');
    const mapped: Recipe = { ...recipe, source: { ...recipe.source, column_map: [{ expected: 'Amount', actual: 'amount ' }] } };
    expect((await e.call('checkSchema', { recipe: mapped })).matches).toBe(true);
    const applied = await e.call('applyRecipe', { recipe: mapped });
    expect(applied.profile.columns.map((c) => c.name)).toContain('Amount');
  });
  it('stops with NEEDS_DATE_ORDER when the new file contradicts the recorded order, and changes nothing', async () => {
    const recipe = await november();
    await load(e, header + '2001,2026-12-01,Lan,North,Tea,2,10.50\n2002,11/25/2026,Minh,North,Tea,1,5.00\n');
    const check = await e.call('checkSchema', { recipe });
    expect(check.needs_date_order).toEqual(['Order Date']);
    const r = await e.raw({ v: 1, id: 1, method: 'applyRecipe', params: { recipe } });
    expect(r).toMatchObject({ ok: false, error: { code: 'NEEDS_DATE_ORDER', details: { columns: ['Order Date'] } } });
    const view = await e.call('previewRows', { step: 0, offset: 0, limit: 5 });
    expect(view.rows[1]?.[2]).toBe('11/25/2026'); // the loaded text is untouched
  });
  it('stops when a recipe has no recorded order for an ambiguous column, unless the column is kept as text', async () => {
    const recipe = await november();
    const noDate: Recipe = { ...recipe, steps: recipe.steps.filter((s) => s.op !== 'parse_date') };
    await load(e, header + '2001,05/12/2026,Lan,North,Tea,2,10.50\n2002,06/12/2026,Minh,North,Tea,1,5.00\n');
    expect((await e.call('checkSchema', { recipe: noDate })).needs_date_order).toEqual(['Order Date']);
    expect(await code(e.call('applyRecipe', { recipe: noDate }))).toBe('NEEDS_DATE_ORDER');
    const kept: Recipe = { ...noDate, source: { ...noDate.source, expected_columns: noDate.source.expected_columns.map((c) => (c.name === 'Order Date' ? { name: c.name, type: 'text' as const, keep_as_text: true as const } : c)) } };
    expect((await e.call('checkSchema', { recipe: kept })).needs_date_order).toEqual([]);
  });
  it('stops when a number column no longer fits its recorded format', async () => {
    const recipe = await november();
    await load(e, header + '2001,2026-12-01,Lan,North,Tea,2,"1.234,5"\n2002,2026-12-02,Minh,North,Tea,1,"2.000,5"\n');
    expect((await e.call('checkSchema', { recipe })).needs_number_format).toEqual(['Amount']);
    const r = await e.raw({ v: 1, id: 1, method: 'applyRecipe', params: { recipe } });
    expect(r).toMatchObject({ ok: false, error: { code: 'SCHEMA_MISMATCH', details: { needs_number_format: ['Amount'] } } });
  });
  it('a decimal never turns into a rounded integer on a later file', async () => {
    const recipe = await november();
    await load(e, header + '2001,2026-12-01,Lan,North,Tea,2.5,10.00\n');
    const applied = await e.call('applyRecipe', { recipe });
    const q = applied.steps.find((s) => s.id === 's6');
    expect(q?.effective).toMatchObject({ to: 'decimal', precision: 2, scale: 1 });
    const view = await e.call('previewRows', { step: null, offset: 0, limit: 5 });
    expect(view.rows[0]?.[view.columns.findIndex((c) => c.name === 'Quantity')]).toBe('2.5');
  });
});

describe('undo and step tables', () => {
  it('goToStep switches steps and rebuilds the ones that were dropped', async () => {
    const e = makeEngine();
    const sales = readFileSync(new URL('../../golden/sales_messy/input.csv', import.meta.url), 'utf8');
    await load(e, sales);
    const p = await e.call('profile', { step: null });
    const built = buildAutoCleanRecipe(p, { date_order: { 'Order Date': 'dmy' } }, { name: 'x', created: '2026-12-11T00:00:00Z', source: { kind: 'csv', delimiter: ',', encoding: 'utf-8', header_row: 1, sheet: null }, tokens: healthConfig.tokens.missing });
    if (!built.ok) throw new Error('needs answers');
    await e.call('applyRecipe', { recipe: built.recipe });
    expect(await e.call('goToStep', { step: 3 })).toEqual({ step: 3, rows: 16 });
    expect(await e.call('goToStep', { step: 8 })).toEqual({ step: 8, rows: 14 });
    expect((await e.call('previewRows', { step: 2, offset: 0, limit: 3 })).rows).toHaveLength(3);
    const at0 = await e.call('profile', { step: 0 });
    expect(at0.health.score).toBe(86.1);
    const at9 = await e.call('profile', { step: 9 });
    expect(at9.health.score).toBe(98.3);
    expect(await code(e.call('goToStep', { step: 99 }))).toBe('BAD_PARAMS');
    expect((await e.call('previewRows', { step: null, offset: 10, limit: 200 })).rows).toHaveLength(4);
  });
});

describe('replay properties', () => {
  it('replaying a recipe twice gives the same SQL, rows and score (property)', async () => {
    const e = makeEngine();
    const region = fc.constantFrom('North', 'north', ' South ', 'NORTH', 'East');
    const amount = fc.oneof(fc.integer({ min: 0, max: 999 }).map(String), fc.double({ min: 0, max: 999, noNaN: true }).map((d) => d.toFixed(2)), fc.constant('N/A'), fc.constant(''));
    const row = fc.tuple(fc.integer({ min: 1, max: 30 }), region, amount);
    await fc.assert(
      fc.asyncProperty(fc.array(row, { minLength: 3, maxLength: 25 }), async (rows) => {
        const text = 'Order ID,Region,Amount\n' + rows.map(([id, r, a]) => `${id},${r},${a}`).join('\n') + '\n';
        await load(e, text);
        const p = await e.call('profile', { step: null });
        const built = buildAutoCleanRecipe(p, {}, { name: 'p', created: '2026-12-11T00:00:00Z', source: { kind: 'csv', delimiter: ',', encoding: 'utf-8', header_row: 1, sheet: null }, tokens: healthConfig.tokens.missing });
        if (!built.ok) return; // an ambiguous number format is a question, not a run
        const a = await e.call('applyRecipe', { recipe: built.recipe });
        const b = await e.call('applyRecipe', { recipe: built.recipe });
        expect(b.sql).toBe(a.sql);
        expect(b.profile.rows).toBe(a.profile.rows);
        expect(b.profile.health.score).toBe(a.profile.health.score);
        expect(b.steps.map((s) => s.rows_after)).toEqual(a.steps.map((s) => s.rows_after));
        // the effective recipe replays to the same result as the recipe it came from
        const c = await e.call('applyRecipe', { recipe: withEffectiveSteps(built.recipe, a) });
        expect(c.profile.health.score).toBe(a.profile.health.score);
        // the score is in range and never claims more rows than the file had
        expect(a.profile.health.score).toBeGreaterThanOrEqual(0);
        expect(a.profile.health.score).toBeLessThanOrEqual(100);
        expect(a.profile.rows).toBeLessThanOrEqual(rows.length);
      }),
      { numRuns: 12 },
    );
  }, 120_000);
});
