// Error thrown by the pure emitters when a recipe or model asks for something that has no template yet
// (docs/04 §5.5 row 10: an op without a SQL and M pair is refused in both emitters, never half-emitted).

export type GenErrorCode = 'UNSUPPORTED_STEP' | 'UNSUPPORTED_SOURCE' | 'INVALID_MODEL';

export class GenError extends Error {
  readonly code: GenErrorCode;
  /** Step id or column name, never a cell value. */
  readonly where: string | null;
  constructor(code: GenErrorCode, message: string, where: string | null = null) {
    super(message);
    this.name = 'GenError';
    this.code = code;
    this.where = where;
  }
}
