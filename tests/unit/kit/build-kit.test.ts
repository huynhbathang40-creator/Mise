// buildKit end to end on the real DuckDB-WASM engine (tests/helpers/node-db.ts): the cleaned interview 02 table
// (docs/04 §5.3: 14 rows, Total Amount 10,281.75, 2 outliers) becomes a zip whose files and expected KPI values are
// checked here and pinned as goldens in tests/golden/kit/sales_messy/.
import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DashboardSpec } from '../../../src/contracts/dashboard.ts';
import { kitManifestSchema } from '../../../src/contracts/kit.ts';
import type { Profile } from '../../../src/contracts/profile.ts';
import { recipeSchema } from '../../../src/contracts/recipe.ts';
import type { EngineDb } from '../../../src/engine/duckdb.ts';
import { buildKit } from '../../../src/engine/methods/buildKit.ts';
import { exportCsv } from '../../../src/engine/kit/csv.ts';
import { newSession, type MethodContext } from '../../../src/engine/session.ts';
import { openNodeDb } from '../../helpers/node-db.ts';

const golden = (name: string) =>
  new URL(`../../golden/kit/sales_messy/${name}`, import.meta.url).pathname;
const recipe = recipeSchema.parse(
  JSON.parse(
    readFileSync(new URL('../../golden/parity/sales_messy/recipe.json', import.meta.url), 'utf8'),
  ),
);

const ROWS = `
(1, 1001, '2026-11-01', 'Lan', 'NORTH', 'Coffee', 2, 25.50, false),
(2, 1002, '2026-11-05', 'Minh', 'NORTH', 'Tea', 1, 12.00, false),
(3, 1003, '2026-11-03', 'An', 'SOUTH', 'Coffee', 3, NULL, NULL),
(4, 1004, '2026-11-04', 'Binh', 'SOUTH', 'Tea', 2, 24.00, false),
(5, 1005, '2026-11-05', 'Hoa', 'NORTH', 'Cake', 1, NULL, NULL),
(6, 1006, '2026-11-06', 'Lan', 'NORTH', 'Coffee', 2, 25.50, false),
(7, 1007, '2026-11-07', 'Minh', 'SOUTH', 'Tea', 4, 48.00, true),
(8, 1008, '2026-11-08', 'An', 'NORTH', 'Cake', 2, 30.00, false),
(9, 1009, '2026-11-09', 'Binh', 'SOUTH', 'Coffee', 1, 12.75, false),
(10, 1010, '2026-11-10', 'Hoa', 'NORTH', 'Tea', 3, 36.00, false),
(11, 1011, '2026-11-11', 'Lan', 'SOUTH', 'Cake', 2, 30.00, false),
(12, 1012, '2026-11-12', 'Minh', 'NORTH', 'Coffee', 5, 9999.00, true),
(15, 1013, '2026-11-14', NULL, 'SOUTH', 'Tea', 2, 24.00, false),
(16, 1014, '2026-11-15', 'Hoa', 'NORTH', 'Cake', 1, 15.00, false)`;

const semantic: Record<string, Profile['columns'][number]['semantic_type']> = {
  'Order ID': 'id',
  'Order Date': 'date',
  Customer: 'category',
  Region: 'category',
  Product: 'category',
  Quantity: 'measure',
  Amount: 'measure',
};
// Only the fields buildKit reads; the full profile is the profiling engine's golden, not this test's.
const profile = {
  columns: Object.entries(semantic).map(([name, semantic_type]) => ({ name, semantic_type })),
} as unknown as Profile;

const spec: DashboardSpec = {
  mise_dashboard: 1,
  kpis: [{ id: 'total', measure: { agg: 'sum', column: 'Amount' } }],
  panels: [
    {
      id: 'trend',
      kind: 'trend',
      chart: 'line',
      date: 'Order Date',
      grain: 'day',
      measure: { agg: 'sum', column: 'Amount' },
    },
  ],
  filters: { date: 'Order Date', categories: ['Region'] },
};

