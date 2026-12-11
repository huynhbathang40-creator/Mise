// Insight facts (docs/05 steps 1 and 2): run the fixed fact queries for a dashboard spec, keep each query's SQL, rank by
// effect size. Every number comes from DuckDB (or, for data quality, from the Health Score profile); nothing here writes
// a sentence. The result is local only: `InsightFact` holds raw labels and SQL and never leaves the device.
import type { DashboardSpec, Grain, Measure } from '../../contracts/dashboard.ts';
import { INSIGHT_KINDS } from '../../contracts/insight.ts';
import type { InsightFact, InsightKind } from '../../contracts/insight.ts';
import type { Row, SqlValue } from '../duckdb.ts';
import { profile } from '../methods/profile.ts';
import type { ColMeta, MethodContext } from '../session.ts';
import { candidatesFor } from './candidates.ts';
import type { Candidate } from './candidates.ts';
import { dateExpr, isDateType, measureExpr, nameLooksLikeId, numExpr, q } from './expr.ts';
import {
  extremePeriodSql,
  outlierSql,
  periodChangeSql,
  top3Sql,
  topShareSql,
  trendSql,
} from './sql.ts';

/** How a SQL result column becomes a fact value. */
type Shape = 'number' | 'integer' | 'percent' | 'period' | 'direction' | 'label';
const SHAPES: Record<InsightKind, Record<string, Shape>> = {
  period_change: {
    value: 'number',
    prev_value: 'number',
    change: 'percent',
    period: 'period',
    prev_period: 'period',
    direction: 'direction',
  },
  best_period: { period: 'period', value: 'number' },
  worst_period: { period: 'period', value: 'number' },
  trend_direction: {
    direction: 'direction',
    from_period: 'period',
    to_period: 'period',
    periods: 'integer',
  },
  top_category_share: { top: 'label', share: 'percent' },
  concentration_top3: { share: 'percent', n_groups: 'integer', top_n: 'integer' },
  outlier_count: { outliers: 'integer', share: 'percent' },
  data_quality: { score: 'number', issues: 'integer' },
};

/** Tie-break when two facts have the same effect: the order people read them in. */
const PRIORITY: readonly InsightKind[] = [
  'period_change',
  'top_category_share',
  'trend_direction',
  'best_period',
  'worst_period',
  'concentration_top3',
  'outlier_count',
  'data_quality',
];
export const MAX_PER_KIND = 2;
export const MAX_FACTS_OUT = 32;

type Partial_ = Omit<InsightFact, 'id'>;

function toValues(
  kind: InsightKind,
  row: Row,
  column: string | null,
  intMeasure: boolean,
): InsightFact['values'] | null {
  const out: InsightFact['values'] = {};
  for (const [name, shape] of Object.entries(SHAPES[kind])) {
    const v: SqlValue | undefined = row[name];
    if (v === null || v === undefined) return null;
    switch (shape) {
      case 'number':
      case 'integer':
      case 'percent': {
        const n = typeof v === 'number' ? v : Number(v);
        if (!Number.isFinite(n)) return null;
        const fmt =
          shape === 'percent'
            ? 'percent'
            : shape === 'integer' || (intMeasure && (name === 'value' || name === 'prev_value'))
              ? 'integer'
              : 'number';
        out[name] = { t: 'number', value: n, fmt };
        break;
      }
      case 'period':
        out[name] = { t: 'period', value: String(v) };
        break;
      case 'direction':
        if (v !== 'up' && v !== 'down' && v !== 'flat') return null;
        out[name] = { t: 'direction', value: v };
        break;
      case 'label': {
        const rows = Number(row.top_rows);
        if (!Number.isFinite(rows) || column === null) return null;
        out[name] = { t: 'label', value: String(v), column, rows };
        break;
      }
    }
  }
  return out;
}

async function one(ctx: MethodContext, sql: string): Promise<Row | null> {
  try {
    return (await ctx.db.query(sql))[0] ?? null;
  } catch {
    return null; // a failing fact is skipped; raw DuckDB messages can quote cell values, so none is forwarded
  }
}

const isInt = (m: Measure) => m.agg === 'count' || m.agg === 'count_distinct';
const names = (...c: (string | null)[]) => c.filter((x): x is string => x !== null);

