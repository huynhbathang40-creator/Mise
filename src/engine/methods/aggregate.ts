// `aggregate` (ADR 0002): a DashboardSpec and the active filters in, chart-ready aggregates out, computed by DuckDB from the
// current step table. Every number comes from the SQL below; every query is returned as text for "Show your work".
// The shared WHERE (date range + category filters) is built once and used by every KPI and panel, so a cross-filter
// always changes all of them together. Scatter is the one panel that returns sampled rows (docs/03, at most 5,000).
import { MAX_AGGREGATE_ROWS } from '../../contracts/dashboard.ts';
import type {
  DashboardSpec,
  FilterState,
  Measure,
  Panel,
  RowKind,
} from '../../contracts/dashboard.ts';
import type { WorkerParams, WorkerResult } from '../../contracts/worker.ts';
import { lit, q, ROW_ID } from '../../gen/sql/index.ts';
import { EngineError } from '../errors.ts';
import type { Row, SqlValue } from '../duckdb.ts';
import { ensureStep, requireLoaded } from '../recipe/tables.ts';
import type { ColMeta, MethodContext } from '../session.ts';

type Result = WorkerResult<'aggregate'>;
type PanelOut = Result['panels'][number];
type ColType = PanelOut['columns'][number]['type'];

const DATE_TYPE = /^(DATE|TIMESTAMP)/;
const INT_LIKE = /^(U?(TINY|SMALL|BIG|HUGE)?INT(EGER)?|DECIMAL|DOUBLE|FLOAT|REAL)/;

class Scope {
  readonly byName: Map<string, ColMeta>;
  constructor(
    readonly table: string,
    columns: readonly ColMeta[],
    readonly spec: DashboardSpec,
    readonly filters: FilterState | null,
  ) {
    this.byName = new Map(columns.map((c) => [c.name, c]));
  }

  col(name: string): ColMeta {
    const c = this.byName.get(name);
    if (!c)
      throw new EngineError('SCHEMA_MISMATCH', 'A column of the dashboard is not in this file.', {
        columns: [name],
      });
    return c;
  }

  /** A numeric (DOUBLE) expression for a column; text is read leniently, a date cannot be a number. */
  num(name: string): string {
    const c = this.col(name);
    if (DATE_TYPE.test(c.type))
      throw new EngineError('SCHEMA_MISMATCH', 'A date column cannot be used as a number.', {
        columns: [name],
      });
    if (c.type === 'VARCHAR') return `TRY_CAST(${q(name)} AS DOUBLE)`;
    if (c.type === 'BOOLEAN') return `${q(name)}::INTEGER::DOUBLE`;
    return `${q(name)}::DOUBLE`;
  }

  /** A DATE expression: real dates as they are, whole numbers (a `year` column) as 1 January, text read leniently. */
  date(name: string): string {
    const c = this.col(name);
    if (c.type === 'DATE') return q(name);
    if (DATE_TYPE.test(c.type)) return `${q(name)}::DATE`;
    if (INT_LIKE.test(c.type))
      return `(CASE WHEN ${q(name)}::DOUBLE BETWEEN 1 AND 9999 THEN make_date(floor(${q(name)}::DOUBLE)::INTEGER, 1, 1) END)`;
    // Text: a real date, or a four-digit year (an untyped `year` column).
    return `COALESCE(TRY_CAST(${q(name)} AS DATE), CASE WHEN regexp_full_match(${q(name)}, '\\s*[0-9]{4}\\s*') THEN make_date(TRY_CAST(${q(name)} AS INTEGER), 1, 1) END)`;
  }

  /** A category as text; NULL stays NULL (the row's kind says "blank"), so a real "(blank)" or "Other" is just a value. */
  cat(name: string): string {
    this.col(name);
    return `${q(name)}::VARCHAR`;
  }

  /** The row kind of a category expression: NULL is blank, everything else a value. */
  kindOf(expr: string): string {
    return `CASE WHEN ${expr} IS NULL THEN 'blank' ELSE 'value' END`;
  }

  measure(m: Measure): string {
    if (m.agg === 'count') return 'count(*)::DOUBLE';
    const name = m.column as string; // the schema guarantees a column unless agg is count
    if (m.agg === 'count_distinct') {
      this.col(name);
      return `count(DISTINCT ${q(name)})::DOUBLE`;
    }
    return `${m.agg}(${this.num(name)})::DOUBLE`;
  }

