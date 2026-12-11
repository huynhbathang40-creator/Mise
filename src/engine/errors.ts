// Engine errors map onto the closed list of ADR 0002 (`ERROR_CODES`). Messages and details carry codes, counts and
// column names only, never cell values (the UI may log them).
import type { ErrorCode, WorkerError } from '../contracts/worker.ts';

type Details = NonNullable<WorkerError['details']>;

export class EngineError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details: Details | null = null,
  ) {
    super(message);
    this.name = 'EngineError';
  }
}

/** A method another expert owns that has not been filled in yet. Reported as UNKNOWN_METHOD with a clear text. */
export class NotImplementedError extends EngineError {
  constructor(method: string, owner: string) {
    super('UNKNOWN_METHOD', `NOT_IMPLEMENTED: ${method} (owner: ${owner})`, null);
    this.name = 'NotImplementedError';
  }
}

const OOM = /out of memory|memory limit|std::bad_alloc|allocation failed|RangeError: Array buffer allocation/i;

/** Turn anything thrown into a worker error. Raw DuckDB messages can quote cell values, so they are never forwarded. */
export function toWorkerError(e: unknown): WorkerError {
  if (e instanceof EngineError) return { code: e.code, message: e.message.slice(0, 500), details: e.details };
  const text = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  if (OOM.test(text))
    return {
      code: 'OUT_OF_MEMORY',
      message: 'This file is too large for this device. Try a sample of the first rows.',
      details: null,
    };
  return { code: 'PARSE_FAILED', message: 'The engine could not process this file.', details: null };
}
