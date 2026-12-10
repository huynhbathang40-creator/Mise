// Example 3: one shared WHERE clause drives every panel. Clicking a bar adds a filter chip; every panel
// re-queries DuckDB (aggregates only) and the "View as table" rows always equal the chart's data.
// Run: node knowledge/_harness/run-browser.cjs knowledge/dataviz-designer/examples/03-cross-filter-duckdb-echarts.mjs
import * as echarts from 'echarts/core.js';
import { BarChart, LineChart } from 'echarts/charts.js';
import { GridComponent, DatasetComponent, AriaComponent } from 'echarts/components.js';
import { SVGRenderer } from 'echarts/renderers.js';
echarts.use([BarChart, LineChart, GridComponent, DatasetComponent, AriaComponent, SVGRenderer]);

const lit = v => "'" + String(v).replaceAll("'", "''") + "'";
const q = id => '"' + String(id).replaceAll('"', '""') + '"';

export function whereClause(filters) {               // filters: { Region: ['North'] , ...}
  const parts = Object.entries(filters).filter(([, v]) => v.length)
    .map(([col, vals]) => `${q(col)} IN (${vals.map(lit).join(', ')})`);
  return parts.length ? 'WHERE ' + parts.join(' AND ') : '';
}

export const PANELS = {
  breakdown: w => `SELECT "Region", sum("Amount")::DOUBLE AS "Amount" FROM sales ${w} GROUP BY 1 ORDER BY 2 DESC`,
  trend: w => `SELECT strftime(date_trunc('month', "Order Date"), '%Y-%m') AS "Month", sum("Amount")::DOUBLE AS "Amount" FROM sales ${w} GROUP BY 1 ORDER BY 1`,
  kpi: w => `SELECT sum("Amount")::DOUBLE AS total, count(*)::INT AS orders FROM sales ${w}`,
};

export default async function ({ db }) {
  const conn = await db.connect();
  const charts = {};
  try {
    await conn.query(`CREATE TABLE sales AS SELECT * FROM (VALUES
      (DATE '2026-09-03','North',100.0),(DATE '2026-10-04','North',150.0),(DATE '2026-10-09','South',80.0),
      (DATE '2026-11-01','South',60.0),(DATE '2026-11-21','Central',40.0),(DATE '2026-11-22','North',30.0))
      t("Order Date","Region","Amount")`);
    const filters = { Region: [] };
    const state = {};
    const refresh = async () => {
      const w = whereClause(filters);
      for (const [name, sql] of Object.entries(PANELS)) state[name] = { sql: sql(w), rows: (await conn.query(sql(w))).toArray().map(r => r.toJSON()) };
      charts.breakdown.setOption({ dataset: { source: state.breakdown.rows }, series: [{ type: 'bar', encode: { x: 'Region', y: 'Amount' } }] });
      charts.trend.setOption({ dataset: { source: state.trend.rows }, series: [{ type: 'line', encode: { x: 'Month', y: 'Amount' } }] });
    };
    for (const name of ['breakdown', 'trend']) {
      const el = Object.assign(document.createElement('div'), { style: 'width:320px;height:200px' });
      document.body.append(el);
      charts[name] = echarts.init(el, null, { renderer: 'svg' });
      charts[name].setOption({ aria: { enabled: true }, xAxis: { type: 'category' }, yAxis: { type: 'value' }, grid: {} });
    }
    // Cross-filter: a click on a bar toggles that category in the shared filter.
    charts.breakdown.on('click', async p => { filters.Region = filters.Region.includes(p.name) ? [] : [p.name]; await refresh(); });
    await refresh();
    const before = structuredClone(state);

    // Simulate the user's tap: ECharts calls handlers with params like { name: 'North' }.
    // (_$handlers is ECharts-internal and used here only to keep the example small; real E2E tests tap the bar.)
    charts.breakdown._$handlers.click[0].h({ name: 'North' });
    await new Promise(r => setTimeout(r, 100));
    const after = structuredClone(state);

    const chartData = charts.trend.getOption().dataset[0].source;
    const pass = before.kpi.rows[0].total === 460 && after.kpi.rows[0].total === 280 && after.kpi.rows[0].orders === 3
      && after.breakdown.rows.length === 1 && after.trend.sql.includes(`WHERE "Region" IN ('North')`)
      && JSON.stringify(chartData) === JSON.stringify(after.trend.rows);          // table view == chart data
    return { pass, before: before.kpi.rows[0], after: after.kpi.rows[0], trendAfter: after.trend.rows, showYourWork: after.kpi.sql };
  } finally {
    Object.values(charts).forEach(c => c.dispose());
    await conn.close();
  }
}
