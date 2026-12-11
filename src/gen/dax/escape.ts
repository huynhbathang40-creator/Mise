// DAX identifier escaping (docs/04 §2, skill dax-measures). Tables in single quotes with `'` doubled; columns and
// measures in brackets with `]` doubled. Line breaks are not allowed inside a DAX name, so they become spaces.

// eslint-disable-next-line no-control-regex -- removing control characters is the point
const BREAKS = /[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g;

/** Text usable as a DAX object name (no line breaks). */
export function daxName(s: string): string {
  return s.replace(BREAKS, ' ');
}

/** `'Fact Sales'`, with `'` doubled. */
export function daxTable(t: string): string {
  return `'${daxName(t).replaceAll("'", "''")}'`;
}

/** `[Amount]`, with `]` doubled. */
export function daxCol(c: string): string {
  return `[${daxName(c).replaceAll(']', ']]')}]`;
}

/** `'Fact Sales'[Amount]`. */
export function daxColumnRef(table: string, column: string): string {
  return daxTable(table) + daxCol(column);
}
