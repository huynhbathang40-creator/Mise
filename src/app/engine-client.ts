// The typed RPC client for the engine worker (ADR 0002): `{v, id, method, params}` out, any number of `{id, progress}`,
// then exactly one `{id, ok}` back. Not Comlink. File bytes are transferred, never copied. There is no in-place cancel:
// `restartEngine()` terminates the worker and starts a new one (the caller reloads the file and replays the recipe).
import type {
  ErrorCode,
  WorkerError,
  WorkerMethod,
  WorkerParams,
  WorkerProgress,
  WorkerResult,
} from '../contracts/worker.ts';
import { WORKER_API_VERSION } from '../contracts/worker.ts';

export type ClientErrorCode = ErrorCode | 'WORKER_CRASHED' | 'CANCELLED';

export class EngineCallError extends Error {
  constructor(
    readonly code: ClientErrorCode,
    message: string,
    readonly details: WorkerError['details'] = null,
  ) {
    super(message);
    this.name = 'EngineCallError';
  }
}

export interface CallOptions {
  onProgress?(progress: WorkerProgress['progress']): void;
}

export type EngineClient = {
  [M in WorkerMethod]: (params: WorkerParams<M>, options?: CallOptions) => Promise<WorkerResult<M>>;
} & { terminate(): void };

/** The part of `Worker` the client uses, so tests can pass a fake. */
export interface WorkerLike {
  postMessage(message: unknown, transfer: Transferable[]): void;
  terminate(): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void;
  addEventListener(type: 'error' | 'messageerror', listener: (event: Event) => void): void;
}

const METHODS: readonly WorkerMethod[] = [
  'init',
  'inspectFile',
  'loadFile',
  'profile',
  'previewRows',
  'checkSchema',
  'applyRecipe',
  'goToStep',
  'aggregate',
  'insightFacts',
  'buildKit',
  'dispose',
  'reset',
];

interface Pending {
  resolve(value: unknown): void;
  reject(error: unknown): void;
  options: CallOptions | undefined;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** ArrayBuffers sitting directly in `params` are moved to the worker (zero copy). */
function transferList(params: unknown): Transferable[] {
  if (!isObject(params)) return [];
  return Object.values(params).filter((v): v is ArrayBuffer => v instanceof ArrayBuffer);
}

export function createEngineClient(worker: WorkerLike): EngineClient {
  let nextId = 0;
  let dead: EngineCallError | null = null;
  const pending = new Map<number, Pending>();

  const failAll = (error: EngineCallError) => {
    dead = error;
    for (const p of pending.values()) p.reject(error);
    pending.clear();
  };

  worker.addEventListener('message', (event) => {
    const msg = event.data;
    if (!isObject(msg) || typeof msg.id !== 'number') return;
    const entry = pending.get(msg.id);
    if (!entry) return;
    if ('progress' in msg) {
      entry.options?.onProgress?.(msg.progress as WorkerProgress['progress']);
      return;
    }
    pending.delete(msg.id);
    if (msg.ok === true) entry.resolve(msg.result);
    else {
      const e = msg.error as WorkerError;
      entry.reject(new EngineCallError(e.code, e.message, e.details));
    }
  });
  worker.addEventListener('error', () =>
    failAll(new EngineCallError('WORKER_CRASHED', 'The engine stopped unexpectedly.')),
  );
  worker.addEventListener('messageerror', () =>
    failAll(
      new EngineCallError('WORKER_CRASHED', 'The engine sent a message that could not be read.'),
    ),
  );

  const call = (method: WorkerMethod, params: unknown, options?: CallOptions): Promise<unknown> => {
    if (dead) return Promise.reject(dead);
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, options });
      worker.postMessage({ v: WORKER_API_VERSION, id, method, params }, transferList(params));
    });
  };

  const client: Partial<Record<WorkerMethod, unknown>> & { terminate(): void } = {
    terminate() {
      failAll(new EngineCallError('CANCELLED', 'Cancelled.'));
      worker.terminate();
    },
  };
  for (const m of METHODS)
    client[m] = (params: unknown, options?: CallOptions) => call(m, params, options);
  return client as EngineClient;
}

// ---------------------------------------------------------------------------------------------------------
// The app-wide client: one worker, started on first use. `engine` is a stable facade, so components can hold on to it
// while `restartEngine()` swaps the worker underneath.

let current: EngineClient | null = null;
let starting: Promise<unknown> | null = null;

function spawn(): EngineClient {
  const worker = new Worker(new URL('../engine/worker.ts', import.meta.url), { type: 'module' });
  return createEngineClient(worker);
}

function live(): EngineClient {
  if (!current) {
    current = spawn();
    starting = current.init({ api_version: WORKER_API_VERSION }).catch(() => undefined);
  }
  return current;
}

export function restartEngine(): void {
  current?.terminate();
  current = null;
  starting = null;
}

export const engine: EngineClient = Object.fromEntries([
  ...METHODS.map((m) => [
    m,
    async (params: unknown, options?: CallOptions) => {
      const c = live();
      if (m !== 'init') await starting;
      return (c[m] as (p: unknown, o?: CallOptions) => Promise<unknown>)(params, options);
    },
  ]),
  ['terminate', restartEngine],
]) as EngineClient;
