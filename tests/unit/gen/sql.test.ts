// Unit tests for the SQL emitter (src/gen/sql): pure text, no DuckDB. Execution is covered in tests/unit/engine.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { TRIM_CHARS, recipeStepSchema, type RecipeStep } from '../../../src/contracts/recipe.ts';
import {
  NUMBER_GRAMMAR,
  SqlEmitError,
  allMacrosSql,
  compileLoadSql,
  compileRecipeSql,
  compileStepBody,
  lit,
  macroSql,
  macrosFor,
  num,
  q,
  stepOutputColumns,
  trimClassBody,
  type ColInfo,
} from '../../../src/gen/sql/index.ts';

const cols: ColInfo[] = [
  { name: 'Order ID', text: true },
  { name: 'Customer', text: true },
  { name: 'Amount', text: true },
  { name: 'Day', text: false },
];
const step = (s: unknown): RecipeStep => recipeStepSchema.parse(s);
const body = (s: unknown, c: readonly ColInfo[] = cols) => compileStepBody(step(s), c, 'step_1');

describe('escaping', () => {
  it('doubles quotes in identifiers and literals', () => {
    expect(q('Am "x"')).toBe('"Am ""x"""');
    expect(lit("it's")).toBe("'it''s'");
  });
  it('keeps spaces, newlines, emoji and Vietnamese diacritics inside the quotes', () => {
    for (const name of ['Order ID', 'a\nb', '🍜 Phở', 'Doanh thu (VNĐ)', '#"[x]']) {
      const quoted = q(name);
      expect(quoted.startsWith('"') && quoted.endsWith('"')).toBe(true);
      expect(quoted.slice(1, -1).replaceAll('""', '"')).toBe(name);
    }
  });
  it('round-trips any string (property)', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (s) => {
        expect(q(s).slice(1, -1).replaceAll('""', '"')).toBe(s);
        expect(lit(s).slice(1, -1).replaceAll("''", "'")).toBe(s);
      }),
    );
  });
  it('writes numbers without an exponent', () => {
    expect(num(1e21)).toBe('1000000000000000000000');
    expect(num(1e-7)).toBe('0.0000001');
    expect(num(-2.5e-9)).toBe('-0.0000000025');
    expect(num(-0)).toBe('0');
    expect(num(1.5)).toBe('1.5');
    expect(() => num(Number.NaN)).toThrow(SqlEmitError);
  });
  it('never throws on any column name in a trim step (property)', () => {
    fc.assert(
      // eslint-disable-next-line no-control-regex -- the recipe schema rejects these characters; the property skips them
      fc.property(fc.string({ minLength: 1, maxLength: 40 }).filter((s) => !/[\u0000-\u0008\u000e-\u001f\u007f]/.test(s)), (name) => {
        const sql = compileStepBody(step({ id: 's1', op: 'trim', columns: [name] }), [{ name, text: true }], 'step_0');
        expect(sql).toContain(`mise_trim(${q(name)}) AS ${q(name)}`);
      }),
    );
  });
});

