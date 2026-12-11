// `buildKit` (ADR 0002, docs/04 §4, D6). Owner: bi-expert (build contract §3). The Starter Kit as one zip, built in
// the worker from the current step table: copy-paste text files only (cleaned CSVs in UTF-8 with BOM, star schema
// notes, DAX, Power Query M, Tableau calculated fields and a README with expected KPI values computed here by
// DuckDB). Nothing leaves the device by network: the zip is a transferred ArrayBuffer the user saves.
import type { DashboardSpec } from '../../contracts/dashboard.ts';
import { type KitManifest, KIT_VERSION, kitManifestSchema } from '../../contracts/kit.ts';
import type { Recipe } from '../../contracts/recipe.ts';
import type { WorkerParams, WorkerResult } from '../../contracts/worker.ts';
import { emitMeasuresDax } from '../../gen/dax/measures.ts';
import { GenError } from '../../gen/errors.ts';
import { planKpis } from '../../gen/kit/kpis.ts';
import { type KitColumnInput, logicalOf, planStar } from '../../gen/kit/plan.ts';
import { renderReadme } from '../../gen/kit/readme.ts';
import { renderDataDictionary, renderStarSchemaMd } from '../../gen/kit/schema.ts';
import { emitRecipeM } from '../../gen/m/recipe.ts';
import { emitCalculatedFields } from '../../gen/tableau/fields.ts';
import type { EngineDb } from '../duckdb.ts';
import { EngineError } from '../errors.ts';
import { UTF8_BOM, concatBytes, exportCsv } from '../kit/csv.ts';
import { computeKpis } from '../kit/kpis.ts';
import { sqlId, sqlStr } from '../kit/sql.ts';
import { ORDER_KEY, starTables } from '../kit/star.ts';
import { dateRange, dependents, measureColumns } from '../kit/stats.ts';
import { zipKit } from '../kit/zip.ts';
import type { MethodContext } from '../session.ts';

type KitFileKind = KitManifest['files'][number]['kind'];

/** The date column dim_date relates to: the dashboard's date filter, its first trend, or the first DATE column. */
export function primaryDate(
  spec: DashboardSpec,
  columns: readonly KitColumnInput[],
): string | null {
  const isDate = (n: string | null | undefined): n is string =>
    n != null && columns.some((c) => c.name === n && logicalOf(c.engineType) === 'date');
  if (isDate(spec.filters.date)) return spec.filters.date;
  for (const p of spec.panels)
    if ((p.kind === 'trend' || p.kind === 'category_time') && isDate(p.date)) return p.date;
  return (
    columns.find((c) => c.semantic === 'date' && logicalOf(c.engineType) === 'date')?.name ??
    columns.find((c) => logicalOf(c.engineType) === 'date')?.name ??
    null
  );
}

/** Measure columns the dashboard uses, KPIs first (they lead the DAX and the README). */
export function preferredMeasures(spec: DashboardSpec): string[] {
  const out: string[] = [];
  const use = (m: { agg: string; column: string | null }) => {
    if (m.column && (m.agg === 'sum' || m.agg === 'avg')) out.push(m.column);
  };
  spec.kpis.forEach((k) => use(k.measure));
  for (const p of spec.panels) if ('measure' in p) use(p.measure);
  return [...new Set(out)];
}

/** Upper-cased columns that hold ß or ẞ (docs/04 §5.5 row 4): their M step gets a note. */
async function sharpSColumns(
  db: EngineDb,
  table: string,
  recipe: Recipe,
  present: ReadonlySet<string>,
): Promise<string[]> {
  const cols = [
    ...new Set(recipe.steps.flatMap((s) => (s.op === 'standardize_case' ? s.columns : []))),
  ].filter((c) => present.has(c));
  if (cols.length === 0) return [];
  const parts = cols.map((c, i) => {
    const v = `${sqlId(c)}::VARCHAR`;
    return `coalesce(bool_or(contains(${v}, ${sqlStr('ß')}) OR contains(${v}, ${sqlStr('ẞ')})), false) AS "s_${i}"`;
  });
  const [r] = await db.query(`SELECT ${parts.join(', ')} FROM ${sqlId(table)}`);
  return cols.filter((_, i) => r?.[`s_${i}`] === true);
}

const enc = new TextEncoder();
const utf8 = (s: string) => enc.encode(s);
const utf8Bom = (s: string) => concatBytes([UTF8_BOM, enc.encode(s)]);

interface Entry {
  path: string;
  kind: KitFileKind;
  bytes: Uint8Array;
  bom: boolean;
}

