// Example 4: the DuckDB behaviours that decide whether SQL and Power Query M agree (D12, D13, D14; docs/02).
// Run: node knowledge/_harness/run-browser.cjs knowledge/data-profiling-engineer/examples/04-engine-gotchas.mjs
// Each check is a measurement in real DuckDB-WASM, so the rule it backs is proven, not remembered:
//   1. quantile_cont on a DECIMAL column rounds the quartile to the column's scale -> always cast to DOUBLE.
//   2. A DECIMAL read through Arrow in JS is the unscaled integer -> cast to DOUBLE or VARCHAR in SQL.
//   3. trim(x) keeps tab, LF, VT, FF, CR, U+0085, U+2028, U+2029 -> use the mise_trim macro (25 White_Space chars).
//   4. TRY_CAST rounds '2.5' to 3 and turns '007' into 7 -> integer only if every value is whole; leading zeros stay text.
//   5. try_strptime with a list returns the FIRST format that matches -> a list with dd/mm and mm/dd is a silent guess.

// The 25 Unicode White_Space code points (docs/02 "Trim", ADR 0007's TRIM_CHARS).
export const TRIM_CHARS = [0x9, 0xa, 0xb, 0xc, 0xd, 0x20, 0x85, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004,
  0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000];
const CLASS = '[\\x{9}-\\x{d}\\x{20}\\x{85}\\x{a0}\\x{1680}\\x{2000}-\\x{200a}\\x{2028}\\x{2029}\\x{202f}\\x{205f}\\x{3000}]';
export const MISE_TRIM = `CREATE OR REPLACE MACRO mise_trim(x) AS regexp_replace(x, '^${CLASS}+|${CLASS}+$', '', 'g')`;

const lit = (s) => "'" + s.replaceAll("'", "''") + "'";

export default async function ({ db }) {
  const conn = await db.connect();
  const one = async (sql) => (await conn.query(sql)).toArray()[0].toJSON();
  try {
    const out = {};

    // 1. Quartiles: DECIMAL input gives a DECIMAL result at the column's scale.
    await conn.query(`CREATE TABLE amounts AS SELECT v::DECIMAL(6,2) AS v FROM (VALUES (1.00), (1.01), (1.02), (1.03)) t(v)`);
    const q = await one(`SELECT quantile_cont(v, 0.25)::VARCHAR AS q_decimal, quantile_cont(v::DOUBLE, 0.25) AS q_double FROM amounts`);
    out.quantile = q;

    // 2. DECIMAL through Arrow.
    const d = await one(`SELECT 25.50::DECIMAL(6,2) AS raw, 25.50::DECIMAL(6,2)::DOUBLE AS dbl, 25.50::DECIMAL(6,2)::VARCHAR AS txt`);
    out.arrow = { raw: Number(d.raw), dbl: d.dbl, txt: d.txt };

    // 3. Trim: DuckDB's default vs the explicit set.
    await conn.query(MISE_TRIM);
    const kept = [];
    for (const cp of TRIM_CHARS) {
      const s = String.fromCodePoint(cp) + 'a b' + String.fromCodePoint(cp);
      const r = await one(`SELECT length(trim(${lit(s)})) AS dflt, mise_trim(${lit(s)}) AS mine`);
      if (Number(r.dflt) !== 3) kept.push('U+' + cp.toString(16).toUpperCase().padStart(4, '0'));
      if (r.mine !== 'a b') out.mise_trim_failed = cp;
    }
    out.trim_default_keeps = kept;
    const z = await one(`SELECT mise_trim(${lit('​a﻿')}) AS zw, mise_trim('  a  b  ') AS inner_kept, mise_trim(NULL) IS NULL AS null_ok`);
    out.trim_edge = { zero_width_untouched: z.zw === '​a﻿', inner_kept: z.inner_kept, null_ok: z.null_ok };

    // 4. Casts that would make SQL and M disagree.
    out.casts = await one(`SELECT TRY_CAST('2.5' AS BIGINT) AS two_point_five, TRY_CAST('007' AS BIGINT) AS leading_zeros,
                                  TRY_CAST('12345678901234567890' AS BIGINT) AS too_big`);
    out.casts = Object.fromEntries(Object.entries(out.casts).map(([k, v]) => [k, v === null ? null : Number(v)]));

    // 5. Date format lists: first match wins.
    out.dates = await one(`SELECT try_strptime('05/11/2026', ['%d/%m/%Y', '%m/%d/%Y'])::DATE::VARCHAR AS dmy_first,
                                  try_strptime('05/11/2026', ['%m/%d/%Y', '%d/%m/%Y'])::DATE::VARCHAR AS mdy_first,
                                  try_strptime('11/25/2026', '%d/%m/%Y')::DATE::VARCHAR AS contradicting`);

    const expected = {
      quantile: { q_decimal: '1.00', q_double: 1.0075 },
      arrow: { raw: 2550, dbl: 25.5, txt: '25.50' },
      trim_default_keeps: ['U+0009', 'U+000A', 'U+000B', 'U+000C', 'U+000D', 'U+0085', 'U+2028', 'U+2029'],
      trim_edge: { zero_width_untouched: true, inner_kept: 'a  b', null_ok: true },
      casts: { two_point_five: 3, leading_zeros: 7, too_big: null },
      dates: { dmy_first: '2026-11-05', mdy_first: '2026-05-11', contradicting: null },
    };
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const pass = !('mise_trim_failed' in out) && Math.abs(out.quantile.q_double - 1.0075) < 1e-12 &&
      Object.keys(expected).filter((k) => k !== 'quantile').every((k) => same(out[k], expected[k])) &&
      out.quantile.q_decimal === expected.quantile.q_decimal;
    return { pass, out, expected };
  } finally {
    await conn.close();
  }
}
