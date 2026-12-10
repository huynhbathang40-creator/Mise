// Example 3: a Cleaning Recipe is data. Compile it to one SQL table per step, replay it on next
// month's file after a schema check, and recompute thresholds (IQR) on the new data.
// Run: node knowledge/_harness/run-browser.cjs knowledge/data-profiling-engineer/examples/03-recipe-replay.mjs
const q = id => '"' + String(id).replaceAll('"', '""') + '"';          // SQL identifier escaping
const lit = v => "'" + String(v).replaceAll("'", "''") + "'";            // SQL string literal escaping

export const recipe = {
  mise_recipe: 1,
  name: 'Monthly orders',
  source: { kind: 'csv', expected_columns: [
    { name: 'Order ID', type: 'varchar' }, { name: 'Order Date', type: 'varchar' },
    { name: 'Region', type: 'varchar' }, { name: 'Amount', type: 'varchar' } ] },
  steps: [
    { id: 's1', op: 'trim', columns: ['Region'] },
    { id: 's2', op: 'nullify_tokens', columns: ['Amount', 'Region'], tokens: ['', 'N/A', '-'] },
    { id: 's3', op: 'standardize_case', column: 'Region', to: 'upper' },
    { id: 's4', op: 'parse_date', column: 'Order Date', format: '%d/%m/%Y' },
    { id: 's5', op: 'cast', column: 'Amount', to: 'double', decimal: ',' },
    { id: 's6', op: 'dedupe', columns: null },
    { id: 's7', op: 'flag_outliers', column: 'Amount', method: 'iqr', k: 1.5, recompute: true },
  ],
};

// One emitter per op: SELECT list over the previous step. Unknown ops throw (never silently skip).
export function compileStep(step, cols) {
  const sel = (fn) => cols.map(c => (fn(c) ?? q(c)) + (fn(c) ? ' AS ' + q(c) : '')).join(', ');
  switch (step.op) {
    case 'trim': return `SELECT ${sel(c => step.columns.includes(c) ? `trim(${q(c)})` : null)} FROM prev`;
    case 'nullify_tokens': return `SELECT ${sel(c => step.columns.includes(c)
      ? `CASE WHEN trim(${q(c)}) IN (${step.tokens.map(lit).join(', ')}) THEN NULL ELSE ${q(c)} END` : null)} FROM prev`;
    case 'standardize_case': return `SELECT ${sel(c => c === step.column ? `${step.to}(${q(c)})` : null)} FROM prev`;
    case 'parse_date': return `SELECT ${sel(c => c === step.column ? `try_strptime(${q(c)}, ${lit(step.format)})::DATE` : null)} FROM prev`;
    case 'cast': return `SELECT ${sel(c => c === step.column
      ? `TRY_CAST(${step.decimal === ',' ? `replace(${q(c)}, ',', '.')` : q(c)} AS DOUBLE)` : null)} FROM prev`;
    case 'dedupe': return `SELECT DISTINCT * FROM prev`;
    case 'flag_outliers': {
      const c = q(step.column), k = Number(step.k);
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
    const nov = 'Order ID,Order Date,Region,Amount\n1,01/11/2026, north ,"10,5"\n2,02/11/2026,North,20\n2,02/11/2026,North,20\n3,03/11/2026,South,N/A\n4,04/11/2026,south,12\n5,05/11/2026,-,900\n';
    // December: the export renamed "Amount" to "Doanh thu" -> schema check must catch it.
    const dec = 'Order ID,Order Date,Region,Doanh thu\n6,01/12/2026,North,30\n7,02/12/2026,South,31\n8,03/12/2026,South,29\n9,04/12/2026,north,32\n';
    const r1 = await replay(db, conn, 'nov.csv', nov);
    const r2a = await replay(db, conn, 'dec.csv', dec);                         // blocked by schema check
    const r2b = await replay(db, conn, 'dec.csv', dec, { 'Doanh thu': 'Amount' }); // user supplied the mapping
    const pass = r1.n === 5 && r1.total === 942.5 && r1.outliers === 1 && r1.regions === 'NORTH,SOUTH'
      && r2a.check.missing[0] === 'Amount' && r2a.n === undefined
      && r2b.n === 4 && r2b.total === 122 && r2b.outliers === 0;
    return { pass, november: r1, december_without_mapping: r2a, december_with_mapping: r2b };
  } finally { await conn.close(); }
}