let db: EngineDb;
let ctx: MethodContext;
let files: Record<string, string>;
let result: Awaited<ReturnType<typeof buildKit>>;
const stages: string[] = [];

beforeAll(async () => {
  db = await openNodeDb();
  await db.exec(
    `CREATE TABLE step_9 AS SELECT _mise_row::BIGINT AS _mise_row, "Order ID"::BIGINT AS "Order ID", "Order Date"::DATE AS "Order Date",
       "Customer", "Region", "Product", "Quantity"::BIGINT AS "Quantity", "Amount"::DECIMAL(6,2) AS "Amount",
       "is_outlier_Amount"::BOOLEAN AS "is_outlier_Amount"
     FROM (VALUES ${ROWS}) t(_mise_row, "Order ID", "Order Date", "Customer", "Region", "Product", "Quantity", "Amount", "is_outlier_Amount")`,
  );
  const session = newSession();
  session.steps = Array.from({ length: 10 }, (_, i) => ({
    table: i === 9 ? 'step_9' : null,
    columns: [],
    rows: 14,
  }));
  session.current = 9;
  session.profiles.set(9, profile);
  ctx = {
    db,
    session,
    config: {} as MethodContext['config'],
    device: 'desktop' as MethodContext['device'],
    progress: (stage) => stages.push(stage),
  };
  result = await buildKit(ctx, {
    recipe,
    spec,
    name: 'sales_messy',
    created: '2026-12-11T09:00:00Z',
  });
  const unzipped = unzipSync(new Uint8Array(result.zip));
  files = Object.fromEntries(
    Object.entries(unzipped).map(([p, b]) => [
      p,
      new TextDecoder('utf-8', { ignoreBOM: true }).decode(b),
    ]),
  );
});
afterAll(async () => db.close());

