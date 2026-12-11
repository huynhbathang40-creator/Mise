// Measurements the star planner needs, computed by DuckDB on the cleaned table: exact distinct and null counts, one
// example value per column (it stays in the user's own download), functional dependence between candidate
// dimensions, and the range of the primary date. Counts are cast to INTEGER and values to VARCHAR in SQL.
import type { Profile, SemanticType } from '../../contracts/profile.ts';
import type { EngineDb } from '../duckdb.ts';
import { type KitColumnInput, dimCandidates } from '../../gen/kit/plan.ts';
import { sqlId } from './sql.ts';

export const ROW_ID = '_mise_row';

/** Columns of a table in order, with their DuckDB types. */
export async function describeTable(
  db: EngineDb,
  table: string,
): Promise<{ name: string; type: string }[]> {
  const rows = await db.query(
    `SELECT column_name::VARCHAR AS name, column_type::VARCHAR AS type FROM (DESCRIBE ${sqlId(table)})`,
  );
  return rows.map((r) => ({ name: String(r.name), type: String(r.type) }));
}

const int = (v: unknown) => (typeof v === 'number' ? v : Number(v ?? 0));

/** Semantic type for a column the profile does not describe (a column Mise added, such as `is_outlier_*`). */
function fallbackSemantic(type: string): SemanticType {
  return type === 'BOOLEAN' ? 'boolean' : 'high_card_text';
}

/**
 * Measure every column of the cleaned table (all of them, in table order, except `_mise_row`), with the semantic
 * type from the profile of that step.
 */
export async function measureColumns(
  db: EngineDb,
  table: string,
  profile: Profile | null,
): Promise<{ columns: KitColumnInput[]; hasRowId: boolean }> {
  const described = await describeTable(db, table);
  const hasRowId = described.some((c) => c.name === ROW_ID);
  const semantic = new Map((profile?.columns ?? []).map((c) => [c.name, c.semantic_type]));
  const cols = described
    .filter((c) => c.name !== ROW_ID)
    .map((c) => ({ ...c, semantic: semantic.get(c.name) ?? fallbackSemantic(c.type) }));
  if (cols.length === 0) return { columns: [], hasRowId };
  const parts = ['count(*)::INTEGER AS "rows"'];
  cols.forEach((c, i) => {
    const q = sqlId(c.name);
    const example = hasRowId
      ? `arg_min(${q}::VARCHAR, ${sqlId(ROW_ID)}) FILTER (WHERE ${q} IS NOT NULL)`
      : `min(${q}::VARCHAR)`;
    parts.push(
      `(count(*) - count(${q}))::INTEGER AS "n_${i}"`,
      `count(DISTINCT ${q})::INTEGER AS "d_${i}"`,
      `${example} AS "e_${i}"`,
    );
  });
  const [r] = await db.query(`SELECT ${parts.join(', ')} FROM ${sqlId(table)}`);
  const row = r ?? {};
  const columns = cols.map((c, i) => {
    const e = row[`e_${i}`];
    return {
      name: c.name,
      engineType: c.type,
      semantic: c.semantic,
      rows: int(row.rows),
      nulls: int(row[`n_${i}`]),
      distinct: int(row[`d_${i}`]),
      example: e === null || e === undefined ? null : String(e).slice(0, 256),
    };
  });
  return { columns, hasRowId };
}

/** For each candidate a: the other candidates b with at most one value per a (NULL counts as a value). */
export async function dependents(
  db: EngineDb,
  table: string,
  columns: readonly KitColumnInput[],
  primaryDate: string | null,
): Promise<{ column: string; dependents: string[] }[]> {
  const cands = dimCandidates(columns, primaryDate);
  const out: { column: string; dependents: string[] }[] = [];
  for (const a of cands) {
    const others = cands.filter((b) => b !== a);
    if (others.length === 0) {
      out.push({ column: a.name, dependents: [] });
      continue;
    }
    const inner = others
      .map(
        (b, i) =>
          `count(DISTINCT ${sqlId(b.name)}) + max(CASE WHEN ${sqlId(b.name)} IS NULL THEN 1 ELSE 0 END) AS "k_${i}"`,
      )
      .join(', ');
    const outer = others.map((_, i) => `max("k_${i}")::INTEGER AS "k_${i}"`).join(', ');
    const [r] = await db.query(
      `SELECT ${outer} FROM (SELECT ${inner} FROM ${sqlId(table)} GROUP BY ${sqlId(a.name)})`,
    );
    out.push({
      column: a.name,
      dependents: others.filter((_, i) => int(r?.[`k_${i}`]) <= 1).map((b) => b.name),
    });
  }
  return out;
}

export async function dateRange(
  db: EngineDb,
  table: string,
  column: string,
): Promise<{ min: string; max: string } | null> {
  const q = sqlId(column);
  const [r] = await db.query(
    `SELECT strftime(min(${q}), '%Y-%m-%d') AS "min", strftime(max(${q}), '%Y-%m-%d') AS "max" FROM ${sqlId(table)}`,
  );
  if (!r || r.min === null || r.max === null) return null;
  return { min: String(r.min), max: String(r.max) };
}
