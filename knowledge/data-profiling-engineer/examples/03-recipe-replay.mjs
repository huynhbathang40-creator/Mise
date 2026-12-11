// Example 3: a Cleaning Recipe is data. Compile it to one SQL table per step, replay it on next
// month's file after a schema check, and recompute thresholds (IQR) on the new data. Fields per ADR 0007 / D13 / D14.
// Run: node knowledge/_harness/run-browser.cjs knowledge/data-profiling-engineer/examples/03-recipe-replay.mjs
const q = id => '"' + String(id).replaceAll('"', '""') + '"';          // SQL identifier escaping
const lit = v => "'" + String(v).replaceAll("'", "''") + "'";            // SQL string literal escaping

import { MISE_TRIM } from './04-engine-gotchas.mjs';

// Recipe shape per ADR 0007 (updated 2026-12-11): logical types, parse_date with an ordered `formats` list and a
// recorded `day_month_order`, cast with a recorded `number_format`, trim with the explicit 25-char set (mise_trim).
export const recipe = {
  mise_recipe: 1,
  name: 'Monthly orders',
  source: { kind: 'csv', expected_columns: [
    { name: 'Order ID', type: 'text' }, { name: 'Order Date', type: 'date' },
    { name: 'Region', type: 'text' }, { name: 'Amount', type: 'decimal' } ] },
  steps: [
    { id: 's1', op: 'trim', columns: ['Region'] },
    { id: 's2', op: 'nullify_tokens', columns: ['Amount', 'Region'], tokens: ['', 'N/A', '-'] },
    { id: 's3', op: 'standardize_case', column: 'Region', to: 'upper' },
    { id: 's4', op: 'parse_date', column: 'Order Date', formats: ['%d/%m/%Y'],
      day_month_order: { value: 'dmy', source: 'user', evidence: { day_first: 0, month_first: 0, ambiguous: 5 } } },
    { id: 's5', op: 'cast', column: 'Amount', to: 'decimal', precision: 4, scale: 1,
      number_format: { label: 'eu', decimal: ',', group: '.', source: 'evidence' } },
    { id: 's6', op: 'dedupe', columns: null },
    { id: 's7', op: 'flag_outliers', column: 'Amount', method: 'iqr', k: 1.5, recompute: true },
  ],
};

// The checks ADR 0007 puts in the zod schema, reduced to what this example needs.
const NUMERIC_DM = /%d.%m|%m.%d/;
export function validateRecipe(r) {
  for (const s of r.steps.filter((s) => s.op === 'parse_date')) {
    const numeric = s.formats.filter((f) => NUMERIC_DM.test(f));
    const orders = new Set(numeric.map((f) => (f.indexOf('%d') < f.indexOf('%m') ? 'dmy' : 'mdy')));
    if (orders.size > 1) throw new Error('BAD_RECIPE: both day/month orders in one formats list (a silent guess)');
    const v = s.day_month_order?.value;
    if (numeric.length && v !== 'dmy' && v !== 'mdy') throw new Error('NEEDS_DATE_ORDER: ' + s.column);
    if (numeric.length && !orders.has(v)) throw new Error('BAD_RECIPE: day_month_order disagrees with formats');
  }
  if (r.steps.some((s) => s.op === 'cast' && !['integer', 'decimal', 'date', 'text', 'boolean'].includes(s.to)))
    throw new Error('BAD_RECIPE: cast.to must be a logical type');
}

// Strict number grammar (docs/02 "Numbers"): a value that does not fit becomes NULL, never "repaired".
const esc = (ch) => ch.replace(/[.^$*+?()[\]{}|\\]/g, '\\$&');
function numberExpr(col, nf) {
  const G = nf.group ? esc(nf.group) : null, D = esc(nf.decimal);
  const grammar = `[+-]?(${G ? `\\d{1,3}(${G}\\d{3})+|` : ''}\\d+)(${D}\\d+)?`;
  let canon = col;
  if (nf.group) canon = `replace(${canon}, ${lit(nf.group)}, '')`;
  if (nf.decimal !== '.') canon = `replace(${canon}, ${lit(nf.decimal)}, '.')`;
  return `CASE WHEN regexp_full_match(${col}, ${lit(grammar)}) THEN ${canon} END`;
}