describe('buildKit on the cleaned sales table', () => {
  it('returns a valid v1 manifest whose files match the zip', () => {
    const m = kitManifestSchema.parse(result.manifest);
    expect(m.zip_name).toBe('mise-starter-kit-sales_messy-2026-12-11.zip');
    expect(m.files.map((f) => f.path).sort()).toEqual(Object.keys(files).sort());
    expect(m.files.map((f) => f.path)).toEqual([
      'README.txt',
      'data/clean_sales_messy.csv',
      'data/fact_sales_messy.csv',
      'data/dim_customer.csv',
      'data/dim_region.csv',
      'data/dim_product.csv',
      'data/dim_date.csv',
      'powerbi/recipe.pq',
      'powerbi/measures.dax',
      'tableau/calculated_fields.md',
      'schema/star_schema.md',
      'schema/data_dictionary.csv',
      'mise.recipe.json',
    ]);
    expect(m.tables).toEqual([
      { name: 'clean_sales_messy', role: 'flat', rows: 14, columns: 8 },
      { name: 'fact_sales_messy', role: 'fact', rows: 14, columns: 8 },
      { name: 'dim_customer', role: 'dim', rows: 6, columns: 2 },
      { name: 'dim_region', role: 'dim', rows: 2, columns: 2 },
      { name: 'dim_product', role: 'dim', rows: 3, columns: 2 },
      { name: 'dim_date', role: 'date', rows: 365, columns: 9 },
    ]);
    expect(stages).toContain('kit_zip');
  });

  it('expected KPI values come from DuckDB (docs/04 §5.3: 14 rows, 10,281.75)', () => {
    expect(result.manifest.expected_kpis.map((k) => [k.id, k.label, k.value])).toEqual([
      ['rows', 'Rows', '14'],
      ['total_1', 'Total Amount', '10,281.75'],
      ['total_2', 'Total Quantity', '31'],
      ['share_1', 'Total Amount % of Customer (Customer = Minh)', '97.8%'],
      ['distinct_1', 'Distinct Order ID', '14'],
    ]);
    // Cross-check the share by hand: Minh = 12 + 48 + 9999.
    expect(((12 + 48 + 9999) / 10281.75) * 100).toBeCloseTo(97.83, 2);
  });

  it('data CSVs are UTF-8 with BOM, file order kept, NULL empty', () => {
    const clean = files['data/clean_sales_messy.csv'] as string;
    expect(
      clean.startsWith(
        '\uFEFFOrder ID,Order Date,Customer,Region,Product,Quantity,Amount,is_outlier_Amount\r\n',
      ),
    ).toBe(true);
    expect(clean).toContain('1003,2026-11-03,An,SOUTH,Coffee,3,,\r\n');
    expect(clean).toContain('1013,2026-11-14,,SOUTH,Tea,2,24.00,false\r\n');
    const fact = files['data/fact_sales_messy.csv'] as string;
    expect(fact.split('\r\n')[0]).toBe(
      '\uFEFFOrder ID,Order Date,Customer Key,Region Key,Product Key,Quantity,Amount,is_outlier_Amount',
    );
    // NULL customer gets its own key (last), so no fact row is lost.
    expect(files['data/dim_customer.csv']).toBe(
      '\uFEFFCustomer Key,Customer\r\n1,An\r\n2,Binh\r\n3,Hoa\r\n4,Lan\r\n5,Minh\r\n6,\r\n',
    );
    expect(fact).toContain('1013,2026-11-14,6,');
    const date = (files['data/dim_date.csv'] as string).split('\r\n');
    expect(date[1]).toBe('2026-01-01,2026,1,1,January,Tháng 1,1,1,false');
    expect(date[3]).toBe('2026-01-03,2026,1,1,January,Tháng 1,1,3,true');
    expect(date[365]).toMatch(/^2026-12-31,2026,4,12,December,Tháng 12,/);
  });

  it('kit goldens', async () => {
    for (const p of [
      'README.txt',
      'powerbi/measures.dax',
      'powerbi/recipe.pq',
      'tableau/calculated_fields.md',
      'schema/star_schema.md',
      'schema/data_dictionary.csv',
      'data/fact_sales_messy.csv',
    ])
      await expect(files[p]).toMatchFileSnapshot(golden(p.replaceAll('/', '__')));
    expect(files['mise.recipe.json']).toBe(JSON.stringify(recipe, null, 2) + '\n');
  });

  it('is deterministic: the same inputs give the same zip bytes', async () => {
    const again = await buildKit(ctx, {
      recipe,
      spec,
      name: 'sales_messy',
      created: '2026-12-11T09:00:00Z',
    });
    expect(new Uint8Array(again.zip)).toEqual(new Uint8Array(result.zip));
    const left = await db.query(
      `SELECT count(*)::INTEGER AS n FROM duckdb_tables() WHERE table_name LIKE 'mise_kit_%'`,
    );
    expect(left[0]?.n).toBe(0);
  });

  it('refuses a recipe op with no M template as BAD_RECIPE', async () => {
    const bad = recipeSchema.parse({
      ...recipe,
      steps: [{ id: 's1', op: 'remove_null_rows', columns: ['Amount'] }],
    });
    await expect(
      buildKit(ctx, { recipe: bad, spec, name: 'sales_messy', created: '2026-12-11T09:00:00Z' }),
    ).rejects.toMatchObject({
      code: 'BAD_RECIPE',
    });
  });
});

describe('CSV export', () => {
  it('quotes delimiters, quotes and empty strings; pages keep order', async () => {
    await db.exec(
      `CREATE TABLE t_csv AS SELECT * FROM (VALUES (1, 'a,b'), (2, 'say "hi"'), (3, ''), (4, NULL), (5, 'line\nbreak')) t(k, "v ""x""")`,
    );
    const { bytes, rows } = await exportCsv(
      db,
      'SELECT "k", "v ""x""", "k" AS "__mise_kit_k" FROM t_csv',
      ['k', 'v "x"'],
      '__mise_kit_k',
    );
    expect(rows).toBe(5);
    expect(new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)).toBe(
      '\uFEFFk,"v ""x"""\r\n1,"a,b"\r\n2,"say ""hi"""\r\n3,""\r\n4,\r\n5,"line\nbreak"\r\n',
    );
  });
});
