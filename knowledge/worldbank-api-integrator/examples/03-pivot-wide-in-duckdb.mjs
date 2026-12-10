// Example 3: the proxy returns long CSV (country,iso3,indicator,year,value). The dashboard wants one
// column per indicator. DuckDB PIVOT does it in the browser; nulls stay nulls (they feed the Health Score).
// Run: node knowledge/_harness/run-browser.cjs knowledge/worldbank-api-integrator/examples/03-pivot-wide-in-duckdb.mjs
const LONG = `country,iso3,indicator,year,value
Viet Nam,VNM,SP.POP.TOTL,2022,99680655
Viet Nam,VNM,SP.URB.TOTL.IN.ZS,2022,38.8
Thailand,THA,SP.POP.TOTL,2022,71735329
Thailand,THA,SP.URB.TOTL.IN.ZS,2022,
`;
export default async function ({ db }) {
  await db.registerFileText('wb.csv', LONG);
  const conn = await db.connect();
  try {
    await conn.query(`CREATE TABLE wb AS SELECT * FROM read_csv('wb.csv', header = true,
                        columns = {'country': 'VARCHAR', 'iso3': 'VARCHAR', 'indicator': 'VARCHAR', 'year': 'INTEGER', 'value': 'DOUBLE'})`);
    // Explicit column types: never let the sniffer guess a mostly-empty value column as VARCHAR.
    await conn.query(`CREATE TABLE wide AS PIVOT wb ON indicator USING first(value) GROUP BY country, iso3, year ORDER BY country`);
    const rows = (await conn.query(`SELECT * FROM wide`)).toArray().map(r => r.toJSON());
    const cols = (await conn.query(`DESCRIBE wide`)).toArray().map(r => r.column_name);
    const th = rows.find(r => r.iso3 === 'THA');
    const pass = cols.includes('SP.POP.TOTL') && cols.includes('SP.URB.TOTL.IN.ZS') && rows.length === 2
      && th['SP.URB.TOTL.IN.ZS'] === null && th['SP.POP.TOTL'] === 71735329;
    return { pass, cols, rows };
  } finally { await conn.close(); }
}