  /** Category filters, shared by every query. One column's filter is an OR of: values IN, blank IS NULL, other NOT IN top-N. */
  categoryParts(): string[] {
    const parts: string[] = [];
    for (const f of this.filters?.categories ?? []) {
      const c = this.cat(f.column);
      const any: string[] = [];
      if (f.values.length > 0) any.push(`${c} IN (${f.values.map(lit).join(', ')})`);
      if (f.blank) any.push(`${c} IS NULL`);
      if (f.other) {
        const notIn =
          f.other.values.length > 0
            ? ` AND ${c} NOT IN (${f.other.values.map(lit).join(', ')})`
            : '';
        any.push(`(${c} IS NOT NULL${notIn})`);
        if (!f.other.blank) any.push(`${c} IS NULL`);
      }
      if (any.length > 0) parts.push(any.length > 1 ? `(${any.join(' OR ')})` : (any[0] as string));
    }
    return parts;
  }

  dateParts(): string[] {
    const f = this.filters;
    if (!f || (f.date_from === null && f.date_to === null)) return [];
    const col = this.spec.filters.date;
    if (col === null)
      throw new EngineError(
        'BAD_PARAMS',
        'A date range was given but the dashboard has no date filter.',
        null,
      );
    const d = this.date(col);
    const parts: string[] = [];
    if (f.date_from !== null) parts.push(`${d} >= ${lit(f.date_from)}::DATE`);
    if (f.date_to !== null) parts.push(`${d} <= ${lit(f.date_to)}::DATE`);
    return parts;
  }

  where(...extra: string[]): string {
    const parts = [...this.dateParts(), ...this.categoryParts(), ...extra];
    return parts.length ? `WHERE ${parts.join(' AND ')}` : '';
  }
}

const GRAIN_SQL = new Set(['day', 'week', 'month', 'quarter', 'year']);
function bucket(s: Scope, name: string, grain: string): string {
  if (!GRAIN_SQL.has(grain)) throw new EngineError('BAD_PARAMS', 'Unknown date grain.', null);
  return `date_trunc('${grain}', ${s.date(name)})::DATE::VARCHAR`;
}

/** `v` as a name the table view can show: the column, or "count" for COUNT(*). */
export function measureColumnName(m: Measure): string {
  if (m.agg === 'count') return 'count';
  return m.agg === 'sum' ? (m.column as string) : `${m.agg} of ${m.column as string}`;
}

async function query(ctx: MethodContext, sql: string): Promise<Row[]> {
  const rows: Row[] = await ctx.db.query(sql);
  if (rows.length > MAX_AGGREGATE_ROWS)
    throw new EngineError('OUT_OF_MEMORY', 'A chart returned too many rows.', null);
  return rows;
}

function shape(rows: Row[], types: ColType[], names: string[]): PanelOut['rows'] {
  return rows.map((r) =>
    names.map((n, i): SqlValue => {
      const v = r[n] === undefined ? null : r[n];
      return types[i] === 'number' && typeof v === 'string' ? Number(v) : v;
    }),
  );
}

async function run(
  ctx: MethodContext,
  sql: string,
  types: ColType[],
  names: string[],
): Promise<PanelOut['rows']> {
  return shape(await query(ctx, sql), types, names);
}

/** `run` for a panel with a category cell: the SQL also selects the row kind as column `k`. */
async function runKinds(
  ctx: MethodContext,
  sql: string,
  types: ColType[],
  names: string[],
): Promise<{ rows: PanelOut['rows']; kinds: RowKind[] }> {
  const raw = await query(ctx, sql);
  const kinds = raw.map((r): RowKind => (r.k === 'blank' || r.k === 'other' ? r.k : 'value'));
  return { rows: shape(raw, types, names), kinds };
}

const alias = (n: number) => Array.from({ length: n }, (_, i) => `c${i}`);

