// Cleaning Recipe contract, `mise_recipe: 1` (ADR 0007, docs/02 "Cleaning Recipe", "Ambiguous dates", "Numbers", "Trim").
// Content owner: data-profiling-engineer. Changes need an architect review (build contract §1.4).
// A recipe is data, not code. It is a trust boundary (imported `.mise.json` files), so every object is strict:
// unknown fields and unknown ops are rejected. Emitters read only the step and TRIM_CHARS, never the file,
// the device locale or a global setting.
import { z } from 'zod';
import { dashboardSpecSchema } from './dashboard.ts';

export const RECIPE_VERSION = 1 as const;

/**
 * The trim set of `mise_recipe: 1`: the 25 Unicode `White_Space` code points (docs/02 "Trim").
 * Not U+200B and not U+FEFF. Changing this list changes what old recipes do: it needs a new
 * `mise_recipe` version and a migration (ADR 0007).
 */
export const TRIM_CHARS: readonly string[] = Object.freeze(
  [
    0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0x85, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004,
    0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000,
  ].map((cp) => String.fromCodePoint(cp)),
);

// ---------------------------------------------------------------------------------------------------------
// Building blocks

// eslint-disable-next-line no-control-regex -- rejecting control characters is the point
const CONTROL = /[\u0000-\u0008\u000e-\u001f\u007f]/;
/** A column name as it appears in the file (after header promotion). */
export const columnNameSchema = z
  .string()
  .min(1)
  .max(256)
  .refine((s) => !CONTROL.test(s), 'column name contains a control character');

const columnListSchema = z.array(columnNameSchema).min(1).max(1000);
const stepIdSchema = z.string().regex(/^s[0-9]{1,4}$/, 'step id must look like "s1"');

/** Logical types only, never engine types (ADR 0007). */
export const LOGICAL_TYPES = ['integer', 'decimal', 'date', 'text', 'boolean'] as const;
export const logicalTypeSchema = z.enum(LOGICAL_TYPES);
export type LogicalType = z.infer<typeof logicalTypeSchema>;

// ---------------------------------------------------------------------------------------------------------
// parse_date (D13, ADR 0007)

/** Only `%d %m %Y %b %B`, literal characters and the space; must contain `%Y`. */
// eslint-disable-next-line no-control-regex -- rejecting control characters is the point
const DATE_FORMAT = /^(?:%[dmYbB]|[^%\u0000-\u001f\u007f])+$/;
export const dateFormatSchema = z
  .string()
  .min(2)
  .max(32)
  .regex(DATE_FORMAT, 'date format may use only %d %m %Y %b %B, literal characters and spaces')
  .refine((f) => f.includes('%Y'), 'date format must contain %Y (4-digit year)');

/**
 * Order of day and month in a numeric day/month format (`%d/%m/%Y`, `%m-%d-%Y`), or null when the format is not
 * one: month names (`%b %d %Y`) and year-first formats (`%Y-%m-%d`) are never ambiguous (docs/02 "Detection").
 */
export function numericDayMonthOrder(format: string): 'dmy' | 'mdy' | null {
  const d = format.indexOf('%d');
  const m = format.indexOf('%m');
  const y = format.indexOf('%Y');
  if (d < 0 || m < 0 || (y >= 0 && y < d && y < m)) return null;
  return d < m ? 'dmy' : 'mdy';
}

