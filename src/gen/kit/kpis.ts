// Which expected KPI values the README lists (docs/04 "Numeric check"): each one names a DAX measure and the
// filter under which Power BI must show the number DuckDB computed. Only measures whose DAX semantics are verified
// in knowledge/bi-expert (SUM, COUNTROWS, DIVIDE, SAMEPERIODLASTYEAR, ALL) get a number; a distinct count is listed
// only when the column has no blanks, so DISTINCTCOUNT's BLANK handling (not yet verified) cannot change it.
import type { DaxMeasure } from '../dax/measures.ts';
import type { KpiFormat } from './format.ts';
import type { StarPlan } from './plan.ts';

export type KpiQuery =
  | { kind: 'rows' }
  | { kind: 'sum'; column: string }
  /** Latest year with data against the year before it; needs both years non-empty and the earlier sum non-zero. */
  | { kind: 'yoy'; column: string; dateColumn: string }
  /** The category value with the largest sum, as a share of the total. */
  | { kind: 'share'; column: string; dimColumn: string }
  | { kind: 'distinct'; column: string };

export interface KpiPlan {
  id: string;
  measure: string;
  format: KpiFormat;
  query: KpiQuery;
  /** Table that holds the filter column, for the README instruction. */
  filterTable: string | null;
}

export const MAX_KPI_TOTALS = 3;

export function planKpis(plan: StarPlan, measures: readonly DaxMeasure[]): KpiPlan[] {
  const out: KpiPlan[] = [];
  const rows = measures.find((m) => m.kind === 'rows');
  if (rows)
    out.push({
      id: 'rows',
      measure: rows.name,
      format: '#,0',
      query: { kind: 'rows' },
      filterTable: null,
    });
  const totals = measures.filter((m) => m.kind === 'total');
  totals.slice(0, MAX_KPI_TOTALS).forEach((t, i) =>
    out.push({
      id: `total_${i + 1}`,
      measure: t.name,
      format: t.format,
      query: { kind: 'sum', column: t.column as string },
      filterTable: null,
    }),
  );
  const first = totals[0];
  if (first && plan.date) {
    const yoy = measures.find((m) => m.kind === 'yoy' && m.base === first.name);
    if (yoy)
      out.push({
        id: 'yoy_1',
        measure: yoy.name,
        format: '0.0%',
        query: { kind: 'yoy', column: first.column as string, dateColumn: plan.date.column },
        filterTable: plan.date.table,
      });
  }
  const dim = plan.dims[0];
  if (first && dim) {
    const share = measures.find(
      (m) => m.kind === 'share' && m.base === first.name && m.dimTable === dim.table,
    );
    if (share)
      out.push({
        id: 'share_1',
        measure: share.name,
        format: '0.0%',
        query: { kind: 'share', column: first.column as string, dimColumn: dim.column },
        filterTable: dim.table,
      });
  }
  const byName = new Map(plan.columns.map((c) => [c.name, c]));
  const distinct = measures.find(
    (m) => m.kind === 'distinct' && m.column !== null && byName.get(m.column)?.nulls === 0,
  );
  if (distinct)
    out.push({
      id: 'distinct_1',
      measure: distinct.name,
      format: '#,0',
      query: { kind: 'distinct', column: distinct.column as string },
      filterTable: null,
    });
  return out;
}

/** README label and check instruction for a computed KPI. `detail` is the year or category value the SQL chose. */
export function kpiText(
  k: KpiPlan,
  detail: string | null,
  plan: StarPlan,
): { label: string; checkEn: string; checkVi: string } {
  const short = (s: string) => (s.length > 40 ? `${s.slice(0, 39)}…` : s);
  switch (k.query.kind) {
    case 'yoy':
      return {
        label: `${k.measure} (Year = ${detail ?? ''})`,
        checkEn: `Card with [${k.measure}], filter ${plan.date?.table ?? 'dim_date'}[Year] = ${detail ?? ''}`,
        checkVi: `Thẻ (Card) với [${k.measure}], lọc ${plan.date?.table ?? 'dim_date'}[Year] = ${detail ?? ''}`,
      };
    case 'share':
      return {
        label: `${k.measure} (${k.query.dimColumn} = ${short(detail ?? '(blank)')})`,
        checkEn: `Table with ${k.filterTable}[${k.query.dimColumn}] and [${k.measure}], row "${short(detail ?? '(blank)')}"`,
        checkVi: `Bảng (Table) với ${k.filterTable}[${k.query.dimColumn}] và [${k.measure}], dòng "${short(detail ?? '(blank)')}"`,
      };
    default:
      return {
        label: k.measure,
        checkEn: `Card with [${k.measure}], no filter`,
        checkVi: `Thẻ (Card) với [${k.measure}], không lọc`,
      };
  }
}
