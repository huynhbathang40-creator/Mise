// Power Query M escaping (docs/04 §5.2, skill power-query-m). Pure, no I/O.
// Text literals and quoted identifiers share one grammar: `"` is doubled, `#(` starts an escape sequence, so a
// literal `#(` is written `#(#)(`; control and line-break characters become `#(cr)`, `#(lf)`, `#(tab)` or `#(XXXX)`.

const M_KEYWORDS = new Set([
  'and',
  'as',
  'each',
  'else',
  'error',
  'false',
  'if',
  'in',
  'is',
  'let',
  'meta',
  'not',
  'null',
  'or',
  'otherwise',
  'section',
  'shared',
  'then',
  'true',
  'try',
  'type',
]);

const NAMED: Record<string, string> = { '\t': '#(tab)', '\n': '#(lf)', '\r': '#(cr)' };

function escapeBody(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i] as string;
    const code = ch.charCodeAt(0);
    if (ch === '"') out += '""';
    else if (ch === '#' && s[i + 1] === '(') out += '#(#)';
    else if (NAMED[ch] !== undefined) out += NAMED[ch];
    else if (code < 0x20 || code === 0x7f || code === 0x85 || code === 0x2028 || code === 0x2029)
      out += `#(${code.toString(16).toUpperCase().padStart(4, '0')})`;
    else out += ch;
  }
  return out;
}

/** An M text literal: `"Order ""ID"""`. */
export function mText(s: string): string {
  return `"${escapeBody(s)}"`;
}

/** An M identifier: bare when it is a plain name and not a keyword, otherwise `#"..."`. */
export function mId(s: string): string {
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(s) && !M_KEYWORDS.has(s)) return s;
  return `#"${escapeBody(s)}"`;
}

/** A list of text literals: `{"a", "b"}`. */
export function mTextList(items: readonly string[]): string {
  return `{${items.map(mText).join(', ')}}`;
}

/** A culture-free number literal (never `toLocaleString`). Throws on NaN and infinities. */
export function mNumber(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`M number literal must be finite, got ${String(n)}`);
  return Object.is(n, -0) ? '0' : String(n);
}

/** Text safe inside a `//` comment: no line breaks (M also ends a line at U+0085, U+2028, U+2029). */
export function mComment(s: string): string {
  // eslint-disable-next-line no-control-regex -- removing control characters is the point
  return s.replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, ' ');
}

/** Code points rendered as an M list with ranges for runs of 3 or more: `{9..13, 32, 133}`. */
export function mCodePointList(codePoints: readonly number[]): string {
  const sorted = [...codePoints].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === (sorted[j] as number) + 1) j++;
    if (j - i >= 2) parts.push(`${sorted[i]}..${sorted[j]}`);
    else for (let k = i; k <= j; k++) parts.push(String(sorted[k]));
    i = j + 1;
  }
  return `{${parts.join(', ')}}`;
}