export const dayMonthOrderSchema = z
  .object({
    value: z.enum(['dmy', 'mdy', 'none']),
    source: z.enum(['user', 'evidence', 'none_needed']),
    /** Counts only, never values. */
    evidence: z
      .object({
        day_first: z.number().int().nonnegative(),
        month_first: z.number().int().nonnegative(),
        ambiguous: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict()
  .superRefine((o, ctx) => {
    if ((o.value === 'none') !== (o.source === 'none_needed'))
      ctx.addIssue({
        code: 'custom',
        message: 'day_month_order: value "none" goes with source "none_needed" and only with it',
      });
  });
export type DayMonthOrder = z.infer<typeof dayMonthOrderSchema>;

const parseDateStep = z
  .object({
    id: stepIdSchema,
    op: z.literal('parse_date'),
    column: columnNameSchema,
    formats: z.array(dateFormatSchema).min(1).max(12),
    day_month_order: dayMonthOrderSchema,
  })
  .strict()
  .superRefine((s, ctx) => {
    if (new Set(s.formats).size !== s.formats.length)
      ctx.addIssue({ code: 'custom', path: ['formats'], message: 'duplicate date format' });
    const orders = s.formats
      .map(numericDayMonthOrder)
      .filter((o): o is 'dmy' | 'mdy' => o !== null);
    if (orders.includes('dmy') && orders.includes('mdy'))
      ctx.addIssue({
        code: 'custom',
        path: ['formats'],
        message:
          'formats hold both a day-first and a month-first pattern: that is a silent guess (D13)',
      });
    const v = s.day_month_order.value;
    if (orders.length > 0 && v === 'none')
      ctx.addIssue({
        code: 'custom',
        path: ['day_month_order', 'value'],
        message: 'a numeric day/month format needs day_month_order "dmy" or "mdy"',
      });
    if (orders.some((o) => v !== 'none' && o !== v))
      ctx.addIssue({
        code: 'custom',
        path: ['day_month_order', 'value'],
        message: `day_month_order "${v}" disagrees with the formats`,
      });
  });

// ---------------------------------------------------------------------------------------------------------
// cast (D14 a and b, ADR 0007)

/** The only number-format values the emitters read. Each label fixes its decimal and group characters. */
export const NUMBER_FORMATS = {
  none: { decimal: '.', group: null },
  en: { decimal: '.', group: ',' },
  eu: { decimal: ',', group: '.' },
  space: { decimal: ',', group: 'space' },
  apostrophe: { decimal: '.', group: 'apostrophe' },
} as const;

export const numberFormatSchema = z
  .object({
    label: z.enum(['none', 'en', 'eu', 'space', 'apostrophe']),
    decimal: z.enum(['.', ',']),
    group: z.enum([',', '.', 'space', 'apostrophe']).nullable(),
    source: z.enum(['evidence', 'user', 'none_needed']),
  })
  .strict()
  .superRefine((f, ctx) => {
    const want = NUMBER_FORMATS[f.label];
    if (f.decimal !== want.decimal || f.group !== want.group)
      ctx.addIssue({
        code: 'custom',
        message: `number_format "${f.label}" must have decimal "${want.decimal}" and group ${JSON.stringify(want.group)}`,
      });
    if ((f.label === 'none') !== (f.source === 'none_needed'))
      ctx.addIssue({
        code: 'custom',
        path: ['source'],
        message: 'number_format label "none" goes with source "none_needed" and only with it',
      });
  });
export type NumberFormat = z.infer<typeof numberFormatSchema>;

const castStep = z
  .object({
    id: stepIdSchema,
    op: z.literal('cast'),
    column: columnNameSchema,
    to: logicalTypeSchema,
    /** Measured, re-measured on every run and only ever widened (decimal only). */
    precision: z.number().int().min(1).max(38).optional(),
    scale: z.number().int().min(0).max(38).optional(),
    number_format: numberFormatSchema.optional(),
  })
  .strict()
  .superRefine((s, ctx) => {
    const numeric = s.to === 'integer' || s.to === 'decimal';
    if (numeric && !s.number_format)
      ctx.addIssue({
        code: 'custom',
        path: ['number_format'],
        message: `cast to ${s.to} needs number_format`,
      });
    if (!numeric && s.number_format)
      ctx.addIssue({
        code: 'custom',
        path: ['number_format'],
        message: `cast to ${s.to} takes no number_format`,
      });
    if (s.to === 'decimal') {
      if (s.precision === undefined || s.scale === undefined)
        ctx.addIssue({
          code: 'custom',
          path: ['precision'],
          message: 'cast to decimal needs precision and scale',
        });
      else if (s.scale > s.precision)
        ctx.addIssue({
          code: 'custom',
          path: ['scale'],
          message: 'scale must not exceed precision',
        });
    } else if (s.precision !== undefined || s.scale !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['precision'],
        message: 'precision and scale belong to cast to decimal only',
      });
    }
  });

// ---------------------------------------------------------------------------------------------------------
// The other ops (docs/02 "Auto-Clean" and the M mapping table)

const trimStep = z
  .object({ id: stepIdSchema, op: z.literal('trim'), columns: columnListSchema })
  .strict();

const nullifyTokensStep = z
  .object({
    id: stepIdSchema,
    op: z.literal('nullify_tokens'),
    /** `["*"]` means every column. */
    columns: z.union([z.tuple([z.literal('*')]), columnListSchema]),
    /** The list actually used, stored so replay does not change when the config changes (ADR 0006). */
    tokens: z.array(z.string().max(64)).min(1).max(64),
  })
  .strict()
  .refine((s) => new Set(s.tokens).size === s.tokens.length, {
    path: ['tokens'],
    message: 'duplicate token',
  });

const dedupeStep = z
  .object({
    id: stepIdSchema,
    op: z.literal('dedupe'),
    /** null = all data columns; otherwise the key columns. The first row in file order is kept. */
    columns: columnListSchema.nullable(),
  })
  .strict();

const standardizeCaseStep = z
  .object({
    id: stepIdSchema,
    op: z.literal('standardize_case'),
    columns: columnListSchema,
    case: z.literal('upper'),
  })
  .strict();

const fillStep = z
  .object({
    id: stepIdSchema,
    op: z.literal('fill'),
    column: columnNameSchema,
    method: z.enum(['median', 'value', 'down']),
    /** Only for method "value". */
    value: z.union([z.string().max(256), z.number().finite()]).optional(),
  })
  .strict()
  .superRefine((s, ctx) => {
    if ((s.method === 'value') !== (s.value !== undefined))
      ctx.addIssue({
        code: 'custom',
        path: ['value'],
        message: 'fill: "value" is required for method "value" and only for it',
      });
  });

const removeNullRowsStep = z
  .object({ id: stepIdSchema, op: z.literal('remove_null_rows'), columns: columnListSchema })
  .strict();

const iqrFields = {
  column: columnNameSchema,
  method: z.literal('iqr'),
  k: z.number().positive().max(10),
  /** true: fences are recomputed per file. false only when the user pinned the fences. */
  recompute: z.boolean(),
  pinned: z.object({ lo: z.number().finite(), hi: z.number().finite() }).strict().optional(),
};
const pinnedRule = (
  s: { recompute: boolean; pinned?: { lo: number; hi: number } | undefined },
  ctx: z.RefinementCtx,
) => {
  if (s.recompute === (s.pinned !== undefined))
    ctx.addIssue({
      code: 'custom',
      path: ['pinned'],
      message: 'pinned fences go with recompute: false, and only with it',
    });
  if (s.pinned && s.pinned.lo > s.pinned.hi)
    ctx.addIssue({
      code: 'custom',
      path: ['pinned'],
      message: 'pinned.lo must not exceed pinned.hi',
    });
};
const flagOutliersStep = z
  .object({ id: stepIdSchema, op: z.literal('flag_outliers'), ...iqrFields })
  .strict()
  .superRefine(pinnedRule);
const capOutliersStep = z
  .object({ id: stepIdSchema, op: z.literal('cap_outliers'), ...iqrFields })
  .strict()
  .superRefine(pinnedRule);

const renameStep = z
  .object({
    id: stepIdSchema,
    op: z.literal('rename'),
    renames: z
      .array(z.object({ from: columnNameSchema, to: columnNameSchema }).strict())
      .min(1)
      .max(1000),
  })
  .strict()
  .refine((s) => new Set(s.renames.map((r) => r.to)).size === s.renames.length, {
    path: ['renames'],
    message: 'two columns renamed to the same name',
  });

const removeColumnsStep = z
  .object({ id: stepIdSchema, op: z.literal('remove_columns'), columns: columnListSchema })
  .strict();

export const RECIPE_OPS = [
  'trim',
  'nullify_tokens',
  'parse_date',
  'cast',
  'dedupe',
  'standardize_case',
  'fill',
  'remove_null_rows',
  'flag_outliers',
  'cap_outliers',
  'rename',
  'remove_columns',
] as const;
export type RecipeOp = (typeof RECIPE_OPS)[number];

export const recipeStepSchema = z.discriminatedUnion(
  'op',
  [
    trimStep,
    nullifyTokensStep,
    parseDateStep,
    castStep,
    dedupeStep,
    standardizeCaseStep,
    fillStep,
    removeNullRowsStep,
    flagOutliersStep,
    capOutliersStep,
    renameStep,
    removeColumnsStep,
  ],
  {
    error: (iss) => {
      const op = (iss.input as { op?: unknown } | undefined)?.op;
      return iss.code === 'invalid_union'
        ? `Unknown recipe op ${JSON.stringify(op)}. Known ops: ${RECIPE_OPS.join(', ')}.`
        : undefined;
    },
  },
);
export type RecipeStep = z.infer<typeof recipeStepSchema>;
export type RecipeStepOf<O extends RecipeOp> = Extract<RecipeStep, { op: O }>;

// ---------------------------------------------------------------------------------------------------------
// Source and the whole recipe

export const expectedColumnSchema = z
  .object({
    name: columnNameSchema,
    type: logicalTypeSchema,
    /** The user chose to keep a date-like column as text (ADR 0007 change one): replay never asks again. */
    keep_as_text: z.literal(true).optional(),
  })
  .strict()
  .refine((c) => !c.keep_as_text || c.type === 'text', {
    message: 'keep_as_text needs type "text"',
  });

export const recipeSourceSchema = z
  .object({
    kind: z.enum(['csv', 'xlsx']),
    /** CSV only; null for xlsx. */
    delimiter: z.string().min(1).max(4).nullable(),
    encoding: z.string().min(1).max(32),
    header_row: z.number().int().min(1).max(1000),
    /** XLSX only; null for csv. */
    sheet: z.string().min(1).max(255).nullable(),
    expected_columns: z.array(expectedColumnSchema).min(1).max(1000),
    /** Rename mapping chosen at the schema check on replay (docs/02 replay rule 1). */
    column_map: z
      .array(z.object({ expected: columnNameSchema, actual: columnNameSchema }).strict())
      .max(1000)
      .optional(),
  })
  .strict()
  .superRefine((s, ctx) => {
    if (s.kind === 'csv' && (s.delimiter === null || s.sheet !== null))
      ctx.addIssue({ code: 'custom', message: 'a csv source has a delimiter and no sheet' });
    if (s.kind === 'xlsx' && (s.sheet === null || s.delimiter !== null))
      ctx.addIssue({ code: 'custom', message: 'an xlsx source has a sheet and no delimiter' });
    const names = s.expected_columns.map((c) => c.name);
    if (new Set(names).size !== names.length)
      ctx.addIssue({
        code: 'custom',
        path: ['expected_columns'],
        message: 'duplicate expected column',
      });
  });

export const recipeSchema = z
  .object({
    mise_recipe: z.literal(RECIPE_VERSION),
    name: z.string().min(1).max(120),
    created: z.iso.datetime({ offset: true }),
    source: recipeSourceSchema,
    steps: z.array(recipeStepSchema).max(200),
    dashboard: dashboardSpecSchema.optional(),
  })
  .strict()
  .superRefine((r, ctx) => {
    const ids = r.steps.map((s) => s.id);
    if (new Set(ids).size !== ids.length)
      ctx.addIssue({ code: 'custom', path: ['steps'], message: 'duplicate step id' });
    const keptAsText = new Set(
      r.source.expected_columns.filter((c) => c.keep_as_text).map((c) => c.name),
    );
    r.steps.forEach((s, i) => {
      if (s.op === 'parse_date' && keptAsText.has(s.column))
        ctx.addIssue({
          code: 'custom',
          path: ['steps', i],
          message: `"${s.column}" is kept as text, so it gets no parse_date step (ADR 0007)`,
        });
    });
  });
export type Recipe = z.infer<typeof recipeSchema>;

/** Validate an imported `.mise.json` text. Never throws; the error message is safe to show. */
export function parseRecipeJson(
  text: string,
): { ok: true; recipe: Recipe } | { ok: false; message: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, message: 'This file is not valid JSON.' };
  }
  const v = (raw as { mise_recipe?: unknown } | null)?.mise_recipe;
  if (v !== RECIPE_VERSION)
    return {
      ok: false,
      message: `Unsupported recipe version ${JSON.stringify(v)}; this app reads mise_recipe ${RECIPE_VERSION}.`,
    };
  const r = recipeSchema.safeParse(raw);
  if (r.success) return { ok: true, recipe: r.data };
  const first = r.error.issues[0];
  return {
    ok: false,
    message: `${first?.path.join('.') || 'recipe'}: ${first?.message ?? 'invalid recipe'}`,
  };
}
