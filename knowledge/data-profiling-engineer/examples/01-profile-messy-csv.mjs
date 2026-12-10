// Example 1: load a messy CSV into DuckDB-WASM and measure its problems (no fixing yet).
// Run: node knowledge/_harness/run-browser.cjs knowledge/data-profiling-engineer/examples/01-profile-messy-csv.mjs
// What good looks like: problems are *measured* on an all-VARCHAR copy, every number shown to the user
// comes from a named SQL query (kept for "Show your work"), and the connection is closed afterwards.

const CSV = [
  'Order ID,Order Date,Customer,Region,Amount',
  '1001,05/11/2026, Lan ,North,"12,5"',   // decimal comma, padded name
  '1002,06/11/2026,Minh,north,20',         // category case variant
  '1003,N/A,An,South,',                    // pseudo-null date, missing amount
  '1004,07/11/2026,Binh,South,9999',       // outlier
  '1002,06/11/2026,Minh,north,20',         // exact duplicate row
  '1005,08/11/2026,Hoa,-,15',              // "-" as missing
].join('\n');

export const CHECKS = {
  rows: `SELECT count(*) AS n FROM raw_text`,
  // One column per input column (useful for per-column issue cards); JS adds them up.
  // Gotcha (found by running this): plain UNPIVOT drops NULL cells, so an UNPIVOT-based count misses real NULLs.
  missing_cells: `SELECT sum(CASE WHEN COLUMNS(*) IS NULL OR trim(COLUMNS(*)) IN ('', 'NA', 'N/A', 'null', '-', '#N/A') THEN 1 ELSE 0 END)
                  FROM raw_text`,
  // Gotcha (found by running this): count(DISTINCT (COLUMNS(*))) expands to one count per column, not per row.
  duplicate_rows: `SELECT (SELECT count(*) FROM raw_text) - (SELECT count(*) FROM (SELECT DISTINCT * FROM raw_text)) AS n`,
  amount_not_numeric: `SELECT count(*) AS n FROM raw_text
                       WHERE "Amount" IS NOT NULL AND trim("Amount") <> '' AND TRY_CAST("Amount" AS DOUBLE) IS NULL`,
  amount_decimal_comma: `SELECT count(*) AS n FROM raw_text WHERE regexp_full_match(trim("Amount"), '-?[0-9]+,[0-9]+')`,
  region_case_variants: `SELECT count(DISTINCT "Region") - count(DISTINCT lower(trim("Region"))) AS n FROM raw_text`,
  padded_text: `SELECT count(*) AS n FROM raw_text WHERE "Customer" <> trim("Customer")`,
  date_ddmmyyyy_parse: `SELECT count(*) FILTER (WHERE try_strptime("Order Date", '%d/%m/%Y') IS NOT NULL) AS n FROM raw_text`,
};

export default async function ({ db }) {
  await db.registerFileText('orders.csv', CSV);
  const conn = await db.connect();
  try {
    // 1) Typed copy (what the sniffer guesses) and 2) all-VARCHAR copy (what is really there).
    await conn.query(`CREATE TABLE raw AS SELECT * FROM read_csv('orders.csv', header = true, auto_detect = true)`);
    await conn.query(`CREATE TABLE raw_text AS SELECT * FROM read_csv('orders.csv', header = true, all_varchar = true)`);
    const sniffed = (await conn.query(`DESCRIBE raw`)).toArray().map(r => [r.column_name, r.column_type]);
    // Gotcha (found by running this): SUMMARIZE.null_percentage is a DECIMAL; via Arrow, Number() gives the
    // unscaled integer (1667 instead of 16.67). Cast to DOUBLE in SQL before it reaches JS.
    const summarize = (await conn.query(`SELECT column_name, null_percentage::DOUBLE AS null_pct FROM (SUMMARIZE raw_text)`))
      .toArray().map(r => ({ col: r.column_name, null_pct: r.null_pct }));
    const out = {};
    for (const [name, sql] of Object.entries(CHECKS)) {
      const row = (await conn.query(sql)).toArray()[0].toJSON();
      out[name] = Object.values(row).reduce((a, v) => a + Number(v), 0);
    }
    const expected = { rows: 6, missing_cells: 3, duplicate_rows: 1, amount_not_numeric: 1, amount_decimal_comma: 1,
                       region_case_variants: 1, padded_text: 1, date_ddmmyyyy_parse: 5 };
    const pass = Object.entries(expected).every(([k, v]) => out[k] === v);
    return { pass, sniffed, summarize, checks: out, expected };
  } finally {
    await conn.close();
  }
}
