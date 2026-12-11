// The engine handler (ADR 0002): a plain function from a request to a response, so it runs in a Web Worker in the
// browser and under Vitest in Node. One request at a time (one DuckDB session). Errors become `{ok:false, error}` with a
// code from the closed list; raw DuckDB messages never leave (they can quote cell values).
import type { HealthScoreConfig } from '../contracts/health-config.ts';
import type {
  WorkerMethod,
  WorkerParams,
  WorkerProgress,
  WorkerRequest,
  WorkerResponse,
  WorkerResult,
} from '../contracts/worker.ts';
import { parseWorkerRequest, workerMethods } from '../contracts/worker.ts';
import { allMacrosSql } from '../gen/sql/index.ts';
import { healthConfig } from './config/index.ts';
import type { EngineDb } from './duckdb.ts';
import { toWorkerError } from './errors.ts';
import type { DeviceClass } from './ingest/limits.ts';
import { aggregate } from './methods/aggregate.ts';
import { applyRecipe } from './methods/applyRecipe.ts';
import { buildKit } from './methods/buildKit.ts';
import { checkSchema } from './methods/checkSchema.ts';
import { dispose } from './methods/dispose.ts';
import { goToStep } from './methods/goToStep.ts';
import { init } from './methods/init.ts';
import { insightFacts } from './methods/insightFacts.ts';
import { inspectFile } from './methods/inspectFile.ts';
import { loadFile } from './methods/loadFile.ts';
import { previewRows } from './methods/previewRows.ts';
import { profile } from './methods/profile.ts';
import { reset } from './methods/reset.ts';
import { newSession, type MethodContext } from './session.ts';
import type { XlsxRunner } from './ingest/xlsx-runner.ts';

type Table = { [M in WorkerMethod]: (ctx: MethodContext, params: WorkerParams<M>) => Promise<WorkerResult<M>> };

/** The method table: every ADR 0002 method. Stubs (aggregate, insightFacts, buildKit) throw NOT_IMPLEMENTED until their owners fill them. */
export const methodTable: Table = {
  init,
  inspectFile,
  loadFile,
  profile,
  previewRows,
  checkSchema,
  applyRecipe,
  goToStep,
  aggregate,
  insightFacts,
  buildKit,
  dispose,
  reset,
};

export interface EngineDeps {
  openDb(): Promise<EngineDb>;
  device: DeviceClass;
  /** Excel parser runner; default is the browser one (nested worker per file). */
  xlsx?: XlsxRunner;
  config?: HealthScoreConfig;
  /** Check every result against its zod schema (tests; also useful while developing). */
  validateResults?: boolean;
  /** Called with the original error before it is mapped (tests and dev tools; never forward it to the UI). */
  onError?(e: unknown): void;
}

export interface Handled {
  response: WorkerResponse;
  /** Buffers to transfer with the response (the kit zip). */
  transfer: ArrayBuffer[];
}

export interface Handler {
  handle(raw: unknown, emit: (p: WorkerProgress) => void): Promise<Handled>;
}

export function createHandler(deps: EngineDeps): Handler {
  const session = newSession();
  let db: EngineDb | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  async function ensureDb(): Promise<EngineDb> {
    if (!db) {
      const opened = await deps.openDb();
      for (const m of allMacrosSql()) await opened.exec(m);
      db = opened;
    }
    return db;
  }

  async function process(raw: unknown, emit: (p: WorkerProgress) => void): Promise<Handled> {
    const parsed = parseWorkerRequest(raw);
    if (!parsed.ok) return { response: parsed.response, transfer: [] };
    const req = parsed.request as WorkerRequest;
    try {
      const ctx: MethodContext = {
        db: await ensureDb(),
        session,
        config: deps.config ?? healthConfig,
        device: deps.device,
        xlsx: deps.xlsx,
        progress: (stage, done, total) => emit({ id: req.id, progress: { stage: stage.slice(0, 32), done, total } }),
      };
      const fn = methodTable[req.method] as (c: MethodContext, p: unknown) => Promise<unknown>;
      const result = await fn(ctx, req.params);
      if (deps.validateResults) workerMethods[req.method].result.parse(result);
      if (req.method === 'dispose') {
        await ctx.db.close();
        db = null;
        Object.assign(session, newSession());
      }
      const transfer = req.method === 'buildKit' ? [(result as WorkerResult<'buildKit'>).zip] : [];
      return { response: { id: req.id, ok: true, result } as WorkerResponse, transfer };
    } catch (e) {
      deps.onError?.(e);
      return { response: { id: req.id, ok: false, error: toWorkerError(e) }, transfer: [] };
    }
  }

  return {
    handle(raw, emit) {
      const run = queue.then(() => process(raw, emit));
      queue = run.catch(() => undefined);
      return run;
    },
  };
}
