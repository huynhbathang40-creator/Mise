// Star schema planner (docs/04 §1, skill star-schema). Pure: the engine measures the cleaned table (distinct counts,
// nulls, functional dependence, date range) and this module decides the tables. Every emitter of the kit (build SQL,
// DAX, Tableau, star_schema.md, README) reads the same plan, so table and column names agree everywhere.
//
// Table names are the CSV file stems (`fact_sales`, `dim_region`, `dim_date`): Power BI's Text/CSV connector names a
// table after its file, so the DAX in measures.dax works without renaming anything.
import type { SemanticType } from '../../contracts/profile.ts';
import { GenError } from '../errors.ts';

export type KitLogicalType = 'integer' | 'decimal' | 'date' | 'datetime' | 'boolean' | 'text';

/** One column of the cleaned (flat) table, measured by the engine. Example values stay in the user's download. */
export interface KitColumnInput {
  name: string;
  /** DuckDB type of the cleaned column, e.g. `BIGINT`, `DECIMAL(6,2)`, `DATE`, `VARCHAR`. */
  engineType: string;
  semantic: SemanticType;
  rows: number;
  nulls: number;
  /** Exact count of distinct non-null values. */
  distinct: number;
  example: string | null;
}

export interface PlanInput {
  kitName: string;
  columns: readonly KitColumnInput[];
  /** For each dimension candidate, the other candidates it determines (at most one value of b per a, nulls counted). */
  dependents: readonly { column: string; dependents: readonly string[] }[];
  /** The date column related to dim_date (must be a DATE column), or null. */
  primaryDate: string | null;
  /** MIN and MAX of the primary date as `YYYY-MM-DD`, or null when it has no values. */
  dateRange: { min: string; max: string } | null;
  /** Measure columns to list first (from the dashboard KPIs), in order. */
  preferredMeasures?: readonly string[];
}

export interface StarDim {
  table: string;
  /** The natural value column (the dimension's name). */
  column: string;
  /** Integer surrogate key, `DENSE_RANK() OVER (ORDER BY column)`; also the fact's foreign key. */
  key: string;
  /** Columns that depend on `column` and move into this dimension. */
  attributes: string[];
  distinct: number;
}

export interface StarDate {
  table: 'dim_date';
  /** The fact column related to dim_date[Date]. */
  column: string;
  /** Whole years: 1 January of the first year to 31 December of the last (time intelligence needs them). */
  from: string;
  to: string;
}

export interface StarPlan {
  kitName: string;
  /** `clean_<kit>`: every cleaned column, one table (Tableau and the M recipe use this one). */
  flatTable: string;
  /** `fact_<kit>`, or the flat table when no dimension qualifies (a flat table + dim_date is valid for Power BI). */
  factTable: string;
  star: boolean;
  /** Fact columns in order: the flat columns, with each dimension's columns replaced by its key. */
  factColumns: string[];
  dims: StarDim[];
  date: StarDate | null;
  /** Numeric measure columns, preferred ones first. */
  measures: string[];
  /** Id columns (distinct counts). */
  ids: string[];
  columns: KitColumnInput[];
}

export const MAX_DIM_DISTINCT = 1000;
export const MAX_DIMS = 8;
export const DIM_DATE_COLUMNS = [
  'Date',
  'Year',
  'Quarter',
  'Month',
  'Month Name',
  'Month Name VI',
  'Week',
  'Day',
  'Is Weekend',
] as const;

/** Logical type of a DuckDB column type, for the data dictionary and the templates. */
export function logicalOf(engineType: string): KitLogicalType {
  const t = engineType.trim().toUpperCase();
  if (
    /^(TINYINT|SMALLINT|INTEGER|INT|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT|UHUGEINT)$/.test(
      t,
    )
  )
    return 'integer';
  if (/^(DECIMAL|NUMERIC)(\(.*\))?$/.test(t) || /^(DOUBLE|FLOAT|REAL)$/.test(t)) return 'decimal';
  if (t === 'DATE') return 'date';
  if (t.startsWith('TIMESTAMP')) return 'datetime';
  if (t === 'BOOLEAN') return 'boolean';
  return 'text';
}

const isNumeric = (c: KitColumnInput) => {
  const l = logicalOf(c.engineType);
  return l === 'integer' || l === 'decimal';
};

/** A file-name-safe slug: lowercase ASCII, Vietnamese diacritics removed, other characters to `_`. */
export function slug(s: string, fallback: string): string {
  const out = s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 56)
    .replace(/_+$/g, '');
  return out || fallback;
}