async function kpi(
  ctx: MethodContext,
  s: Scope,
  k: DashboardSpec['kpis'][number],
): Promise<Result['kpis'][number]> {
  const expr = s.measure(k.measure);
  const sql = `SELECT ${expr} AS v FROM ${s.table} ${s.where()}`;
  const value = (await ctx.db.query(sql))[0]?.v;
  let previous: number | null = null;
  let shown = sql;
  const dateCol = s.spec.filters.date;
  if (dateCol !== null && (s.filters?.date_from != null || s.filters?.date_to != null)) {
    // The window of equal length that ends the day before the selected range starts. Empty window: no delta.
    const d = s.date(dateCol);
    const cat = s.categoryParts();
    const catWhere = cat.length ? `WHERE ${cat.join(' AND ')}` : '';
    const lo = s.filters?.date_from != null ? `${lit(s.filters.date_from)}::DATE` : 'r.d_min';
    const hi = s.filters?.date_to != null ? `${lit(s.filters.date_to)}::DATE` : 'r.d_max';
    const prevSql =
      `WITH r AS (SELECT min(${d}) AS d_min, max(${d}) AS d_max FROM ${s.table} ${catWhere})\n` +
      `SELECT CASE WHEN count(*) = 0 THEN NULL ELSE ${expr} END AS v FROM ${s.table}, r\n` +
      `WHERE ${[`${d} >= ${lo} - (date_diff('day', ${lo}, ${hi}) + 1)::INTEGER`, `${d} < ${lo}`, ...cat].join(' AND ')}`;
    const p = (await ctx.db.query(prevSql))[0]?.v;
    previous = typeof p === 'number' ? p : null;
    shown = `${sql};\n-- previous period of equal length\n${prevSql}`;
  }
  return { id: k.id, value: typeof value === 'number' ? value : null, previous, sql: shown };
}

