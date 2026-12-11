// DAX measures emitter: `powerbi/measures.dax` for Modeling > New measure (docs/04 §2, D6). Pure and deterministic.
// Templates are chosen by semantic type; names come from the star plan, so every table and column reference exists.
import { GenError } from '../errors.ts';
import { DIM_DATE_COLUMNS, type StarPlan, logicalOf, uniqueName } from '../kit/plan.ts';
import { daxCol, daxColumnRef, daxName, daxTable } from './escape.ts';

export type DaxFormat = '#,0' | '#,0.00' | '0.0%';

export type DaxMeasureKind =
  'rows' | 'total' | 'average' | 'distinct' | 'share' | 'py' | 'yoy' | 'ytd' | 'mom';

export interface DaxMeasure {
  name: string;
  kind: DaxMeasureKind;
  expr: string;
  format: DaxFormat;
  /** One-line description (EN) for the comment. */
  description: string;
  /** The source column, the base measure and the dimension, for KPIs and the README. */
  column: string | null;
  base: string | null;
  dimTable: string | null;
}

export const MAX_MEASURE_COLUMNS = 10;
export const MAX_TIME_MEASURES = 3;
export const MAX_SHARE_DIMS = 3;
export const MAX_DISTINCT_IDS = 3;

/** Functions the templates use; the lint rejects anything else. */
export const DAX_FUNCTIONS = new Set([
  'AVERAGE',
  'ALL',
  'CALCULATE',
  'COUNTROWS',
  'DATEADD',
  'DISTINCTCOUNT',
  'DIVIDE',
  'SAMEPERIODLASTYEAR',
  'SUM',
  'TOTALYTD',
]);

/** A measure name that is safe on the `Name =` line: no brackets, no `=`, no line breaks. */
function measureName(s: string): string {
  return daxName(s).replaceAll('[', '(').replaceAll(']', ')').replaceAll('=', '-').trim();
}

/** All column names of every table in the model (measure names must not equal any of them). */
export function modelColumnNames(plan: StarPlan): Set<string> {
  const names = new Set<string>(plan.factColumns);
  for (const d of plan.dims) [d.key, d.column, ...d.attributes].forEach((n) => names.add(n));
  if (plan.date) DIM_DATE_COLUMNS.forEach((n) => names.add(n));
  for (const c of plan.columns) names.add(c.name);
  return names;
}

