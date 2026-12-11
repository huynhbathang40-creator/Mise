// Shared test inputs for the kit emitters: the cleaned interview 02 sales table (docs/04 §5.3) as the engine
// measures it, and a variant with awkward names.
import type { KitColumnInput, PlanInput } from '../../../src/gen/kit/plan.ts';

const col = (
  name: string,
  engineType: string,
  semantic: KitColumnInput['semantic'],
  distinct: number,
  nulls = 0,
  example: string | null = null,
): KitColumnInput => ({ name, engineType, semantic, rows: 14, nulls, distinct, example });

export const salesColumns: KitColumnInput[] = [
  col('Order ID', 'BIGINT', 'id', 14, 0, '1001'),
  col('Order Date', 'DATE', 'date', 14, 0, '2026-11-01'),
  col('Customer', 'VARCHAR', 'category', 5, 1, 'Lan'),
  col('Region', 'VARCHAR', 'category', 2, 0, 'NORTH'),
  col('Product', 'VARCHAR', 'category', 3, 0, 'Coffee'),
  col('Quantity', 'BIGINT', 'measure', 5, 0, '2'),
  col('Amount', 'DECIMAL(6,2)', 'measure', 10, 2, '25.50'),
  col('is_outlier_Amount', 'BOOLEAN', 'boolean', 2, 2, 'false'),
];

export const salesPlanInput: PlanInput = {
  kitName: 'sales_messy',
  columns: salesColumns,
  dependents: [
    { column: 'Customer', dependents: [] },
    { column: 'Product', dependents: [] },
    { column: 'Region', dependents: [] },
  ],
  primaryDate: 'Order Date',
  dateRange: { min: '2026-11-01', max: '2026-11-15' },
  preferredMeasures: ['Amount'],
};

/** Vietnamese names with quotes and brackets; Khu vực determines Quốc gia. */
export const awkwardPlanInput: PlanInput = {
  kitName: 'bao-cao',
  columns: [
    {
      name: "Mã đơn's",
      engineType: 'VARCHAR',
      semantic: 'id',
      rows: 10,
      nulls: 1,
      distinct: 9,
      example: '=cmd',
    },
    {
      name: 'Khu vực',
      engineType: 'VARCHAR',
      semantic: 'category',
      rows: 10,
      nulls: 0,
      distinct: 4,
      example: 'Bắc',
    },
    {
      name: 'Quốc gia',
      engineType: 'VARCHAR',
      semantic: 'geo',
      rows: 10,
      nulls: 0,
      distinct: 2,
      example: 'VN',
    },
    {
      name: 'Doanh thu [VND]',
      engineType: 'DOUBLE',
      semantic: 'measure',
      rows: 10,
      nulls: 0,
      distinct: 10,
      example: '1.5',
    },
    {
      name: 'Total Doanh thu (VND)',
      engineType: 'VARCHAR',
      semantic: 'high_card_text',
      rows: 10,
      nulls: 0,
      distinct: 10,
      example: 'x, "y"',
    },
    {
      name: 'Date',
      engineType: 'VARCHAR',
      semantic: 'category',
      rows: 10,
      nulls: 0,
      distinct: 3,
      example: 'a',
    },
  ],
  dependents: [
    { column: 'Khu vực', dependents: ['Quốc gia'] },
    { column: 'Date', dependents: [] },
    { column: 'Quốc gia', dependents: [] },
  ],
  primaryDate: null,
  dateRange: null,
};
