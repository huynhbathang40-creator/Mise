// Engine worker RPC contract (ADR 0002). Content owner: data-profiling-engineer. Changes need an architect review.
// Wire format: request {v: 1, id, method, params}; then any number of {id, progress}; then exactly one
// {id, ok: true, result} or {id, ok: false, error}. The handler is a plain function, testable in Node.
// What crosses to the main thread: profiles, aggregates, previews of at most 200 rows; whole tables only inside
// `buildKit`, as the user's own download. Bytes are transferred, never copied.
import { z } from 'zod';
import { aggregateResultSchema, dashboardSpecSchema, filterStateSchema } from './dashboard.ts';
import { insightFactSchema } from './insight.ts';
import { kitManifestSchema, kitNameSchema } from './kit.ts';
import { profileSchema } from './profile.ts';
import { recipeSchema, recipeStepSchema } from './recipe.ts';

export const WORKER_API_VERSION = 1 as const;
export const MAX_PREVIEW_ROWS = 200;

export const ERROR_CODES = [
  'FILE_TOO_LARGE',
  'UNSUPPORTED_FILE',
  'PARSE_FAILED',
  'OUT_OF_MEMORY',
  'NEEDS_DATE_ORDER',
  'SCHEMA_MISMATCH',
  'BAD_RECIPE',
  /** Params fail their schema: a client bug, never user data (added to ADR 0002's list in wave 0). */
  'BAD_PARAMS',
  'UNKNOWN_METHOD',
  'VERSION_MISMATCH',
] as const;
export const errorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

const bytes = z.instanceof(ArrayBuffer);
const cell = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const empty = z.object({}).strict();
const column = z.string().max(256);

/** File-level options for loading (docs/02 "Getting a file in"). */
const fileKind = z.enum(['csv', 'xlsx']);

// ---------------------------------------------------------------------------------------------------------
// Methods: one params schema and one result schema each (ADR 0002 version 1 list)

export const workerMethods = {
  init: {
    params: z.object({ api_version: z.literal(WORKER_API_VERSION) }).strict(),
    result: z
      .object({ api_version: z.literal(WORKER_API_VERSION), duckdb_version: z.string() })
      .strict(),
  },
  inspectFile: {
    params: z.object({ bytes, file_name: z.string().max(255), kind: fileKind }).strict(),
    result: z
      .object({
        kind: fileKind,
        size: z.number().int().nonnegative(),
        sheets: z.array(z.string()).max(255),
        delimiter: z.string().max(4).nullable(),
        encoding: z.string().max(32),
        header_row: z.number().int().min(1),
      })
      .strict(),
  },
  loadFile: {
    params: z
      .object({
        bytes,
        file_name: z.string().max(255),
        kind: fileKind,
        delimiter: z.string().min(1).max(4).nullable(),
        encoding: z.string().max(32),
        sheet: z.string().max(255).nullable(),
        header_row: z.number().int().min(1),
        /** Profile only the first N rows of a huge file (docs/02 "Limits"); null = all rows. */
        sample_rows: z.number().int().positive().nullable(),
      })
      .strict(),
    result: z.object({ rows: z.number().int().nonnegative(), columns: z.array(column) }).strict(),
  },
  profile: {
    /** null = the current step. */
    params: z.object({ step: z.number().int().nonnegative().nullable() }).strict(),
    result: profileSchema,
  },
  previewRows: {
    params: z
      .object({
        step: z.number().int().nonnegative().nullable(),
        offset: z.number().int().nonnegative(),
        limit: z.number().int().min(1).max(MAX_PREVIEW_ROWS),
      })
      .strict(),
    result: z
      .object({
        columns: z.array(z.object({ name: column, type: z.string().max(64) }).strict()),
        rows: z.array(z.array(cell)).max(MAX_PREVIEW_ROWS),
        total_rows: z.number().int().nonnegative(),
      })
      .strict(),
  },
  checkSchema: {
    params: z.object({ recipe: recipeSchema }).strict(),
    result: z
      .object({
        matches: z.boolean(),
        missing: z.array(column),
        extra: z.array(column),
        rename_suggestions: z.array(z.object({ expected: column, actual: column }).strict()),
        /** parse_date columns whose order is unrecorded, or contradicted by this file (D13). */
        needs_date_order: z.array(column),
        /** cast columns whose values no longer fit the stored number format (D14). */
        needs_number_format: z.array(column),
      })
      .strict(),
  },
  applyRecipe: {
    params: z.object({ recipe: recipeSchema }).strict(),
    result: z
      .object({
        steps: z.array(
          z
            .object({
              id: z.string(),
              /** The step as compiled for this file (ADR 0007 change two: integer may become decimal). */
              effective: recipeStepSchema,
              rows_before: z.number().int().nonnegative(),
              rows_after: z.number().int().nonnegative(),
              cells_changed: z.number().int().nonnegative(),
              /** Values that could not be read and became NULL (counted, never hidden). */
              null_after: z.number().int().nonnegative(),
              notes: z.array(z.string().max(64)).max(16),
            })
            .strict(),
        ),
        /** Full `recipe.sql` of the effective steps, macros first. */
        sql: z.string(),
        profile: profileSchema,
      })
      .strict(),
  },
  goToStep: {
    params: z.object({ step: z.number().int().nonnegative() }).strict(),
    result: z
      .object({ step: z.number().int().nonnegative(), rows: z.number().int().nonnegative() })
      .strict(),
  },
  aggregate: {
    params: z.object({ spec: dashboardSpecSchema, filters: filterStateSchema.nullable() }).strict(),
    result: aggregateResultSchema,
  },
  insightFacts: {
    params: z.object({ spec: dashboardSpecSchema }).strict(),
    result: z.object({ facts: z.array(insightFactSchema).max(32) }).strict(),
  },
  buildKit: {
    params: z
      .object({
        recipe: recipeSchema,
        spec: dashboardSpecSchema,
        name: kitNameSchema,
        /** Passed in: emitters are deterministic and never read a clock (ADR 0001). */
        created: z.iso.datetime({ offset: true }),
      })
      .strict(),
    /** One zip (fflate, in the worker), transferred. */
    result: z.object({ manifest: kitManifestSchema, zip: bytes }).strict(),
  },
  dispose: { params: empty, result: empty },
  reset: { params: empty, result: empty },
} as const;

