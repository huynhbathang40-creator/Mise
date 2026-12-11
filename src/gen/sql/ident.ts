// SQL text helpers (docs/02 "Recipe compile rules"). Pure: no DOM, no clock, no randomness.

/** A quoted identifier: `"` is doubled. Control characters are rejected by the recipe schema before they get here. */
export function q(id: string): string {
  return '"' + id.replaceAll('"', '""') + '"';
}

/** A string literal: `'` is doubled. Backslashes are literal in DuckDB standard strings. */
export function lit(s: string): string {
  return "'" + s.replaceAll("'", "''") + "'";
}

/** A plain decimal number literal, never with an exponent (`1e21` becomes digits). */
export function num(n: number): string {
  if (!Number.isFinite(n)) throw new SqlEmitError(`number literal must be finite (got ${n})`);
  if (Object.is(n, -0)) return '0';
  const s = String(n);
  if (!/e/i.test(s)) return s;
  // Expand the exponent form by moving the decimal point (the digits are the shortest round trip).
  const m = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/i.exec(s);
  if (!m) throw new SqlEmitError(`cannot write ${s} as a plain number`);
  const [, sign, d, frac = '', expText] = m as unknown as [string, string, string, string | undefined, string];
  const digits = d + frac;
  const exp = Number(expText);
  const point = 1 + exp; // position of the decimal point inside `digits`
  let out: string;
  if (point <= 0) out = '0.' + '0'.repeat(-point) + digits;
  else if (point >= digits.length) out = digits + '0'.repeat(point - digits.length);
  else out = digits.slice(0, point) + '.' + digits.slice(point);
  return sign + out;
}

/** Thrown when a step cannot be compiled (unknown column, empty key list...). The engine maps it to BAD_RECIPE. */
export class SqlEmitError extends Error {
  constructor(
    message: string,
    readonly stepId: string | null = null,
    readonly column: string | null = null,
  ) {
    super(message);
    this.name = 'SqlEmitError';
  }
}
