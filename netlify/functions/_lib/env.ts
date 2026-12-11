// Environment access for Functions (docs/07 "Secrets and variables", D15). Owner: netlify-engineer.
// Rules: values are read at run time only; error messages carry the variable NAME, never a value; there is no
// default for a secret. The never-set names (docs/07) are not written in this folder at all: CN14 greps for them.

declare const Netlify: { env: { get(name: string): string | undefined } } | undefined;

export class MissingEnvError extends Error {
  readonly envName: string;
  constructor(envName: string) {
    super(`missing environment variable ${envName}`);
    this.name = 'MissingEnvError';
    this.envName = envName;
  }
}

/** Netlify exposes variables through the `Netlify.env` runtime global; `process.env` is the fallback (tests, CLI). */
export function readEnv(name: string): string | undefined {
  const fromNetlify = typeof Netlify !== 'undefined' ? Netlify.env.get(name) : undefined;
  const value = fromNetlify ?? process.env[name];
  return value === undefined || value === '' ? undefined : value;
}

/** A required variable (a secret has no default). Throws `MissingEnvError`; the callers answer 503, never echo. */
export function requireEnv(name: string): string {
  const value = readEnv(name);
  if (value === undefined) throw new MissingEnvError(name);
  return value;
}

/** A positive integer variable with a default; an unset, non-numeric, zero or negative value falls back. */
export function intEnv(name: string, fallback: number): number {
  const raw = readEnv(name);
  if (raw === undefined || !/^\d{1,12}$/.test(raw.trim())) return fallback;
  const n = Number(raw.trim());
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}
