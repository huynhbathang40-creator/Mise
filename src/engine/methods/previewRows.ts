import type { WorkerParams, WorkerResult } from '../../contracts/worker.ts';
import { q, ROW_ID } from '../../gen/sql/index.ts';
import type { MethodContext } from '../session.ts';
import { dropStepTable, ensureStep, requireLoaded } from '../recipe/tables.ts';

/**
 * At most 200 rows of a step, every cell as text (or null) so DECIMAL and DATE never cross as raw values. The first
 * column is `_mise_row`, the stable row id: the app hides it and uses it to highlight cells that changed between steps.
 */
export async function previewRows(ctx: MethodContext, p: WorkerParams<'previewRows'>): Promise<WorkerResult<'previewRows'>> {
  requireLoaded(ctx);
  const k = p.step ?? ctx.session.current;
  const wasThere = Boolean(ctx.session.steps[k]?.table);
  const meta = await ensureStep(ctx, k);
  try {
    const table = meta.table as string;
    // The row id is aliased so ORDER BY sorts the real BIGINT column, not its text.
    const list = [`${ROW_ID}::VARCHAR AS __row`, ...meta.columns.map((c, i) => `${q(c.name)}::VARCHAR AS c${i}`)];
    const rows = await ctx.db.query(
      `SELECT ${list.join(', ')} FROM ${table} ORDER BY ${ROW_ID} LIMIT ${p.limit} OFFSET ${p.offset}`,
    );
    const names = ['__row', ...meta.columns.map((_, i) => `c${i}`)];
    return {
      columns: [{ name: ROW_ID, type: 'BIGINT' }, ...meta.columns.map((c) => ({ name: c.name, type: c.type.slice(0, 64) }))],
      rows: rows.map((r) => names.map((n) => (r[n] === undefined ? null : (r[n] as string | null)))),
      total_rows: meta.rows,
    };
  } finally {
    if (!wasThere && k !== ctx.session.current) await dropStepTable(ctx, k);
  }
}
