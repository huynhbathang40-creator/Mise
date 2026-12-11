// A small sales file for the insight tests: 5 months, three regions, one tiny region (under 5 rows), an outlier, an email column.
import { buildDashboardSpec } from '../../../src/charts/autopick.ts';
import type { PickColumn } from '../../../src/charts/autopick.ts';
import type { DashboardSpec } from '../../../src/contracts/dashboard.ts';
import { makeEngine, toBuffer } from '../../helpers/engine.ts';

export function salesCsv(): string {
  const rows: string[] = ['Order Date,Region,Customer Email,Amount'];
  const months = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];
  let n = 0;
  months.forEach((m, mi) => {
    for (let d = 0; d < 6; d++) {
      const day = String(3 + d * 4).padStart(2, '0');
      const region = d < 3 ? 'North' : d < 5 ? 'South' : 'Central';
      n++;
      rows.push(`${m}-${day},${region},person${n}@example.com,${100 + mi * 20 + d * 5}`);
    }
  });
  rows.push('2026-11-29,Rare_Region_Z,solo@example.com,100');
  rows.push('2026-11-30,North,big@example.com,9000'); // outlier
  return rows.join('\n') + '\n';
}

export async function loadSales() {
  const engine = makeEngine();
  const bytes = toBuffer(salesCsv());
  const info = await engine.call('inspectFile', { bytes, file_name: 'sales.csv', kind: 'csv' });
  await engine.call('loadFile', {
    bytes: toBuffer(salesCsv()),
    file_name: 'sales.csv',
    kind: 'csv',
    delimiter: info.delimiter,
    encoding: info.encoding,
    sheet: null,
    header_row: info.header_row,
    sample_rows: null,
  });
  const profile = await engine.call('profile', { step: null });
  const columns: PickColumn[] = profile.columns.map((c) => ({
    name: c.name,
    semantic_type: c.semantic_type,
    distinct_approx: c.distinct_approx,
    count: c.count,
    missing: c.missing,
    mean: c.mean,
    min: c.min,
    max: c.max,
  }));
  const spec: DashboardSpec = buildDashboardSpec(columns);
  return { engine, profile, spec };
}