describe('macros (docs/02 "Trim", "Numbers")', () => {
  it('the trim class is the 25 White_Space code points, as ranges', () => {
    expect(TRIM_CHARS).toHaveLength(25);
    expect(trimClassBody()).toBe(
      '\\x{9}-\\x{d}\\x{20}\\x{85}\\x{a0}\\x{1680}\\x{2000}-\\x{200a}\\x{2028}\\x{2029}\\x{202f}\\x{205f}\\x{3000}',
    );
    expect(macroSql('mise_trim')).toContain("'^[" + trimClassBody() + "]+|[" + trimClassBody() + "]+$', '', 'g');");
  });
  it('emits the five number macros from one grammar table', () => {
    expect(macroSql('mise_num_en')).toBe(
      "CREATE OR REPLACE MACRO mise_num_en(x) AS CASE WHEN regexp_full_match(mise_trim(x), '[+-]?(\\d{1,3}(,\\d{3})+|\\d+)(\\.\\d+)?') THEN replace(mise_trim(x), ',', '') END;",
    );
    expect(macroSql('mise_num_eu')).toContain("replace(replace(mise_trim(x), '.', ''), ',', '.')");
    expect(macroSql('mise_num_space')).toContain("regexp_replace(mise_trim(x), '[ \\x{a0}\\x{202f}]', '', 'g')");
    expect(macroSql('mise_num_apostrophe')).toContain("replace(mise_trim(x), '''', '')");
    expect(NUMBER_GRAMMAR.none).toBe('[+-]?\\d+(\\.\\d+)?');
  });
  it('lists only the macros a recipe uses, trim first', () => {
    const steps = [
      step({ id: 's1', op: 'cast', column: 'A', to: 'integer', number_format: { label: 'eu', decimal: ',', group: '.', source: 'user' } }),
      step({ id: 's2', op: 'standardize_case', columns: ['B'], case: 'upper' }),
    ];
    expect(macrosFor(steps)).toEqual(['mise_trim', 'mise_num_eu', 'mise_whole', 'mise_upper']);
    expect(macrosFor([])).toEqual(['mise_trim']);
    expect(allMacrosSql()).toHaveLength(10);
  });
});

