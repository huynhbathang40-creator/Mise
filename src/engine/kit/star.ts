// Star schema build SQL (docs/04 §1, skill star-schema). Every table is a SELECT over the cleaned table, so the CSV
// export streams it in file order; nothing is materialised except the small dimension tables the fact joins to.
// Keys: `DENSE_RANK() OVER (ORDER BY value)`, NULL last, so a missing category gets its own key and no fact row is
// lost (the join uses IS NOT DISTINCT FROM).
import type { StarPlan } from '../../gen/kit/plan.ts';
import { ROW_ID } from './stats.ts';
import { sqlId, sqlStr } from './sql.ts';

export interface KitTableSql {
  /** Power BI / file name: `fact_x`, `dim_region`, `dim_date`, `clean_x`. */
  name: string;
  role: 'flat' | 'fact' | 'dim' | 'date';
  path: string;
  /** Statements to run before `select` (dimension tables), and to drop afterwards. */
  setup: string[];
  teardown: string[];
  /**
   * The rows to export: a SELECT of `columns` plus a sort key named `ORDER_KEY` (the exporter numbers the rows by it,
   * so the CSV keeps file order). Every column is cast to VARCHAR by the exporter.
   */
  body: string;
  columns: string[];
}

const MONTHS_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export const tempName = (i: number) => `mise_kit_dim_${i}`;
export const ORDER_KEY = '__mise_kit_k';

export function starTables(plan: StarPlan, source: string, hasRowId: boolean): KitTableSql[] {
  const src = sqlId(source);
  const key = sqlId(ORDER_KEY);
  const rowKey = (alias: string) =>
    hasRowId ? `${alias}${sqlId(ROW_ID)}` : 'row_number() OVER ()';
  const flatCols = plan.columns.map((c) => c.name);
  const tables: KitTableSql[] = [
    {
      name: plan.flatTable,
      role: 'flat',
      path: `data/${plan.flatTable}.csv`,
      setup: [],
      teardown: [],
      body: `SELECT ${flatCols.map(sqlId).join(', ')}, ${rowKey('')} AS ${key} FROM ${src}`,
      columns: flatCols,
    },
  ];

  if (plan.star) {
    const setup: string[] = [];
    const teardown: string[] = [];
    const dimTables: KitTableSql[] = [];
    plan.dims.forEach((d, i) => {
      const t = sqlId(tempName(i));
      const cols = [d.column, ...d.attributes].map(sqlId).join(', ');
      setup.push(
        `CREATE OR REPLACE TEMP TABLE ${t} AS SELECT DENSE_RANK() OVER (ORDER BY ${sqlId(d.column)} NULLS LAST)::INTEGER AS ${sqlId(d.key)}, ${cols} FROM (SELECT DISTINCT ${cols} FROM ${src})`,
      );
      teardown.push(`DROP TABLE IF EXISTS ${t}`);
      dimTables.push({
        name: d.table,
        role: 'dim',
        path: `data/${d.table}.csv`,
        setup: [],
        teardown: [],
        body: `SELECT *, ${sqlId(d.key)} AS ${key} FROM ${t}`,
        columns: [d.key, d.column, ...d.attributes],
      });
    });
    const select = plan.factColumns.map((c) => {
      const i = plan.dims.findIndex((d) => d.key === c);
      return i >= 0 ? `d${i}.${sqlId(c)}` : `s.${sqlId(c)}`;
    });
    const joins = plan.dims
      .map(
        (d, i) =>
          ` LEFT JOIN ${sqlId(tempName(i))} d${i} ON s.${sqlId(d.column)} IS NOT DISTINCT FROM d${i}.${sqlId(d.column)}`,
      )
      .join('');
    tables.push(
      {
        name: plan.factTable,
        role: 'fact',
        path: `data/${plan.factTable}.csv`,
        setup,
        teardown,
        body: `SELECT ${select.join(', ')}, ${rowKey('s.')} AS ${key} FROM ${src} s${joins}`,
        columns: plan.factColumns,
      },
      ...dimTables,
    );
  }

  if (plan.date) {
    const months = `[${MONTHS_EN.map(sqlStr).join(', ')}]`;
    tables.push({
      name: 'dim_date',
      role: 'date',
      path: 'data/dim_date.csv',
      setup: [],
      teardown: [],
      body: [
        `SELECT d AS "Date", d AS ${key},`,
        'year(d)::INTEGER AS "Year", quarter(d)::INTEGER AS "Quarter", month(d)::INTEGER AS "Month",',
        `${months}[month(d)] AS "Month Name", 'Tháng ' || month(d)::VARCHAR AS "Month Name VI",`,
        'weekofyear(d)::INTEGER AS "Week", day(d)::INTEGER AS "Day", dayofweek(d) IN (0, 6) AS "Is Weekend"',
        `FROM (SELECT t.r::DATE AS d FROM range(DATE ${sqlStr(plan.date.from)}, DATE ${sqlStr(plan.date.to)} + INTERVAL 1 DAY, INTERVAL 1 DAY) t(r))`,
      ].join(' '),
      columns: [
        'Date',
        'Year',
        'Quarter',
        'Month',
        'Month Name',
        'Month Name VI',
        'Week',
        'Day',
        'Is Weekend',
      ],
    });
  }
  return tables;
}