async function panel(ctx: MethodContext, s: Scope, p: Panel): Promise<PanelOut> {
  const t = s.table;
  switch (p.kind) {
    case 'trend': {
      const b = bucket(s, p.date, p.grain);
      const sql = `SELECT ${b} AS c0, ${s.measure(p.measure)} AS c1 FROM ${t} ${s.where(`${s.date(p.date)} IS NOT NULL`)} GROUP BY 1 ORDER BY 1`;
      return out(
        p.id,
        [
          ['date', p.date],
          ['number', measureColumnName(p.measure)],
        ],
        await run(ctx, sql, ['date', 'number'], alias(2)),
        sql,
      );
    }
    case 'breakdown': {
      const cat = s.cat(p.category);
      const sql = `SELECT ${cat} AS c0, ${s.measure(p.measure)} AS c1, ${s.kindOf(cat)} AS k FROM ${t} ${s.where()} GROUP BY 1, 3 ORDER BY 2 DESC NULLS LAST, 1 NULLS LAST LIMIT 50`;
      const r = await runKinds(ctx, sql, ['text', 'number'], alias(2));
      return out(
        p.id,
        [
          ['text', p.category],
          ['number', measureColumnName(p.measure)],
        ],
        r.rows,
        sql,
        r.kinds,
      );
    }
    case 'top_n': {
      const cat = s.cat(p.category);
      const expr = s.measure(p.measure);
      const w = s.where();
      const top = `SELECT c FROM g ORDER BY v DESC NULLS LAST, c LIMIT ${p.limit}`;
      // NULL-safe membership: a NULL group can be a top-N value ("blank"), and it never matches `IN`.
      const other = p.other
        ? `UNION ALL SELECT NULL::VARCHAR, ${expr}, 'other', 1 FROM ${t} ${s.where(`NOT EXISTS (SELECT 1 FROM tp WHERE tp.c IS NOT DISTINCT FROM ${t}.${cat})`)} HAVING count(*) > 0 `
        : '';
      const sql =
        `WITH g AS (SELECT ${cat} AS c, ${expr} AS v FROM ${t} ${w} GROUP BY 1),\n` +
        `tp AS (${top})\n` +
        `SELECT c0, c1, k FROM (SELECT c AS c0, v AS c1, ${s.kindOf('c')} AS k, 0 AS o FROM g WHERE EXISTS (SELECT 1 FROM tp WHERE tp.c IS NOT DISTINCT FROM g.c) ${other}) ORDER BY o, c1 DESC NULLS LAST, c0 NULLS LAST`;
      const r = await runKinds(ctx, sql, ['text', 'number'], alias(2));
      return out(
        p.id,
        [
          ['text', p.category],
          ['number', measureColumnName(p.measure)],
        ],
        r.rows,
        sql,
        r.kinds,
      );
    }
    case 'distribution': {
      const col = p.measure.column;
      if (col === null) throw new EngineError('BAD_PARAMS', 'A distribution needs a column.', null);
      const v = s.num(col);
      const w = s.where(`${v} IS NOT NULL`);
      if (p.chart === 'histogram') {
        const n = p.bins;
        const sql =
          `WITH s AS (SELECT ${v} AS v FROM ${t} ${w}),\n` +
          `b AS (SELECT min(v) AS lo, max(v) AS hi FROM s),\n` +
          `w AS (SELECT lo, CASE WHEN hi > lo THEN (hi - lo) / ${n} ELSE 1.0 END AS step FROM b WHERE lo IS NOT NULL),\n` +
          `h AS (SELECT LEAST(floor((v - lo) / step)::INTEGER, ${n - 1}) AS i, count(*) AS n FROM s, w GROUP BY 1)\n` +
          `SELECT (lo + g.i * step)::DOUBLE AS c0, (lo + (g.i + 1) * step)::DOUBLE AS c1, coalesce(h.n, 0)::DOUBLE AS c2\n` +
          `FROM w CROSS JOIN generate_series(0, ${n - 1}) AS g(i) LEFT JOIN h ON h.i = g.i ORDER BY g.i`;
        return out(
          p.id,
          [
            ['number', 'from'],
            ['number', 'to'],
            ['number', 'count'],
          ],
          await run(ctx, sql, ['number', 'number', 'number'], alias(3)),
          sql,
        );
      }
      const sql =
        `WITH s AS (SELECT ${v} AS v FROM ${t} ${w}),\n` +
        `f AS (SELECT q1, q2, q3, q1 - 1.5 * (q3 - q1) AS lf, q3 + 1.5 * (q3 - q1) AS hf FROM (SELECT quantile_cont(v, 0.25) AS q1, quantile_cont(v, 0.5) AS q2, quantile_cont(v, 0.75) AS q3 FROM s))\n` +
        `SELECT (SELECT min(v) FROM s, f WHERE v >= lf)::DOUBLE AS c0, q1::DOUBLE AS c1, q2::DOUBLE AS c2, q3::DOUBLE AS c3, ` +
        `(SELECT max(v) FROM s, f WHERE v <= hf)::DOUBLE AS c4, (SELECT count(*) FROM s, f WHERE v < lf OR v > hf)::DOUBLE AS c5 FROM f WHERE q1 IS NOT NULL`;
      const names = ['low', 'q1', 'median', 'q3', 'high', 'outliers'];
      return out(
        p.id,
        names.map((n) => ['number', n] as [ColType, string]),
        await run(
          ctx,
          sql,
          names.map(() => 'number' as const),
          alias(6),
        ),
        sql,
      );
    }
    case 'relationship': {
      const x = s.num(p.x);
      const y = s.num(p.y);
      const sql = `SELECT ${x} AS c0, ${y} AS c1 FROM ${t} ${s.where(`${x} IS NOT NULL`, `${y} IS NOT NULL`)} ORDER BY hash(${q(ROW_ID)}) LIMIT ${p.sample}`;
      return out(
        p.id,
        [
          ['number', p.x],
          ['number', p.y],
        ],
        await run(ctx, sql, ['number', 'number'], alias(2)),
        sql,
      );
    }
    case 'category_time': {
      const b = bucket(s, p.date, p.grain);
      const cat = s.cat(p.category);
      const sql = `SELECT ${b} AS c0, ${cat} AS c1, ${s.measure(p.measure)} AS c2, ${s.kindOf(cat)} AS k FROM ${t} ${s.where(`${s.date(p.date)} IS NOT NULL`)} GROUP BY 1, 2, 4 ORDER BY 1, 2 NULLS LAST`;
      const r = await runKinds(ctx, sql, ['date', 'text', 'number'], alias(3));
      return out(
        p.id,
        [
          ['date', p.date],
          ['text', p.category],
          ['number', measureColumnName(p.measure)],
        ],
        r.rows,
        sql,
        r.kinds,
      );
    }
  }
}

function out(
  id: string,
  cols: [ColType, string][],
  rows: PanelOut['rows'],
  sql: string,
  kinds?: RowKind[],
): PanelOut {
  const columns = cols.map(([type, name]) => ({ name, type }));
  return kinds ? { id, columns, rows, kinds, sql } : { id, columns, rows, sql };
}

export async function aggregate(
  ctx: MethodContext,
  p: WorkerParams<'aggregate'>,
): Promise<WorkerResult<'aggregate'>> {
  requireLoaded(ctx);
  const meta = await ensureStep(ctx, ctx.session.current);
  const scope = new Scope(meta.table as string, meta.columns, p.spec, p.filters);
  const kpis: Result['kpis'] = [];
  for (const k of p.spec.kpis) kpis.push(await kpi(ctx, scope, k));
  const panels: Result['panels'] = [];
  for (const pn of p.spec.panels) {
    ctx.progress('charts', panels.length, p.spec.panels.length);
    panels.push(await panel(ctx, scope, pn));
  }
  return { kpis, panels };
}