export async function buildKit(
  ctx: MethodContext,
  p: WorkerParams<'buildKit'>,
): Promise<WorkerResult<'buildKit'>> {
  const { recipe, spec, name, created } = p;
  const { db, session } = ctx;
  const table = session.steps[session.current]?.table;
  if (!table)
    throw new EngineError(
      'BAD_PARAMS',
      'No cleaned table to build a kit from. Load a file first.',
      null,
    );
  const profile = session.profiles.get(session.current) ?? null;
  const total = 6;

  ctx.progress('kit_measure', 0, total);
  const { columns, hasRowId } = await measureColumns(db, table, profile);
  if (columns.length === 0)
    throw new EngineError('BAD_PARAMS', 'The cleaned table has no columns.', null);
  const date = primaryDate(spec, columns);
  const plan = planStar({
    kitName: name,
    columns,
    dependents: await dependents(db, table, columns, date),
    primaryDate: date,
    dateRange: date === null ? null : await dateRange(db, table, date),
    preferredMeasures: preferredMeasures(spec),
  });

  // Text files first: a recipe the M emitter refuses stops the kit before any export work.
  ctx.progress('kit_emit', 1, total);
  let pq: string;
  try {
    pq = emitRecipeM(recipe, {
      fileName: `${name}.${recipe.source.kind}`,
      sharpSColumns: await sharpSColumns(db, table, recipe, new Set(columns.map((c) => c.name))),
    });
  } catch (e) {
    if (e instanceof GenError && e.code !== 'INVALID_MODEL')
      throw new EngineError(
        'BAD_RECIPE',
        e.message.slice(0, 500),
        e.where ? { step: e.where } : null,
      );
    throw e;
  }
  const dax = emitMeasuresDax(plan);
  const tableau = emitCalculatedFields(plan, recipe.steps);

  ctx.progress('kit_export', 2, total);
  const tables = starTables(plan, table, hasRowId);
  const dataFiles: Entry[] = [];
  const tableRows: KitManifest['tables'] = [];
  const rowsByPath: Record<string, number> = {};
  try {
    for (const t of tables) for (const s of t.setup) await db.exec(s);
    for (const t of tables) {
      const { bytes, rows } = await exportCsv(db, t.body, t.columns, ORDER_KEY);
      const kind: KitFileKind =
        t.role === 'flat'
          ? 'clean_csv'
          : t.role === 'fact'
            ? 'fact_csv'
            : t.role === 'dim'
              ? 'dim_csv'
              : 'dim_date_csv';
      dataFiles.push({ path: t.path, kind, bytes, bom: true });
      tableRows.push({ name: t.name, role: t.role, rows, columns: t.columns.length });
      rowsByPath[t.path] = rows;
    }
  } finally {
    for (const t of tables) for (const s of t.teardown) await db.exec(s);
  }

  ctx.progress('kit_kpis', 3, total);
  const kpis = await computeKpis(db, plan, planKpis(plan, dax.measures), table);

  ctx.progress('kit_docs', 4, total);
  const bigNumberColumns = recipe.steps.flatMap((s) =>
    s.op === 'cast' && s.precision !== undefined && s.precision > 15 ? [s.column] : [],
  );
  const textFiles: Entry[] = [
    { path: 'powerbi/recipe.pq', kind: 'power_query', bytes: utf8(pq), bom: false },
    { path: 'powerbi/measures.dax', kind: 'dax', bytes: utf8(dax.text), bom: false },
    {
      path: 'tableau/calculated_fields.md',
      kind: 'tableau_calcs',
      bytes: utf8(tableau.text),
      bom: false,
    },
    {
      path: 'schema/star_schema.md',
      kind: 'star_schema',
      bytes: utf8(renderStarSchemaMd(plan)),
      bom: false,
    },
    {
      path: 'schema/data_dictionary.csv',
      kind: 'data_dictionary',
      bytes: utf8Bom(renderDataDictionary(plan)),
      bom: true,
    },
    {
      path: 'mise.recipe.json',
      kind: 'recipe',
      bytes: utf8(JSON.stringify(recipe, null, 2) + '\n'),
      bom: false,
    },
  ];
  const readme: Entry = {
    path: 'README.txt',
    kind: 'readme',
    bom: false,
    bytes: utf8(
      renderReadme({
        recipeName: recipe.name,
        created,
        plan,
        files: ['README.txt', ...dataFiles.map((f) => f.path), ...textFiles.map((f) => f.path)],
        kpis,
        bigNumberColumns,
        rowsByPath,
      }),
    ),
  };

  ctx.progress('kit_zip', 5, total);
  const entries = [readme, ...dataFiles, ...textFiles];
  const manifest: KitManifest = kitManifestSchema.parse({
    mise_kit: KIT_VERSION,
    name,
    created,
    zip_name: `mise-starter-kit-${name}-${created.slice(0, 10)}.zip`,
    recipe_version: recipe.mise_recipe,
    files: entries.map((e) => ({
      path: e.path,
      kind: e.kind,
      bytes: e.bytes.byteLength,
      encoding: e.bom ? 'utf-8-bom' : 'utf-8',
    })),
    tables: tableRows,
    expected_kpis: kpis.map((k) => ({ id: k.id, label: k.label, value: k.value, sql: k.sql })),
  } satisfies KitManifest);
  const zip = zipKit(entries, created);
  ctx.progress('kit_zip', total, total);
  const buffer =
    zip.byteOffset === 0 && zip.byteLength === zip.buffer.byteLength
      ? zip.buffer
      : zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength);
  return { manifest, zip: buffer };
}
