// Every insight carries the exact SQL that produced its numbers ("Show your work").
// Run: node knowledge/_harness/run-browser.cjs knowledge/insight-writer/examples/03-show-your-work.mjs
// What good looks like: one named query per fact, the query is run as-is and shown as-is, rounding
// happens in SQL (so the shown SQL reproduces the shown number), and only aggregates leave the worker.

const CSV = [
  'order_date,region,revenue',
  '2026-10-03,North,1200000', '2026-10-17,South,800000', '2026-10-21,North,500000',
  '2026-11-02,North,1500000', '2026-11-09,South,700000', '2026-11-20,Central,300000', '2026-11-28,North,190000',
].join('\n');

export const INSIGHTS = [
  {
    id: 'top_region',
    template: { en: '{r1} brings in {p1} of revenue in {m}.', vi: '{r1} đóng góp {p1} doanh thu trong {m}.' },
    sql: `WITH m AS (SELECT max(date_trunc('month', order_date)) AS month FROM sales),
t AS (SELECT region, sum(revenue) AS rev FROM sales, m
      WHERE date_trunc('month', order_date) = m.month GROUP BY region)
SELECT region AS r1, round(rev / sum(rev) OVER (), 4) AS p1, (SELECT month FROM m) AS m
FROM t ORDER BY rev DESC, region LIMIT 1`,
  },
  {
    id: 'mom_change',
    template: { en: 'Revenue changed {c} versus the previous month.', vi: 'Doanh thu thay đổi {c} so với tháng trước.' },
    sql: `WITH by_m AS (SELECT date_trunc('month', order_date) AS month, sum(revenue) AS rev FROM sales GROUP BY 1)
SELECT round(rev / lag(rev) OVER (ORDER BY month) - 1, 4) AS c FROM by_m ORDER BY month DESC LIMIT 1`,
  },
];

const fmt = {
  pct: (v, l) => new Intl.NumberFormat(l, { style: 'percent', maximumFractionDigits: 1, signDisplay: 'auto' }).format(v),
  chg: (v, l) => new Intl.NumberFormat(l, { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' }).format(v),
  month: (d, l) => new Intl.DateTimeFormat(l, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d),
};
const FORMAT = { r1: (v) => ({ en: v, vi: v }), p1: (v) => ({ en: fmt.pct(v, 'en-US'), vi: fmt.pct(v, 'vi-VN') }),
  c: (v) => ({ en: fmt.chg(v, 'en-US'), vi: fmt.chg(v, 'vi-VN') }),
  m: (v) => ({ en: fmt.month(v, 'en-US'), vi: fmt.month(v, 'vi-VN') }) };

export default async function ({ db }) {
  await db.registerFileText('sales.csv', CSV);
  const conn = await db.connect();
  try {
    await conn.query(`CREATE TABLE sales AS SELECT * FROM read_csv('sales.csv', header = true,
      columns = {'order_date': 'DATE', 'region': 'VARCHAR', 'revenue': 'BIGINT'})`);
    const out = [];
    for (const ins of INSIGHTS) {
      const row = (await conn.query(ins.sql)).toArray()[0].toJSON();
      const raw = {}, values = {};
      for (const [k, v] of Object.entries(row)) {
        // Arrow gives DATE as epoch ms, DOUBLE as number, BIGINT as bigint: normalise here, once.
        raw[k] = typeof v === 'bigint' ? Number(v) : v;
        values[k] = FORMAT[k](k === 'm' ? new Date(raw[k]) : raw[k]);
      }
      const text = (l) => ins.template[l].replace(/\{(\w+)\}/g, (_, k) => values[k][l]);
      out.push({ id: ins.id, en: text('en'), vi: text('vi'), showYourWork: ins.sql, raw });
    }
    const [top, mom] = out;
    // Nov: North 1,690,000 of 2,690,000 = 0.6283; Nov vs Oct: 2,690,000 / 2,500,000 - 1 = 0.076
    const pass = top.raw.p1 === 0.6283 && top.raw.r1 === 'North' && mom.raw.c === 0.076
      && top.en === 'North brings in 62.8% of revenue in November 2026.'
      && top.vi.replace(/ /g, ' ') === 'North đóng góp 62,8% doanh thu trong tháng 11 năm 2026.'
      && mom.en === 'Revenue changed +7.6% versus the previous month.'
      && mom.vi === 'Doanh thu thay đổi +7,6% so với tháng trước.';
    return { pass, insights: out };
  } finally {
    await conn.close();
  }
}