async function run(
  ctx: MethodContext,
  table: string,
  byName: Map<string, ColMeta>,
  c: Candidate,
): Promise<Partial_ | null> {
  if (c.kind === 'outlier_count') {
    const col = byName.get(c.column);
    const num = col ? numExpr(col) : null;
    if (!col || num === null || nameLooksLikeId(col.name)) return null;
    const sql = outlierSql(table, num);
    const row = await one(ctx, sql);
    const values = row && toValues(c.kind, row, null, false);
    return values
      ? { kind: c.kind, columns: [col.name], grain: null, values, sql, effect: Number(row?.effect) }
      : null;
  }
  const measure = measureExpr(c.measure, byName);
  if (measure === null) return null;
  if ('category' in c) {
    const col = byName.get(c.category);
    if (!col) return null;
    const input = { table, category: `${q(col.name)}::VARCHAR`, measure };
    const sql = c.kind === 'top_category_share' ? topShareSql(input) : top3Sql(input);
    const row = await one(ctx, sql);
    const values = row && toValues(c.kind, row, col.name, false);
    return values
      ? {
          kind: c.kind,
          columns: names(col.name, c.measure.column),
          grain: null,
          values,
          sql,
          effect: Number(row?.effect),
        }
      : null;
  }
  const dcol = byName.get(c.date);
  if (!dcol) return null;
  const input = { table, date: dateExpr(dcol), measure, grain: c.grain as Grain };
  const sql =
    c.kind === 'period_change'
      ? periodChangeSql(input)
      : c.kind === 'trend_direction'
        ? trendSql(input)
        : extremePeriodSql(input, c.kind === 'best_period' ? 'best' : 'worst');
  const row = await one(ctx, sql);
  const values = row && toValues(c.kind, row, null, isInt(c.measure));
  return values
    ? {
        kind: c.kind,
        columns: names(c.measure.column, dcol.name),
        grain: c.grain,
        values,
        sql,
        effect: Number(row?.effect),
      }
    : null;
}

/** Data quality caveat, from the Health Score of the current step (code, docs/02). */
async function dataQuality(
  ctx: MethodContext,
  fallbackColumn: string | undefined,
): Promise<Partial_ | null> {
  try {
    const p = await profile(ctx, { step: null });
    const open = p.issues.filter((i) => i.affected_count > 0);
    if (open.length === 0 || p.health.score >= 100) return null;
    const sql =
      `-- The Health Score is worked out by Mise from the counts these checks return (see the score screen).\n` +
      open.map((i) => i.sql.trim()).join(';\n\n');
    return {
      kind: 'data_quality',
      columns: [open[0]?.column ?? fallbackColumn ?? ''],
      grain: null,
      values: {
        score: { t: 'number', value: p.health.score, fmt: 'number' },
        issues: { t: 'number', value: new Set(open.map((i) => i.id)).size, fmt: 'integer' },
      },
      sql,
      effect: Math.min(1, (100 - p.health.score) / 50),
    };
  } catch {
    return null;
  }
}

/** Facts for a spec, ranked by effect (largest first), at most two per kind, at most 32, ids `i1`... in that order. */
export async function generateFacts(
  ctx: MethodContext,
  table: string,
  columns: readonly ColMeta[],
  spec: DashboardSpec,
): Promise<InsightFact[]> {
  const byName = new Map(columns.filter((c) => !c.added).map((c) => [c.name, c]));
  const found: Partial_[] = [];
  for (const c of candidatesFor(spec)) {
    const f = await run(ctx, table, byName, c);
    if (f && Number.isFinite(f.effect)) found.push(f);
  }
  const dq = await dataQuality(ctx, [...byName.keys()][0]);
  if (dq && dq.columns[0]) found.push(dq);
  const rank = (k: InsightKind) => PRIORITY.indexOf(k);
  found.sort((a, b) => b.effect - a.effect || rank(a.kind) - rank(b.kind));
  const perKind = new Map<InsightKind, number>();
  const kept: InsightFact[] = [];
  for (const f of found) {
    const n = perKind.get(f.kind) ?? 0;
    if (n >= MAX_PER_KIND || kept.length >= MAX_FACTS_OUT) continue;
    perKind.set(f.kind, n + 1);
    kept.push({ ...f, id: `i${kept.length + 1}` });
  }
  return kept;
}

export { INSIGHT_KINDS, isDateType };