// One emitter per op: SELECT list over the previous step. Unknown ops throw (never silently skip).
export function compileStep(step, cols) {
  const sel = (fn) => cols.map(c => (fn(c) ?? q(c)) + (fn(c) ? ' AS ' + q(c) : '')).join(', ');
  switch (step.op) {
    case 'trim': return `SELECT ${sel(c => step.columns.includes(c) ? `mise_trim(${q(c)})` : null)} FROM prev`;
    case 'nullify_tokens': return `SELECT ${sel(c => step.columns.includes(c)
      ? `CASE WHEN mise_trim(${q(c)}) IN (${step.tokens.map(lit).join(', ')}) THEN NULL ELSE ${q(c)} END` : null)} FROM prev`;
    case 'standardize_case': return `SELECT ${sel(c => c === step.column ? `${step.to}(${q(c)})` : null)} FROM prev`;
    case 'parse_date': return `SELECT ${sel(c => c === step.column
      ? `try_strptime(${q(c)}, [${step.formats.map(lit).join(', ')}])::DATE` : null)} FROM prev`;
    case 'cast': {
      if (step.to !== 'decimal') throw new Error('this example only emits decimal casts');
      const p = Number(step.precision), s = Number(step.scale);
      return `SELECT ${sel(c => c === step.column ? `CAST(${numberExpr(q(c), step.number_format)} AS DECIMAL(${p},${s}))` : null)} FROM prev`;
    }
    case 'dedupe': return `SELECT DISTINCT * FROM prev`;
    case 'flag_outliers': {
      const c = `${q(step.column)}::DOUBLE`, k = Number(step.k);           // DOUBLE: see example 04, finding 1
      return `WITH f AS (SELECT quantile_cont(${c}, 0.25) q1, quantile_cont(${c}, 0.75) q3 FROM prev)
              SELECT prev.*, (${c} < q1 - ${k} * (q3 - q1) OR ${c} > q3 + ${k} * (q3 - q1)) AS ${q('is_outlier_' + step.column)}
              FROM prev, f`;
    }
    default: throw new Error('Unknown recipe op: ' + step.op);
  }
}

async function columns(conn, table) {
  return (await conn.query(`DESCRIBE ${q(table)}`)).toArray().map(r => r.column_name);
}

export function schemaCheck(expected, actual) {
  const exp = expected.map(c => c.name);
  return { missing: exp.filter(c => !actual.includes(c)), extra: actual.filter(c => !exp.includes(c)) };
}

async function replay(db, conn, name, csv, renames = {}) {
  await db.registerFileText(name, csv);
  await conn.query(`CREATE OR REPLACE TABLE step_0 AS SELECT * FROM read_csv(${lit(name)}, header = true, all_varchar = true)`);
  for (const [from, to] of Object.entries(renames)) await conn.query(`ALTER TABLE step_0 RENAME ${q(from)} TO ${q(to)}`);
  const check = schemaCheck(recipe.source.expected_columns, await columns(conn, 'step_0'));
  if (check.missing.length) return { check };                         // stop: ask the user for a rename mapping
  for (let i = 0; i < recipe.steps.length; i++) {
    const sql = compileStep(recipe.steps[i], await columns(conn, `step_${i}`)).replaceAll('FROM prev', `FROM step_${i} AS prev`)
      .replace('FROM prev,', `FROM step_${i} AS prev,`);
    await conn.query(`CREATE OR REPLACE TABLE step_${i + 1} AS ${sql}`);
  }
  const last = `step_${recipe.steps.length}`;
  const r = (await conn.query(`SELECT count(*)::INT n, sum("Amount")::DOUBLE total, count(*) FILTER (WHERE is_outlier_Amount)::INT outliers,
                               string_agg(DISTINCT "Region", ',' ORDER BY "Region") regions FROM ${last}`)).toArray()[0].toJSON();
  return { check, ...r };
}

export default async function ({ db }) {
  const conn = await db.connect();
  try {
    validateRecipe(recipe);
    await conn.query(MISE_TRIM);
    const nov = 'Order ID,Order Date,Region,Amount\n1,01/11/2026, north ,"10,5"\n2,02/11/2026,North,20\n2,02/11/2026,North,20\n3,03/11/2026,South,N/A\n4,04/11/2026,south,12\n5,05/11/2026,-,900\n';
    // December: the export renamed "Amount" to "Doanh thu" -> schema check must catch it.
    const dec = 'Order ID,Order Date,Region,Doanh thu\n6,01/12/2026,North,30\n7,02/12/2026,South,31\n8,03/12/2026,South,29\n9,04/12/2026,north,32\n';
    const r1 = await replay(db, conn, 'nov.csv', nov);
    const r2a = await replay(db, conn, 'dec.csv', dec);                         // blocked by schema check
    const r2b = await replay(db, conn, 'dec.csv', dec, { 'Doanh thu': 'Amount' }); // user supplied the mapping
    const bad = (patch) => { try { validateRecipe({ steps: [{ ...recipe.steps[3], ...patch }] }); return 'accepted'; } catch (e) { return e.message.split(':')[0]; } };
    const schema = { no_order: bad({ day_month_order: undefined }), both_orders: bad({ formats: ['%d/%m/%Y', '%m/%d/%Y'] }),
      disagrees: bad({ formats: ['%m/%d/%Y'] }), double_cast: (() => { try { validateRecipe({ steps: [{ op: 'cast', to: 'double' }] }); return 'accepted'; } catch (e) { return e.message.split(':')[0]; } })() };
    const pass = schema.no_order === 'NEEDS_DATE_ORDER' && schema.both_orders === 'BAD_RECIPE' && schema.disagrees === 'BAD_RECIPE'
      && schema.double_cast === 'BAD_RECIPE' && r1.n === 5 && r1.total === 942.5 && r1.outliers === 1 && r1.regions === 'NORTH,SOUTH'
      && r2a.check.missing[0] === 'Amount' && r2a.n === undefined
      && r2b.n === 4 && r2b.total === 122 && r2b.outliers === 0;
    return { pass, schema, november: r1, december_without_mapping: r2a, december_with_mapping: r2b };
  } finally { await conn.close(); }
}