describe('step bodies', () => {
  it('trim reads the 25-character macro, never bare trim()', () => {
    expect(body({ id: 's1', op: 'trim', columns: ['Customer'] })).toBe('SELECT * REPLACE (\n  mise_trim("Customer") AS "Customer"\n)\nFROM step_1');
  });
  it('nullify compares the trimmed value and casts non-text columns for the macro', () => {
    const sql = body({ id: 's1', op: 'nullify_tokens', columns: ['*'], tokens: ['', "N'A", '-'] });
    expect(sql).toContain(`CASE WHEN mise_trim("Customer") IN ('', 'N''A', '-') THEN NULL ELSE "Customer" END AS "Customer"`);
    expect(sql).toContain('mise_trim("Day"::VARCHAR)');
  });
  it('parse_date tries each format in the recipe order behind the year guard', () => {
    expect(
      body({ id: 's1', op: 'parse_date', column: 'Amount', formats: ['%Y-%m-%d', '%d/%m/%Y'], day_month_order: { value: 'dmy', source: 'user', evidence: { day_first: 0, month_first: 0, ambiguous: 2 } } }),
    ).toBe(
      `SELECT * REPLACE (\n  COALESCE(mise_year_ok(try_strptime(mise_trim("Amount"), '%Y-%m-%d')), mise_year_ok(try_strptime(mise_trim("Amount"), '%d/%m/%Y')))::DATE AS "Amount"\n)\nFROM step_1`,
    );
  });
  it('cast: integer is the guarded whole cast, decimal keeps p and s, never a bare TRY_CAST to BIGINT', () => {
    const nf = { label: 'en', decimal: '.', group: ',', source: 'evidence' };
    expect(body({ id: 's1', op: 'cast', column: 'Amount', to: 'integer', number_format: nf })).toContain('mise_whole(mise_num_en("Amount")) AS "Amount"');
    expect(body({ id: 's1', op: 'cast', column: 'Amount', to: 'decimal', precision: 6, scale: 2, number_format: nf })).toContain(
      'TRY_CAST(mise_num_en("Amount") AS DECIMAL(6,2)) AS "Amount"',
    );
  });
  it('cast to text, boolean and date use their own strict rules', () => {
    expect(body({ id: 's1', op: 'cast', column: 'Day', to: 'text' })).toContain('CAST("Day" AS VARCHAR) AS "Day"');
    expect(body({ id: 's1', op: 'cast', column: 'Amount', to: 'boolean' })).toContain('mise_bool("Amount") AS "Amount"');
    expect(body({ id: 's1', op: 'cast', column: 'Amount', to: 'date' })).toContain(`mise_year_ok(try_strptime(mise_trim("Amount"), '%Y-%m-%d'))::DATE`);
    expect(macrosFor([step({ id: 's1', op: 'cast', column: 'Amount', to: 'boolean' })])).toEqual(['mise_trim', 'mise_bool']);
  });
  it('dedupe keeps the first row by _mise_row, for all columns or a key', () => {
    expect(body({ id: 's1', op: 'dedupe', columns: null })).toBe(
      'SELECT * FROM step_1\nQUALIFY row_number() OVER (PARTITION BY "Order ID", "Customer", "Amount", "Day" ORDER BY _mise_row) = 1\nORDER BY _mise_row',
    );
    expect(body({ id: 's1', op: 'dedupe', columns: ['Order ID'] })).toContain('PARTITION BY "Order ID" ORDER BY _mise_row');
  });
  it('fill median is taken on DOUBLE and keeps order', () => {
    expect(body({ id: 's1', op: 'fill', column: 'Amount', method: 'median' })).toBe(
      'WITH m AS (SELECT quantile_cont("Amount"::DOUBLE, 0.5) AS _mise_med FROM step_1)\nSELECT step_1.* REPLACE (COALESCE("Amount"::DOUBLE, m._mise_med) AS "Amount")\nFROM step_1, m\nORDER BY _mise_row',
    );
  });
  it('fill value writes a text literal for text columns and a number for number columns', () => {
    expect(body({ id: 's1', op: 'fill', column: 'Customer', method: 'value', value: 'N/A' })).toContain(`COALESCE("Customer", 'N/A')`);
    expect(body({ id: 's1', op: 'fill', column: 'Customer', method: 'value', value: 5 })).toContain(`COALESCE("Customer", '5')`);
    expect(body({ id: 's1', op: 'fill', column: 'Day', method: 'value', value: 1e21 })).toContain('COALESCE("Day", 1000000000000000000000)');
    expect(body({ id: 's1', op: 'fill', column: 'Day', method: 'value', value: "o'k" })).toContain(`COALESCE("Day", 'o''k')`);
  });
  it('fill down carries the last value forward in file order and leaves leading NULLs', () => {
    expect(body({ id: 's1', op: 'fill', column: 'Customer', method: 'down' })).toBe(
      'SELECT * REPLACE (last_value("Customer" IGNORE NULLS) OVER (ORDER BY _mise_row ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS "Customer")\nFROM step_1\nORDER BY _mise_row',
    );
  });
  it('remove_null_rows drops a row when any listed column is NULL', () => {
    expect(body({ id: 's1', op: 'remove_null_rows', columns: ['Customer', 'Amount'] })).toBe(
      'SELECT * FROM step_1\nWHERE "Customer" IS NOT NULL AND "Amount" IS NOT NULL\nORDER BY _mise_row',
    );
  });
  it('flag is strict, cap keeps NULL as NULL, both use the fence order of the M text', () => {
    const flag = body({ id: 's1', op: 'flag_outliers', column: 'Amount', method: 'iqr', k: 1.5, recompute: true });
    expect(flag).toContain('("Amount"::DOUBLE < f._mise_q1 - 1.5*(f._mise_q3-f._mise_q1) OR "Amount"::DOUBLE > f._mise_q3 + 1.5*(f._mise_q3-f._mise_q1)) AS "is_outlier_Amount"');
    const cap = body({ id: 's1', op: 'cap_outliers', column: 'Amount', method: 'iqr', k: 1.5, recompute: true });
    expect(cap).toContain('CASE WHEN "Amount" IS NULL THEN NULL ELSE LEAST(GREATEST("Amount"::DOUBLE, f._mise_q1 - 1.5*(f._mise_q3-f._mise_q1)), f._mise_q3 + 1.5*(f._mise_q3-f._mise_q1)) END');
    const pinned = body({ id: 's1', op: 'flag_outliers', column: 'Amount', method: 'iqr', k: 1.5, recompute: false, pinned: { lo: -2.5, hi: 40 } });
    expect(pinned).toContain('("Amount"::DOUBLE < -2.5 OR "Amount"::DOUBLE > 40)');
    expect(pinned).not.toContain('quantile_cont');
  });
  it('rename and remove_columns use star modifiers; removing every column is refused', () => {
    expect(body({ id: 's1', op: 'rename', renames: [{ from: 'Amount', to: 'Doanh thu' }] })).toBe('SELECT * RENAME ("Amount" AS "Doanh thu")\nFROM step_1');
    expect(body({ id: 's1', op: 'remove_columns', columns: ['Day'] })).toBe('SELECT * EXCLUDE ("Day")\nFROM step_1');
    expect(() => body({ id: 's1', op: 'remove_columns', columns: ['Order ID', 'Customer', 'Amount', 'Day'] })).toThrow(SqlEmitError);
  });
  it('a step that names a missing column is an emit error with the step id', () => {
    try {
      body({ id: 's7', op: 'trim', columns: ['Nope'] });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(SqlEmitError);
      expect((e as SqlEmitError).stepId).toBe('s7');
    }
  });
  it('is deterministic: same step and columns give identical text', () => {
    const s = { id: 's1', op: 'dedupe', columns: null };
    expect(body(s)).toBe(body(s));
  });
});

