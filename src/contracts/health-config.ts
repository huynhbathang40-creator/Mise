// Health Score config contract (ADR 0006, D12, docs/02 "One config file for everything the score depends on").
// Content owner: data-profiling-engineer. Validates `src/engine/config/health-score.json` at load and in tests.
// No other file may hold a scoring constant. Changing any value bumps `version` and updates the goldens.
import { z } from 'zod';

export const HEALTH_CONFIG_VERSION = 1 as const;

export const ISSUE_IDS = [
  'missing_values',
  'duplicate_rows',
  'wrong_or_mixed_types',
  'outliers',
  'inconsistent_categories',
  'structure',
] as const;
export const issueIdSchema = z.enum(ISSUE_IDS);
export type IssueId = z.infer<typeof issueIdSchema>;

export const BAND_IDS = ['ready_to_cook', 'needs_a_little_prep', 'needs_prep'] as const;
export const bandIdSchema = z.enum(BAND_IDS);
export type BandId = z.infer<typeof bandIdSchema>;

const weight = z.number().finite().nonnegative().max(100);
const share = z.number().min(0).max(1);
const uniqueStrings = (max: number) =>
  z.array(z.string().max(max)).refine((a) => new Set(a).size === a.length, 'values must be unique');

export const healthScoreConfigSchema = z
  .object({
    version: z.literal(HEALTH_CONFIG_VERSION),
    importance: z.literal('equal'),
    weights: z
      .object({
        missing_values: weight,
        duplicate_rows: weight,
        wrong_or_mixed_types: weight,
        outliers: weight,
        inconsistent_categories: weight,
        structure: weight,
      })
      .strict(),
    bands: z.array(z.object({ id: bandIdSchema, min: z.number().min(0).max(100) }).strict()).min(1),
    tokens: z.object({ missing: uniqueStrings(64).min(1) }).strict(),
    thresholds: z
      .object({
        types_unparseable_share: share,
        dominant_type_min_share: share,
        outlier_iqr_k: z.number().positive().max(10),
        id_like_tokens: uniqueStrings(32).min(1),
      })
      .strict(),
    rounding: z.object({ score_decimals: z.number().int().min(0).max(3) }).strict(),
  })
  .strict()
  .superRefine((c, ctx) => {
    // Weights sum to exactly 100, so a file with every severity at 1 scores exactly 0 (ADR 0006).
    // Compared on hundredths so 33.33 + ... style values do not fail on floating-point noise.
    const sum = Object.values(c.weights).reduce((a, b) => a + Math.round(b * 100), 0);
    if (sum !== 10000)
      ctx.addIssue({
        code: 'custom',
        path: ['weights'],
        message: `weights must sum to 100 (got ${sum / 100})`,
      });
    const mins = c.bands.map((b) => b.min);
    if (mins.some((m, i) => i > 0 && m >= (mins[i - 1] as number)))
      ctx.addIssue({
        code: 'custom',
        path: ['bands'],
        message: 'bands must be sorted by min, strictly descending',
      });
    if (mins[mins.length - 1] !== 0)
      ctx.addIssue({ code: 'custom', path: ['bands'], message: 'the last band must start at 0' });
    if (new Set(c.bands.map((b) => b.id)).size !== c.bands.length)
      ctx.addIssue({ code: 'custom', path: ['bands'], message: 'duplicate band id' });
  });
export type HealthScoreConfig = z.infer<typeof healthScoreConfigSchema>;