export function planMeasures(plan: StarPlan): DaxMeasure[] {
  const fact = plan.factTable;
  const taken = modelColumnNames(plan);
  const out: DaxMeasure[] = [];
  const add = (m: Omit<DaxMeasure, 'name'> & { name: string }): DaxMeasure => {
    const name = uniqueName(measureName(m.name), new Set([...taken, ...out.map((x) => x.name)]));
    const made = { ...m, name };
    out.push(made);
    return made;
  };
  const byName = new Map(plan.columns.map((c) => [c.name, c]));

  add({
    name: 'Rows',
    kind: 'rows',
    expr: `COUNTROWS ( ${daxTable(fact)} )`,
    format: '#,0',
    description: `Number of rows in ${fact}.`,
    column: null,
    base: null,
    dimTable: null,
  });

  const totals: DaxMeasure[] = [];
  for (const m of plan.measures.slice(0, MAX_MEASURE_COLUMNS)) {
    const integer = logicalOf(byName.get(m)?.engineType ?? '') === 'integer';
    totals.push(
      add({
        name: `Total ${m}`,
        kind: 'total',
        expr: `SUM ( ${daxColumnRef(fact, m)} )`,
        format: integer ? '#,0' : '#,0.00',
        description: `Sum of ${m}.`,
        column: m,
        base: null,
        dimTable: null,
      }),
    );
    add({
      name: `Avg ${m}`,
      kind: 'average',
      expr: `AVERAGE ( ${daxColumnRef(fact, m)} )`,
      format: '#,0.00',
      description: `Average of ${m} over the rows where it is not blank.`,
      column: m,
      base: null,
      dimTable: null,
    });
  }

  for (const id of plan.ids.slice(0, MAX_DISTINCT_IDS))
    add({
      name: `Distinct ${id}`,
      kind: 'distinct',
      expr: `DISTINCTCOUNT ( ${daxColumnRef(fact, id)} )`,
      format: '#,0',
      description: `Number of different values of ${id}.`,
      column: id,
      base: null,
      dimTable: null,
    });

  const timed = totals.slice(0, MAX_TIME_MEASURES);
  for (const t of timed)
    for (const d of plan.dims.slice(0, MAX_SHARE_DIMS))
      add({
        name: `${t.name} % of ${d.column}`,
        kind: 'share',
        expr: `DIVIDE ( ${daxCol(t.name)}, CALCULATE ( ${daxCol(t.name)}, ALL ( ${daxTable(d.table)} ) ) )`,
        format: '0.0%',
        description: `Share of ${t.name} for each ${d.column}, out of all ${d.column} values.`,
        column: t.column,
        base: t.name,
        dimTable: d.table,
      });

  if (plan.date) {
    const date = daxColumnRef(plan.date.table, 'Date');
    for (const t of timed) {
      const py = add({
        name: `${t.name} PY`,
        kind: 'py',
        expr: `CALCULATE ( ${daxCol(t.name)}, SAMEPERIODLASTYEAR ( ${date} ) )`,
        format: t.format,
        description: `${t.name} for the same period one year earlier.`,
        column: t.column,
        base: t.name,
        dimTable: null,
      });
      add({
        name: `${t.name} YoY %`,
        kind: 'yoy',
        expr: `DIVIDE ( ${daxCol(t.name)} - ${daxCol(py.name)}, ${daxCol(py.name)} )`,
        format: '0.0%',
        description: `Change of ${t.name} against the same period one year earlier.`,
        column: t.column,
        base: t.name,
        dimTable: null,
      });
      add({
        name: `${t.name} YTD`,
        kind: 'ytd',
        expr: `TOTALYTD ( ${daxCol(t.name)}, ${date} )`,
        format: t.format,
        description: `${t.name} from 1 January to the end of the period.`,
        column: t.column,
        base: t.name,
        dimTable: null,
      });
      add({
        name: `${t.name} MoM %`,
        kind: 'mom',
        expr: `VAR prev = CALCULATE ( ${daxCol(t.name)}, DATEADD ( ${date}, -1, MONTH ) ) RETURN DIVIDE ( ${daxCol(t.name)} - prev, prev )`,
        format: '0.0%',
        description: `Change of ${t.name} against the previous month.`,
        column: t.column,
        base: t.name,
        dimTable: null,
      });
    }
  }
  return out;
}

export function renderMeasuresDax(plan: StarPlan, measures: readonly DaxMeasure[]): string {
  const lines = [
    `// Mise Starter Kit: DAX measures for ${daxName(plan.factTable)}. Generated by Mise from your data, not by AI.`,
    '// Power BI Desktop > Modeling > New measure: paste one block (the name line and the formula), press Enter, repeat.',
    '// Load the CSV files from the data folder first and keep the table names Power BI gives them (the file names).',
  ];
  if (plan.date)
    lines.push(
      `// Time intelligence (PY, YoY %, YTD, MoM %) needs dim_date marked as a date table (column Date) and related`,
      `// to ${daxName(plan.factTable)}[${daxName(plan.date.column)}]: see schema/star_schema.md.`,
    );
  lines.push('');
  for (const m of measures)
    lines.push(`// ${daxName(m.description)} Format: ${m.format}`, `${m.name} =`, m.expr, '');
  return lines.join('\n');
}