describe('column tracking', () => {
  it('follows types and names through the ops', () => {
    const nf = { label: 'none', decimal: '.', group: null, source: 'none_needed' };
    expect(stepOutputColumns(step({ id: 's1', op: 'cast', column: 'Amount', to: 'integer', number_format: nf }), cols).find((c) => c.name === 'Amount')?.text).toBe(false);
    expect(stepOutputColumns(step({ id: 's1', op: 'cast', column: 'Day', to: 'text' }), cols).find((c) => c.name === 'Day')?.text).toBe(true);
    expect(stepOutputColumns(step({ id: 's1', op: 'flag_outliers', column: 'Amount', method: 'iqr', k: 1.5, recompute: true }), cols).map((c) => c.name)).toContain('is_outlier_Amount');
    expect(stepOutputColumns(step({ id: 's1', op: 'rename', renames: [{ from: 'Amount', to: 'X' }] }), cols).map((c) => c.name)).toContain('X');
    expect(stepOutputColumns(step({ id: 's1', op: 'remove_columns', columns: ['Day'] }), cols).map((c) => c.name)).not.toContain('Day');
  });
});

describe('recipe.sql', () => {
  it('starts with the macros it uses, then one table per step', () => {
    const sql = compileRecipeSql(
      { name: 'T\nest', steps: [step({ id: 's1', op: 'trim', columns: ['Customer'] }), step({ id: 's2', op: 'dedupe', columns: null })] },
      cols,
    );
    const lines = sql.split('\n');
    expect(lines[0]).toBe('-- Mise cleaning recipe: T est');
    expect(sql).toContain('CREATE OR REPLACE MACRO mise_trim(x)');
    expect(sql).not.toContain('mise_upper');
    expect(sql).toContain('-- s1: trim "Customer"\nCREATE OR REPLACE TABLE step_1 AS');
    expect(sql).toContain('FROM step_1\nQUALIFY');
    expect(sql).toContain('-- final table: step_2');
  });
  it('compiles the load statement with names, skip and sample', () => {
    expect(compileLoadSql({ path: 'in.csv', delimiter: ';', headerRow: 3, names: ['A', "B'c"], sampleRows: 100 })).toBe(
      `CREATE OR REPLACE TABLE step_0 AS\nSELECT row_number() OVER () AS _mise_row, * FROM read_csv('in.csv', header = true, skip = 2, delim = ';', names = ['A', 'B''c'], all_varchar = true, null_padding = true, parallel = false)\nLIMIT 100`,
    );
  });
});