/** `base`, else `base 2`, `base 3`, ... (or with `_` for file stems), avoiding every name in `taken`. */
export function uniqueName(base: string, taken: ReadonlySet<string>, sep = ' '): string {
  const lower = new Set([...taken].map((t) => t.toLowerCase()));
  if (!lower.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const n = `${base}${sep}${i}`;
    if (!lower.has(n.toLowerCase())) return n;
  }
}

/** Columns the engine should test for dimensions and functional dependence. */
export function dimCandidates(
  columns: readonly KitColumnInput[],
  primaryDate: string | null,
): KitColumnInput[] {
  return columns.filter(
    (c) =>
      (c.semantic === 'category' || c.semantic === 'geo') &&
      c.name !== primaryDate &&
      c.distinct >= 1 &&
      c.distinct <= MAX_DIM_DISTINCT &&
      c.distinct < c.rows,
  );
}

function wholeYears(range: { min: string; max: string }): { from: string; to: string } {
  const y = (d: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d))
      throw new GenError('INVALID_MODEL', 'date range must be YYYY-MM-DD');
    return d.slice(0, 4);
  };
  return { from: `${y(range.min)}-01-01`, to: `${y(range.max)}-12-31` };
}

export function planStar(input: PlanInput): StarPlan {
  const columns = [...input.columns];
  const names = new Set(columns.map((c) => c.name));
  if (names.size !== columns.length)
    throw new GenError('INVALID_MODEL', 'duplicate column name in the cleaned table');
  const byName = new Map(columns.map((c) => [c.name, c]));

  // Primary date: a DATE column with values.
  let date: StarDate | null = null;
  const pd = input.primaryDate === null ? undefined : byName.get(input.primaryDate);
  if (pd && logicalOf(pd.engineType) === 'date' && input.dateRange)
    date = { table: 'dim_date', column: pd.name, ...wholeYears(input.dateRange) };

  // Dimensions: finest candidate first (most distinct values), it absorbs the coarser columns it determines.
  const candidates = dimCandidates(columns, date?.column ?? null).sort(
    (a, b) => b.distinct - a.distinct || columns.indexOf(a) - columns.indexOf(b),
  );
  const dependents = new Map(input.dependents.map((d) => [d.column, new Set(d.dependents)]));
  const absorbed = new Set<string>();
  const roots: { col: KitColumnInput; attributes: string[] }[] = [];
  for (const c of candidates) {
    if (absorbed.has(c.name) || roots.length >= MAX_DIMS) continue;
    const deps = dependents.get(c.name) ?? new Set<string>();
    const attributes = candidates
      .filter(
        (b) =>
          b !== c && !absorbed.has(b.name) && !roots.some((r) => r.col === b) && deps.has(b.name),
      )
      .map((b) => b.name);
    attributes.forEach((a) => absorbed.add(a));
    roots.push({ col: c, attributes });
  }

  const fileStems = new Set<string>(['date']);
  const allNames = new Set(names);
  const dims: StarDim[] = roots
    .sort((a, b) => columns.indexOf(a.col) - columns.indexOf(b.col))
    .map(({ col, attributes }) => {
      const stem = uniqueName(slug(col.name, `col${columns.indexOf(col) + 1}`), fileStems, '_');
      fileStems.add(stem);
      const key = uniqueName(`${col.name} Key`, allNames);
      allNames.add(key);
      return {
        table: `dim_${stem}`,
        column: col.name,
        key,
        attributes: attributes.sort(
          (a, b) => columns.indexOf(byName.get(a)!) - columns.indexOf(byName.get(b)!),
        ),
        distinct: col.distinct,
      };
    });

  const inDim = new Map<string, StarDim>();
  for (const d of dims) {
    inDim.set(d.column, d);
    for (const a of d.attributes) inDim.set(a, d);
  }
  const factColumns: string[] = [];
  for (const c of columns) {
    const d = inDim.get(c.name);
    if (!d) factColumns.push(c.name);
    else if (d.column === c.name) factColumns.push(d.key);
  }

  const preferred = (input.preferredMeasures ?? []).filter((m) => {
    const c = byName.get(m);
    return c !== undefined && c.semantic === 'measure' && isNumeric(c);
  });
  const measures = [
    ...new Set([
      ...preferred,
      ...columns.filter((c) => c.semantic === 'measure' && isNumeric(c)).map((c) => c.name),
    ]),
  ];
  const ids = columns.filter((c) => c.semantic === 'id').map((c) => c.name);

  const star = dims.length > 0;
  return {
    kitName: input.kitName,
    flatTable: `clean_${input.kitName}`,
    factTable: star ? `fact_${input.kitName}` : `clean_${input.kitName}`,
    star,
    factColumns: star ? factColumns : columns.map((c) => c.name),
    dims,
    date,
    measures,
    ids,
    columns,
  };
}