/** Tables and their columns as Power BI will have them, for the lint. */
export function modelTables(plan: StarPlan): Map<string, Set<string>> {
  const t = new Map<string, Set<string>>();
  t.set(plan.factTable, new Set(plan.factColumns));
  if (plan.star) t.set(plan.flatTable, new Set(plan.columns.map((c) => c.name)));
  for (const d of plan.dims) t.set(d.table, new Set([d.key, d.column, ...d.attributes]));
  if (plan.date) t.set(plan.date.table, new Set(DIM_DATE_COLUMNS));
  return t;
}

/**
 * Static lint (docs/04 "Validating DAX"): balanced parentheses, closed quotes and brackets, only allow-listed
 * functions, every `'T'` is a model table, every `'T'[C]` a column of T, every bare `[M]` a measure, no `/`.
 */
export function lintDax(measures: readonly DaxMeasure[], plan: StarPlan): string[] {
  const tables = modelTables(plan);
  const names = new Set(measures.map((m) => m.name));
  const errors: string[] = [];
  const cols = modelColumnNames(plan);
  for (const m of measures) {
    if (cols.has(m.name)) errors.push(`${m.name}: measure name equals a column name`);
    const e = m.expr;
    let depth = 0;
    let i = 0;
    let lastTable: string | null = null;
    while (i < e.length) {
      const ch = e[i] as string;
      if (ch === "'") {
        let j = i + 1;
        let name = '';
        for (;;) {
          if (j >= e.length) {
            errors.push(`${m.name}: unclosed '`);
            return errors;
          }
          if (e[j] === "'" && e[j + 1] === "'") {
            name += "'";
            j += 2;
          } else if (e[j] === "'") break;
          else name += e[j++];
        }
        if (!tables.has(name)) errors.push(`${m.name}: unknown table '${name}'`);
        lastTable = name;
        i = j + 1;
        continue;
      }
      if (ch === '[') {
        let j = i + 1;
        let name = '';
        for (;;) {
          if (j >= e.length) {
            errors.push(`${m.name}: unclosed [`);
            return errors;
          }
          if (e[j] === ']' && e[j + 1] === ']') {
            name += ']';
            j += 2;
          } else if (e[j] === ']') break;
          else name += e[j++];
        }
        if (lastTable !== null && e[i - 1] === "'") {
          if (!tables.get(lastTable)?.has(name))
            errors.push(`${m.name}: unknown column '${lastTable}'[${name}]`);
        } else if (!names.has(name)) errors.push(`${m.name}: unknown measure [${name}]`);
        lastTable = null;
        i = j + 1;
        continue;
      }
      if (ch === '"') {
        errors.push(`${m.name}: string literals are not used by the templates`);
        break;
      }
      if (ch === '(') depth++;
      if (ch === ')' && --depth < 0) errors.push(`${m.name}: unbalanced )`);
      if (ch === '/') errors.push(`${m.name}: use DIVIDE, not /`);
      const fn = /^[A-Z][A-Z0-9_]*(?=\s*\()/.exec(e.slice(i));
      if (fn && (i === 0 || !/[A-Za-z0-9_]/.test(e[i - 1] as string))) {
        if (!DAX_FUNCTIONS.has(fn[0])) errors.push(`${m.name}: unknown function ${fn[0]}`);
        i += fn[0].length;
        continue;
      }
      lastTable = null;
      i++;
    }
    if (depth > 0) errors.push(`${m.name}: unbalanced (`);
  }
  if (names.size !== measures.length) errors.push('duplicate measure name');
  return errors;
}

/** Plan, render and lint. Throws if the lint finds anything (a template bug, never the user's fault). */
export function emitMeasuresDax(plan: StarPlan): { measures: DaxMeasure[]; text: string } {
  const measures = planMeasures(plan);
  const errors = lintDax(measures, plan);
  if (errors.length > 0) throw new GenError('INVALID_MODEL', `DAX lint: ${errors.join('; ')}`);
  return { measures, text: renderMeasuresDax(plan, measures) };
}
