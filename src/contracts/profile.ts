// Profile contract (ADR 0002 `profile`, ADR 0006 breakdown, docs/02 "Profiling", "Ambiguous dates", "Numbers";
// docs/03 "Column typing"). Content owner: data-profiling-engineer. Changes need an architect review.
// A Profile crosses from the worker to the main thread and is stored with results. It may hold `example_values`
// (the user's own values, for the issue cards); it never leaves the device and has no path into `InsightPayload`.
import { z } from 'zod';
import { bandIdSchema, issueIdSchema } from './health-config.ts';

export const PROFILE_VERSION = 1 as const;

/** docs/03 "Column typing". Kept equal to `INSIGHT_SEMANTIC_TYPES` in insight.ts (a unit test checks it). */
export const SEMANTIC_TYPES = [
  'date',
  'measure',
  'year',
  'id',
  'category',
  'high_card_text',
  'boolean',
  'geo',
] as const;
export const semanticTypeSchema = z.enum(SEMANTIC_TYPES);
export type SemanticType = z.infer<typeof semanticTypeSchema>;

const count = z.number().int().nonnegative();
const num = z.number().finite().nullable();

/** docs/02 `date_order` check: counts only. */
export const dateOrderCheckSchema = z
  .object({
    verdict: z.enum([
      'none',
      'conflict',
      'day_first_evidence',
      'month_first_evidence',
      'ambiguous',
      'indifferent',
    ]),
    n_numeric_dates: count,
    day_first_proof: count,
    month_first_proof: count,
    ambiguous: count,
    same_either_way: count,
    impossible: count,
  })
  .strict();
export type DateOrderCheck = z.infer<typeof dateOrderCheckSchema>;

/** docs/02 `number_format` check. `label` is set for `none_needed`, `evidence` and `equal`. */
export const numberFormatCheckSchema = z
  .object({
    verdict: z.enum(['none_needed', 'evidence', 'equal', 'ambiguous', 'unparseable']),
    label: z.enum(['none', 'en', 'eu', 'space', 'apostrophe']).nullable(),
    /** For `ambiguous`: the compatible labels the user chooses from. */
    candidates: z.array(z.enum(['en', 'eu', 'space', 'apostrophe'])).max(4),
  })
  .strict();
export type NumberFormatCheck = z.infer<typeof numberFormatCheckSchema>;

/**
 * What Auto-Clean needs and the issue cards show, measured by the engine (added in Phase B wave 1; the content owner
 * proposes it, architect review pending). Optional so older stored profiles still parse. Local only: never in an
 * `InsightPayload`.
 */
export const columnHintsSchema = z
  .object({
    /** Cells with leading or trailing white space (the `mise_trim` set). */
    padded: count,
    /** Cells that are present but are a missing token (`N/A`, `-`...): the `nullify_tokens` candidates. */
    pseudo_null: count,
    /** Text values that differ only by case (after trim). */
    case_variants: z.boolean(),
    /** strptime patterns that parse at least one value, in a fixed order. Both day/month orders appear when both parse. */
    date_formats: z.array(z.string().max(32)).max(16),
    /** Numeric columns whose every non-missing value fits the format: whole numbers and the measured DECIMAL size. */
    numeric: z
      .object({
        whole: z.boolean(),
        precision: z.number().int().min(1).max(38),
        scale: z.number().int().min(0).max(38),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type ColumnHints = z.infer<typeof columnHintsSchema>;

export const columnProfileSchema = z
  .object({
    index: count,
    name: z.string().max(256),
    /** DuckDB type of the loaded column, for display only (recipes use logical types). */
    engine_type: z.string().max(64),
    dominant_type: z.enum(['number', 'date', 'text', 'boolean']),
    semantic_type: semanticTypeSchema,
    id_like: z.boolean(),
    count,
    missing: count,
    distinct_approx: count,
    /** Rendered as text by SQL (`::VARCHAR`) so DECIMAL and DATE never cross as raw Arrow values. */
    min: z.string().nullable(),
    max: z.string().nullable(),
    mean: num,
    std: num,
    q25: num,
    q50: num,
    q75: num,
    date_order: dateOrderCheckSchema.nullable(),
    number_format: numberFormatCheckSchema.nullable(),
    hints: columnHintsSchema.optional(),
  })
  .strict();
export type ColumnProfile = z.infer<typeof columnProfileSchema>;

/** One line of the Health Score breakdown (ADR 0006). Learn mode explains the score from this, never recomputes it. */
export const scoredIssueSchema = z
  .object({
    id: issueIdSchema,
    affected: count,
    denominator: count,
    severity: z.number().min(0).max(1),
    weight: z.number().nonnegative(),
    importance: z.literal(1),
    penalty: z.number().nonnegative(),
    /** Name of the query kept for "Show your work". */
    sql: z.string().max(64),
  })
  .strict();

export const healthScoreSchema = z
  .object({
    config_version: z.number().int().positive(),
    rows: count,
    columns: count,
    issues: z.array(scoredIssueSchema).length(6),
    penalty_total: z.number().nonnegative(),
    /** Rounded once, half-up, to `rounding.score_decimals`. */
    score: z.number().min(0).max(100),
    band: bandIdSchema,
    /** True while a date order or number format is still unconfirmed (docs/02). */
    provisional: z.boolean(),
  })
  .strict();
export type HealthScore = z.infer<typeof healthScoreSchema>;

/** An issue card (docs/02 "Output"). Texts are templates looked up by `id` in src/locales, not stored here. */
export const issueSchema = z
  .object({
    id: issueIdSchema,
    column: z.string().max(256).nullable(),
    affected_count: count,
    /** At most 3 of the user's own values, shown locally only. */
    example_values: z.array(z.string().max(256)).max(3),
    sql: z.string(),
    fix_step: z.string().max(32).nullable(),
  })
  .strict();
export type Issue = z.infer<typeof issueSchema>;

export const profileSchema = z
  .object({
    mise_profile: z.literal(PROFILE_VERSION),
    /** Step the profile describes: 0 = the loaded file. */
    step: count,
    rows: count,
    columns: z.array(columnProfileSchema),
    issues: z.array(issueSchema),
    health: healthScoreSchema,
    /** Columns whose day/month order must be answered before Auto-Clean (D13: `ambiguous` or `conflict`). */
    ambiguous_date_columns: z.array(z.string().max(256)),
    /** Columns whose number format is `ambiguous` (owner question in ADR 0007; same confirm screen if adopted). */
    ambiguous_number_columns: z.array(z.string().max(256)),
  })
  .strict();
export type Profile = z.infer<typeof profileSchema>;
