// SQL/M parity goldens, M side (docs/04 §5.6 checks 2 and 3; docs/09 §6). For every case folder:
//  2. the M emitter's text equals `recipe.pq` (byte-identical, emitted twice: pure);
//  3. the JavaScript mirror of that M run on `input.csv` gives `m-mirror.csv`, and equals `expected.csv` (DuckDB's
//     cells through recipe.sql) once data-profiling-engineer's SQL side writes it.
// Update goldens only deliberately: `npx vitest -u tests/golden/parity` and read the diff.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { recipeSchema } from '../../../src/contracts/recipe.ts';
import { emitRecipeM } from '../../../src/gen/m/recipe.ts';
import { type Cell, readCsv, runRecipeM } from './m-mirror.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const cases = readdirSync(here).filter(
  (d) =>
    statSync(path.join(here, d)).isDirectory() && existsSync(path.join(here, d, 'recipe.json')),
);

function canonical(c: Cell): string {
  if (c === null) return '';
  if (typeof c === 'object') return c.date;
  if (typeof c === 'number') return Object.is(c, -0) ? '0' : String(c);
  if (typeof c === 'boolean') return c ? 'true' : 'false';
  return /[",\r\n]|^$/.test(c) ? `"${c.replaceAll('"', '""')}"` : c;
}

const loadRecipe = (c: string) =>
  recipeSchema.parse(JSON.parse(readFileSync(path.join(here, c, 'recipe.json'), 'utf8')));

describe('parity cases exist', () => {
  it('has the M cases', () => {
    expect(cases).toEqual(
      expect.arrayContaining([
        'sales_messy',
        'date_mdy',
        'num_eu_space',
        'int_vs_decimal',
        'trim_nullify',
        'dedupe_fill_cap',
        'xlsx_names',
      ]),
    );
  });
});

describe.each(cases)('parity case %s (M)', (c) => {
  const recipe = loadRecipe(c);

  it('recipe.pq golden, emitted twice identically', async () => {
    const a = emitRecipeM(recipe);
    expect(emitRecipeM(recipe)).toBe(a);
    await expect(a).toMatchFileSnapshot(path.join(here, c, 'recipe.pq'));
  });

  const input = path.join(here, c, 'input.csv');
  it.skipIf(!existsSync(input))('JavaScript mirror of the M on input.csv', async () => {
    const { table, types } = runRecipeM(recipe, readCsv(readFileSync(input, 'utf8')));
    const typeRow = table.columns.map(
      (n) => types[n] ?? (n.startsWith('is_outlier_') ? 'type logical' : 'type text'),
    );
    const csv = [table.columns.map(canonical), typeRow, ...table.rows.map((r) => r.map(canonical))]
      .map((r) => r.join(','))
      .join('\n');
    await expect(csv + '\n').toMatchFileSnapshot(path.join(here, c, 'm-mirror.csv'));
    const expected = path.join(here, c, 'expected.csv');
    if (existsSync(expected)) expect(csv + '\n').toBe(readFileSync(expected, 'utf8'));
  });
});

describe('sales_messy: the interview 03 numbers (docs/04 §5.3)', () => {
  it('14 rows, Total Amount 10,281.75, 2 outliers (48 and 9999), Int64 ids', () => {
    const recipe = loadRecipe('sales_messy');
    const { table, types } = runRecipeM(
      recipe,
      readCsv(readFileSync(path.join(here, 'sales_messy', 'input.csv'), 'utf8')),
    );
    const col = (n: string) => table.rows.map((r) => r[table.columns.indexOf(n)]);
    expect(table.rows).toHaveLength(14);
    const sum = col('Amount').reduce<number>((s, v) => s + (typeof v === 'number' ? v : 0), 0);
    expect(sum.toFixed(2)).toBe('10281.75');
    const flagged = table.rows.filter(
      (r) => r[table.columns.indexOf('is_outlier_Amount')] === true,
    );
    expect(flagged.map((r) => r[table.columns.indexOf('Amount')])).toEqual([48, 9999]);
    expect(types).toMatchObject({
      'Order ID': 'Int64.Type',
      Quantity: 'Int64.Type',
      Amount: 'type number',
      'Order Date': 'date',
    });
    expect(col('Order Date')).toContainEqual({ date: '2026-11-05' });
    expect(col('Region')).not.toContain('north');
  });
});
