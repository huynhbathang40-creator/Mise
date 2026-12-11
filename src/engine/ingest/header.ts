// Header detection and unique header names (docs/02 "Excel files: Header handling", skill file-parsing). Pure.

const isBlank = (s: string | null | undefined) => s === null || s === undefined || s.trim() === '';
const looksNumeric = (s: string) => /^[+-]?[\d.,'\s]+%?$/.test(s.trim()) && /\d/.test(s);

/**
 * 1-based header row from the first rows of a file. A header row has most cells filled with non-numeric text, as many
 * cells as the widest rows below it, and is followed by a row with data. Title rows above it have a single filled cell.
 * Returns 1 when nothing looks better, so a plain file is untouched.
 */
export function detectHeaderRow(rows: readonly (readonly (string | null)[])[]): number {
  const head = rows.slice(0, 60);
  const widths = head.map((r) => r.filter((c) => !isBlank(c)).length);
  const maxWidth = Math.max(0, ...widths);
  if (maxWidth < 2) return 1;
  // The width of the data: the most common width among rows that are not nearly empty.
  const counts = new Map<number, number>();
  for (const w of widths) if (w >= 2) counts.set(w, (counts.get(w) ?? 0) + 1);
  let modal = maxWidth;
  let best = 0;
  for (const [w, n] of counts) {
    if (n > best || (n === best && w > modal)) {
      modal = w;
      best = n;
    }
  }
  for (let i = 0; i < head.length - 1; i++) {
    const r = head[i] as readonly (string | null)[];
    const filled = r.filter((c) => !isBlank(c)) as string[];
    if (filled.length < Math.ceil(modal * 0.6) || filled.length < 2) continue;
    if (filled.some((c) => looksNumeric(c))) continue;
    if (new Set(filled.map((c) => c.trim().toLowerCase())).size < filled.length * 0.8) continue;
    const next = head[i + 1] as readonly (string | null)[];
    if (next.filter((c) => !isBlank(c)).length < Math.ceil(modal * 0.5)) continue;
    return i + 1;
  }
  return 1;
}

export interface HeaderNames {
  names: string[];
  /** Names that came from a blank or repeated header cell (counted as structure problems in the score). */
  problems: string[];
}

/** Blank header -> `Column<n>` (1-based position); repeated -> `Name.1`, `Name.2` (docs/02). */
export function uniqueHeaders(raw: readonly (string | null)[]): HeaderNames {
  const names: string[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  const next = new Map<string, number>();
  raw.forEach((cell, i) => {
    const text = cell === null ? '' : cell;
    let name = text.trim() === '' ? `Column${i + 1}` : text;
    let bad = text.trim() === '';
    if (seen.has(name)) {
      bad = true;
      let n = next.get(name) ?? 1;
      while (seen.has(`${name}.${n}`)) n++;
      next.set(name, n + 1);
      name = `${name}.${n}`;
    }
    seen.add(name);
    names.push(name);
    if (bad) problems.push(name);
  });
  return { names, problems };
}