export type WorkerMethod = keyof typeof workerMethods;
export const WORKER_METHODS = Object.keys(workerMethods) as WorkerMethod[];
export type WorkerParams<M extends WorkerMethod> = z.infer<(typeof workerMethods)[M]['params']>;
export type WorkerResult<M extends WorkerMethod> = z.infer<(typeof workerMethods)[M]['result']>;

// ---------------------------------------------------------------------------------------------------------
// Envelope

const requestId = z.number().int().nonnegative();

export const workerRequestSchema = z
  .object({
    v: z.literal(WORKER_API_VERSION),
    id: requestId,
    method: z.string().min(1).max(32),
    params: z.unknown(),
  })
  .strict();
export type WorkerRequest<M extends WorkerMethod = WorkerMethod> = {
  v: 1;
  id: number;
  method: M;
  params: WorkerParams<M>;
};

export const workerProgressSchema = z
  .object({
    id: requestId,
    progress: z
      .object({
        stage: z.string().max(32),
        done: z.number().nonnegative(),
        total: z.number().nonnegative().nullable(),
      })
      .strict(),
  })
  .strict();
export type WorkerProgress = z.infer<typeof workerProgressSchema>;

export const workerErrorSchema = z
  .object({
    code: errorCodeSchema,
    message: z.string().max(500),
    /** Codes, counts and column names only: never cell values (the UI may show or log it). */
    details: z
      .record(
        z.string(),
        z.union([
          z.string().max(256),
          z.number(),
          z.boolean(),
          z.array(z.string().max(256)).max(100),
        ]),
      )
      .nullable(),
  })
  .strict();
export type WorkerError = z.infer<typeof workerErrorSchema>;

export type WorkerResponse<M extends WorkerMethod = WorkerMethod> =
  { id: number; ok: true; result: WorkerResult<M> } | { id: number; ok: false; error: WorkerError };
export type WorkerMessage = WorkerProgress | WorkerResponse;

/**
 * Validate an incoming request in the worker: envelope, known method, params. Returns a ready error response
 * (VERSION_MISMATCH, UNKNOWN_METHOD, BAD_RECIPE for recipe params, BAD_PARAMS otherwise) instead of throwing.
 */
export function parseWorkerRequest(
  raw: unknown,
): { ok: true; request: WorkerRequest } | { ok: false; response: WorkerResponse } {
  const id =
    typeof (raw as { id?: unknown } | null)?.id === 'number' ? (raw as { id: number }).id : -1;
  const fail = (code: ErrorCode, message: string) => ({
    ok: false as const,
    response: { id, ok: false as const, error: { code, message, details: null } },
  });
  if ((raw as { v?: unknown } | null)?.v !== WORKER_API_VERSION)
    return fail('VERSION_MISMATCH', `worker API is v${WORKER_API_VERSION}`);
  const env = workerRequestSchema.safeParse(raw);
  if (!env.success) return fail('BAD_PARAMS', 'malformed request envelope');
  const method = env.data.method;
  if (!Object.hasOwn(workerMethods, method))
    return fail('UNKNOWN_METHOD', `unknown method ${method}`);
  const m = method as WorkerMethod;
  const p = workerMethods[m].params.safeParse(env.data.params);
  if (!p.success) {
    const where = p.error.issues[0]?.path.join('.') ?? '';
    return fail(
      where.startsWith('recipe') ? 'BAD_RECIPE' : 'BAD_PARAMS',
      `invalid params at ${where}: ${p.error.issues[0]?.message ?? ''}`,
    );
  }
  return {
    ok: true,
    request: { v: WORKER_API_VERSION, id: env.data.id, method: m, params: p.data } as WorkerRequest,
  };
}
