// Starter Kit manifest contract (D6, docs/04 §4 "Starter Kit zip layout", ADR 0002 `buildKit`).
// Content owner: bi-expert. Changes need an architect review.
// The kit is built and zipped in the worker and downloaded locally; it never leaves the device by network.
// v1 is copy-paste text files only (D6): no .pbip/.tmdl/.tds paths are accepted.
import { z } from 'zod';

export const KIT_VERSION = 1 as const;

/** A safe name fragment for file names (`clean_<name>.csv`, the zip name). */
export const kitNameSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'kit name: lowercase letters, digits, _ and - only');

/** Every path a v1 kit may contain (docs/04 §4). */
const KIT_PATH =
  /^(README\.txt|mise\.recipe\.json|data\/(clean|fact|dim)_[a-z0-9_-]{1,64}\.csv|data\/dim_date\.csv|powerbi\/recipe\.pq|powerbi\/measures\.dax|tableau\/calculated_fields\.md|schema\/star_schema\.md|schema\/data_dictionary\.csv)$/;

export const KIT_FILE_KINDS = [
  'readme',
  'recipe',
  'clean_csv',
  'fact_csv',
  'dim_csv',
  'dim_date_csv',
  'power_query',
  'dax',
  'tableau_calcs',
  'star_schema',
  'data_dictionary',
] as const;

export const kitFileSchema = z
  .object({
    path: z.string().regex(KIT_PATH, 'path is not part of the v1 kit layout'),
    kind: z.enum(KIT_FILE_KINDS),
    bytes: z.number().int().nonnegative(),
    /** CSVs are UTF-8 with BOM for Excel (docs/04); text files plain UTF-8. */
    encoding: z.enum(['utf-8', 'utf-8-bom']),
  })
  .strict();
export type KitFile = z.infer<typeof kitFileSchema>;

export const kitTableSchema = z
  .object({
    name: z.string().min(1).max(128),
    role: z.enum(['flat', 'fact', 'dim', 'date']),
    rows: z.number().int().nonnegative(),
    columns: z.number().int().nonnegative(),
  })
  .strict();

/** Expected KPI values for the README, computed by DuckDB (numbers come from code) and formatted by code. */
export const expectedKpiSchema = z
  .object({
    id: z.string().min(1).max(32),
    label: z.string().min(1).max(128),
    value: z.string().max(64),
    sql: z.string(),
  })
  .strict();

export const kitManifestSchema = z
  .object({
    mise_kit: z.literal(KIT_VERSION),
    name: kitNameSchema,
    /** Passed in by the caller (src/gen is deterministic; no clock inside). ISO date-time. */
    created: z.iso.datetime({ offset: true }),
    zip_name: z
      .string()
      .regex(/^mise-starter-kit-[a-z0-9][a-z0-9_-]{0,63}-\d{4}-\d{2}-\d{2}\.zip$/),
    recipe_version: z.literal(1),
    files: z.array(kitFileSchema).min(1).max(64),
    tables: z.array(kitTableSchema).max(32),
    expected_kpis: z.array(expectedKpiSchema).max(8),
  })
  .strict()
  .superRefine((m, ctx) => {
    const paths = m.files.map((f) => f.path);
    if (new Set(paths).size !== paths.length)
      ctx.addIssue({ code: 'custom', path: ['files'], message: 'duplicate path' });
    for (const p of ['README.txt', 'mise.recipe.json'])
      if (!paths.includes(p))
        ctx.addIssue({ code: 'custom', path: ['files'], message: `kit must contain ${p}` });
    m.files.forEach((f, i) => {
      if (f.path.endsWith('.csv') && f.path.startsWith('data/') && f.encoding !== 'utf-8-bom')
        ctx.addIssue({
          code: 'custom',
          path: ['files', i, 'encoding'],
          message: 'data CSVs are UTF-8 with BOM',
        });
    });
  });
export type KitManifest = z.infer<typeof kitManifestSchema>;
