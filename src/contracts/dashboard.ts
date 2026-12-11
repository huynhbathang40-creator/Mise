// Dashboard spec contract, `mise_dashboard: 1` (docs/03 "Auto-pick rules"; ADR 0001, ADR 0002 `aggregate`).
// Content owner: dataviz-designer. Changes need an architect review.
// The spec is stored in the recipe (`dashboard` key) and in IndexedDB, so it is strict and versioned.
// Charts receive aggregates only (docs/03); `aggregateResultSchema` caps what crosses from the worker.
import { z } from 'zod';

export const DASHBOARD_VERSION = 1 as const;

// eslint-disable-next-line no-control-regex -- rejecting control characters is the point
const CONTROL = /[\u0000-\u0008\u000e-\u001f\u007f]/;
const column = z
  .string()
  .min(1)
  .max(256)
  .refine((s) => !CONTROL.test(s), 'column name contains a control character');
const panelId = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/);

/**
 * What a category cell in an aggregate row is: a real value, a NULL (`blank`) or the "everything else" row of a top-N
 * panel (`other`). The engine sends the flag beside the row (`kinds`), never as text in the cell, so a real category
 * called "Other" or "(blank)" is an ordinary value. The UI writes the words for blank and other in the reader's language.
 */
export const ROW_KINDS = ['value', 'blank', 'other'] as const;
export const rowKindSchema = z.enum(ROW_KINDS);
export type RowKind = z.infer<typeof rowKindSchema>;

export const GRAINS = ['day', 'week', 'month', 'quarter', 'year'] as const;
export const grainSchema = z.enum(GRAINS);
export type Grain = z.infer<typeof grainSchema>;

export const AGGS = ['sum', 'count', 'avg', 'count_distinct', 'min', 'max'] as const;
export const aggSchema = z.enum(AGGS);

/** A measure: `count` takes `column: null` (COUNT(*)); every other aggregate names a column. */
export const measureSchema = z
  .object({ agg: aggSchema, column: column.nullable() })
  .strict()
  .refine((m) => (m.agg === 'count') === (m.column === null), {
    message: 'count takes column null; other aggregates need a column',
  });
export type Measure = z.infer<typeof measureSchema>;

export const kpiSchema = z.object({ id: panelId, measure: measureSchema }).strict();

const base = { id: panelId, measure: measureSchema };
export const panelSchema = z.discriminatedUnion('kind', [
  z
    .object({
      ...base,
      kind: z.literal('trend'),
      chart: z.enum(['line', 'area']),
      date: column,
      grain: grainSchema,
    })
    .strict(),
  z
    .object({
      ...base,
      kind: z.literal('breakdown'),
      chart: z.enum(['bar', 'donut']),
      category: column,
    })
    .strict(),
  z
    .object({
      ...base,
      kind: z.literal('top_n'),
      chart: z.literal('bar'),
      category: column,
      limit: z.number().int().min(1).max(50),
      other: z.boolean(),
    })
    .strict(),
  z
    .object({
      ...base,
      kind: z.literal('distribution'),
      chart: z.enum(['histogram', 'boxplot']),
      bins: z.number().int().min(2).max(100),
    })
    .strict(),
  z
    .object({
      id: panelId,
      kind: z.literal('relationship'),
      chart: z.literal('scatter'),
      x: column,
      y: column,
      sample: z.number().int().min(1).max(5000),
    })
    .strict(),
  z
    .object({
      ...base,
      kind: z.literal('category_time'),
      chart: z.enum(['multi_line', 'stacked_bar']),
      date: column,
      grain: grainSchema,
      category: column,
    })
    .strict(),
]);
export type Panel = z.infer<typeof panelSchema>;

export const dashboardSpecSchema = z
  .object({
    mise_dashboard: z.literal(DASHBOARD_VERSION),
    kpis: z.array(kpiSchema).max(4),
    panels: z.array(panelSchema).max(12),
    filters: z.object({ date: column.nullable(), categories: z.array(column).max(2) }).strict(),
  })
  .strict()
  .superRefine((d, ctx) => {
    const ids = [...d.kpis.map((k) => k.id), ...d.panels.map((p) => p.id)];
    if (new Set(ids).size !== ids.length)
      ctx.addIssue({ code: 'custom', message: 'duplicate kpi or panel id' });
  });
export type DashboardSpec = z.infer<typeof dashboardSpecSchema>;

// ---------------------------------------------------------------------------------------------------------
// `aggregate` (ADR 0002): a DashboardSpec in, chart-ready aggregates out. Values only reach the screen.

export const filterStateSchema = z
  .object({
    date_from: z.iso.date().nullable(),
    date_to: z.iso.date().nullable(),
    categories: z
      .array(
        z
          .object({
            column,
            /** Real values to keep (IN). */
            values: z.array(z.string().max(512)).max(200),
            /** Also keep the NULL rows (IS NULL). */
            blank: z.boolean().optional(),
            /** Also keep the "Other" rows of a top-N panel: everything NOT IN these values (and NULL unless `blank`). */
            other: z
              .object({ values: z.array(z.string().max(512)).max(200), blank: z.boolean() })
              .strict()
              .nullable()
              .optional(),
          })
          .strict(),
      )
      .max(2),
  })
  .strict();
export type FilterState = z.infer<typeof filterStateSchema>;

const cell = z.union([z.string(), z.number(), z.boolean(), z.null()]);
/** 5,000 is the scatter sample cap (docs/03); every other panel is far below it. */
export const MAX_AGGREGATE_ROWS = 5000;

export const aggregateResultSchema = z
  .object({
    kpis: z.array(
      z
        .object({
          id: panelId,
          value: z.number().nullable(),
          previous: z.number().nullable(),
          sql: z.string(),
        })
        .strict(),
    ),
    panels: z.array(
      z
        .object({
          id: panelId,
          columns: z.array(
            z
              .object({ name: z.string(), type: z.enum(['number', 'text', 'date', 'boolean']) })
              .strict(),
          ),
          rows: z.array(z.array(cell)).max(MAX_AGGREGATE_ROWS),
          /** Parallel to `rows` for panels with a category cell (breakdown, top N, category x time); a blank or other row has a null cell. */
          kinds: z.array(rowKindSchema).max(MAX_AGGREGATE_ROWS).optional(),
          sql: z.string(),
        })
        .strict(),
    ),
  })
  .strict();
export type AggregateResult = z.infer<typeof aggregateResultSchema>;
