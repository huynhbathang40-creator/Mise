// Example 1: generate measures.dax from a schema with correct escaping, lint it, and compute the
// expected KPI values in DuckDB for the kit README (so users can check Power BI shows the same numbers).
// Run: node knowledge/_harness/run-browser.cjs knowledge/bi-expert/examples/01-dax-measures-with-expected-values.mjs
const daxTable = t => "'" + t.replaceAll("'", "''") + "'";     // 'Fact Sales'   (' -> '')
const daxCol = c => '[' + c.replaceAll(']', ']]') + ']';         // [Amount]       (] -> ]])

export function emitMeasures(schema) {
  const F = daxTable(schema.fact), D = daxTable('Dim Date');
  const out = [];
  for (const m of schema.measures) {
    const total = `Total ${m}`;
    out.push({ name: total, expr: `SUM ( ${F}${daxCol(m)} )`, fmt: '#,0' });
    out.push({ name: `${total} PY`, expr: `CALCULATE ( ${daxCol(total)}, SAMEPERIODLASTYEAR ( ${D}[Date] ) )`, fmt: '#,0' });
    out.push({ name: `${total} YoY %`, expr: `DIVIDE ( ${daxCol(total)} - ${daxCol(total + ' PY')}, ${daxCol(total + ' PY')} )`, fmt: '0.0%' });
    for (const dim of schema.dims) {
      out.push({ name: `${total} % of ${dim.column}`,
        expr: `DIVIDE ( ${daxCol(total)}, CALCULATE ( ${daxCol(total)}, ALL ( ${daxTable(dim.table)} ) ) )`, fmt: '0.0%' });
    }
  }
  out.push({ name: schema.rowsLabel, expr: `COUNTROWS ( ${F} )`, fmt: '#,0' });
  return out;
}

export function toDaxFile(measures) {
  return measures.map(m => `// Format: ${m.fmt}\n${m.name} =\n${m.expr}\n`).join('\n');
}

// Static lint: balanced (), '' and [], only allow-listed functions, every [ref] is a column or a measure.
export function lint(measures, schema) {
  const allowed = new Set(['SUM', 'CALCULATE', 'SAMEPERIODLASTYEAR', 'DIVIDE', 'ALL', 'COUNTROWS']);
  const names = new Set([...measures.map(m => m.name), ...schema.measures, 'Date', ...schema.dims.map(d => d.column)]);
  const errors = [];
  for (const m of measures) {
    const e = m.expr;
    if ((e.match(/\(/g) || []).length !== (e.match(/\)/g) || []).length) errors.push(`${m.name}: unbalanced ()`);
    for (const fn of e.matchAll(/\b([A-Z]+)\s*\(/g)) if (!allowed.has(fn[1])) errors.push(`${m.name}: unknown function ${fn[1]}`);
    const stripped = e.replace(/'(?:[^']|'')*'/g, "''");
    for (const ref of stripped.matchAll(/\[((?:[^\]]|\]\])*)\]/g)) {
      const n = ref[1].replaceAll(']]', ']');
      if (!names.has(n)) errors.push(`${m.name}: unknown reference [${n}]`);
    }
    if (/\s\/\s/.test(e)) errors.push(`${m.name}: use DIVIDE, not /`);
  }
  return errors;
}

export default async function ({ db }) {
  const schema = { fact: "Fact Sales", measures: ['Amount'], rowsLabel: 'Orders',
                   dims: [{ table: "Dim Region's", column: 'Region' }] };        // a quote in a name, on purpose
  const measures = emitMeasures(schema);
  const dax = toDaxFile(measures);
  const errors = lint(measures, schema);

  // Expected values for README.txt, computed by DuckDB on the same cleaned data.
  const conn = await db.connect();
  try {
    await conn.query(`CREATE TABLE fact AS SELECT * FROM (VALUES
      (DATE '2025-11-03', 'North', 100.0), (DATE '2025-11-20', 'South', 50.0),
      (DATE '2026-11-02', 'North', 130.0), (DATE '2026-11-15', 'South', 70.0)) t(d, region, amount)`);
    // Gotcha (found by running this): 100.0 is a DECIMAL literal; DECIMAL sums reach JS via Arrow as unscaled
    // integers (200 -> 2000000). Always cast numbers for display to DOUBLE in SQL.
    const r = (await conn.query(`SELECT
        (sum(amount) FILTER (WHERE year(d) = 2026))::DOUBLE AS cy,
        (sum(amount) FILTER (WHERE year(d) = 2025))::DOUBLE AS py,
        (cy - py) / NULLIF(py, 0) AS yoy,
        (sum(amount) FILTER (WHERE year(d) = 2026 AND region = 'North'))::DOUBLE / cy AS north_share
      FROM fact`)).toArray()[0].toJSON();
    const readme = [
      `Total Amount (2026) should show ${r.cy.toLocaleString('en-US')}`,
      `Total Amount YoY % (2026) should show ${(r.yoy * 100).toFixed(1)}%`,
      `Total Amount % of Region for North (2026) should show ${(r.north_share * 100).toFixed(1)}%`,
    ];
    const pass = errors.length === 0 && dax.includes("ALL ( 'Dim Region''s' )") && r.cy === 200 && Math.abs(r.yoy - 1 / 3) < 1e-9
      && readme[1].endsWith('33.3%') && readme[2].endsWith('65.0%');
    return { pass, errors, dax, readme };
  } finally { await conn.close(); }
}
