// Line diff for the proposal view (pure; rendered as text, never HTML). Owner: agent-console-engineer.
// LCS on lines; above MAX_CELLS it gives up and the UI shows the new content with a note.

export type DiffLine = { kind: 'same' | 'add' | 'del'; text: string; oldNo: number | null; newNo: number | null };

const MAX_CELLS = 4_000_000;

export function lineDiff(before: string | null, after: string | null): DiffLine[] | null {
  const a = before === null ? [] : before.split('\n');
  const b = after === null ? [] : after.split('\n');
  // Trim the common head and tail first: most edits are local.
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const am = a.slice(head, a.length - tail);
  const bm = b.slice(head, b.length - tail);
  if (am.length * bm.length > MAX_CELLS) return null;

  const n = am.length;
  const m = bm.length;
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    const row = dp[i] as Uint32Array;
    const next = dp[i + 1] as Uint32Array;
    for (let j = m - 1; j >= 0; j--) {
      row[j] = am[i] === bm[j] ? (next[j + 1] as number) + 1 : Math.max(next[j] as number, row[j + 1] as number);
    }
  }
  const out: DiffLine[] = [];
  let oldNo = 1;
  let newNo = 1;
  for (let k = 0; k < head; k++) out.push({ kind: 'same', text: a[k] as string, oldNo: oldNo++, newNo: newNo++ });
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && am[i] === bm[j]) {
      out.push({ kind: 'same', text: am[i] as string, oldNo: oldNo++, newNo: newNo++ });
      i++;
      j++;
    } else if (j < m && (i >= n || ((dp[i] as Uint32Array)[j + 1] as number) >= ((dp[i + 1] as Uint32Array)[j] as number))) {
      out.push({ kind: 'add', text: bm[j] as string, oldNo: null, newNo: newNo++ });
      j++;
    } else {
      out.push({ kind: 'del', text: am[i] as string, oldNo: oldNo++, newNo: null });
      i++;
    }
  }
  for (let k = a.length - tail; k < a.length; k++) out.push({ kind: 'same', text: a[k] as string, oldNo: oldNo++, newNo: newNo++ });
  return out;
}

/** Keep changed lines plus `context` lines around them; gaps become a single `null`. */
export function withContext(lines: DiffLine[], context = 3): Array<DiffLine | null> {
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((l, i) => {
    if (l.kind === 'same') return;
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) keep[k] = true;
  });
  const out: Array<DiffLine | null> = [];
  lines.forEach((l, i) => {
    if (keep[i]) out.push(l);
    else if (out.length > 0 && out[out.length - 1] !== null) out.push(null);
  });
  if (out[out.length - 1] === null) out.pop();
  return out;
}
