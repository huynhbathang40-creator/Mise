// Expected KPI values for the README, computed by DuckDB on the cleaned (flat) table, which has the same rows as
// the fact table. Each value is the number the named DAX measure must show under the stated filter. Values leave
// SQL as decimal text (`printf`) and are formatted by code (src/gen/kit/format.ts), never by an LLM.
import type { EngineDb } from '../duckdb.ts';
import { type KpiPlan, type KpiQuery, kpiText } from '../../gen/kit/kpis.ts';
import { formatKpi } from '../../gen/kit/format.ts';
import type { StarPlan } from '../../gen/kit/plan.ts';
import { sqlId } from './sql.ts';

export interface ComputedKpi {
  id: string;
  label: string;
  value: string;
  sql: string;
  checkEn: string;
  checkVi: string;
}

/** SQL returning one row `{v, detail}` (or no row when the KPI does not apply to this data). */
export function kpiSql(q: KpiQuery, table: string): string {
  const t = sqlId(table);
  switch (q.kind) {
    case 'rows':
      return `SELECT count(*)::VARCHAR AS v, NULL::VARCHAR AS detail FROM ${t}`;
    case 'distinct':
      return `SELECT count(DISTINCT ${sqlId(q.column)})::VARCHAR AS v, NULL::VARCHAR AS detail FROM ${t}`;
    case 'sum':
      return `SELECT printf('%.6f', sum(${sqlId(q.column)})::DOUBLE) AS v, NULL::VARCHAR AS detail FROM ${t}`;
    case 'yoy': {
      const c = sqlId(q.column);
      const d = sqlId(q.dateColumn);
      return [
        `WITH y AS (SELECT year(${d}) AS yr, sum(${c})::DOUBLE AS s FROM ${t} WHERE ${d} IS NOT NULL GROUP BY 1),`,
        'cur AS (SELECT max(yr) AS yr FROM y)',
        "SELECT printf('%.8f', (c.s - p.s) / p.s) AS v, c.yr::VARCHAR AS detail",
        'FROM y c JOIN cur ON c.yr = cur.yr JOIN y p ON p.yr = c.yr - 1',
        'WHERE p.s IS NOT NULL AND p.s <> 0 AND c.s IS NOT NULL',
      ].join(' ');
    }
    case 'share': {
      const c = sqlId(q.column);
      const k = sqlId(q.dimColumn);
      return [
        `WITH g AS (SELECT ${k}::VARCHAR AS k, sum(${c})::DOUBLE AS s FROM ${t} GROUP BY 1),`,
        `tot AS (SELECT sum(${c})::DOUBLE AS s FROM ${t})`,
        "SELECT printf('%.8f', g.s / tot.s) AS v, g.k AS detail FROM g, tot",
        'WHERE tot.s IS NOT NULL AND tot.s <> 0 AND g.s IS NOT NULL',
        'ORDER BY g.s DESC, g.k NULLS LAST LIMIT 1',
      ].join(' ');
    }
  }
}

export async function computeKpis(
  db: EngineDb,
  plan: StarPlan,
  kpis: readonly KpiPlan[],
  table: string,
): Promise<ComputedKpi[]> {
  const out: ComputedKpi[] = [];
  for (const k of kpis) {
    const sql = kpiSql(k.query, table);
    const [r] = await db.query(sql);
    if (!r || r.v === null || r.v === undefined) continue;
    const detail = r.detail === null || r.detail === undefined ? null : String(r.detail);
    const text = kpiText(k, detail, plan);
    out.push({
      id: k.id,
      label: text.label.slice(0, 128),
      value: formatKpi(String(r.v), k.format),
      sql,
      checkEn: text.checkEn,
      checkVi: text.checkVi,
    });
  }
  return out;
}
