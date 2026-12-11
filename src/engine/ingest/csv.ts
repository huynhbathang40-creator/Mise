// CSV dialect sniffing in JavaScript: encoding, delimiter and header row from the first bytes (skill file-parsing).
// DuckDB then reads the file with `read_csv`, which sniffs quote, escape and newline itself. Pure functions.
import { EngineError } from '../errors.ts';
import { detectHeaderRow } from './header.ts';

export interface DecodedCsv {
  /** UTF-8 bytes ready for DuckDB (BOM removed). The input buffer is reused when it is already UTF-8. */
  bytes: Uint8Array;
  encoding: string;
}

const SAMPLE_BYTES = 256 * 1024;

/** Detect the encoding of the first bytes. BOM first, then strict UTF-8, then UTF-16 without BOM, else Windows-1252. */
export function detectEncoding(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  const sample = bytes.subarray(0, Math.min(bytes.length, SAMPLE_BYTES));
  // UTF-16 without a BOM: every other byte is NUL for Latin text.
  let nul = 0;
  for (let i = 1; i < Math.min(sample.length, 400); i += 2) if (sample[i] === 0) nul++;
  if (sample.length >= 8 && nul > Math.min(sample.length, 400) / 4) return 'utf-16le';
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(sample, { stream: true });
    return 'utf-8';
  } catch {
    return 'windows-1252';
  }
}

/** Bytes in the given encoding to UTF-8 bytes for DuckDB. UTF-8 is passed through without a copy. */
export function toUtf8(bytes: Uint8Array, encoding: string): DecodedCsv {
  const enc = encoding.toLowerCase();
  if (enc === 'utf-8' || enc === 'utf8') {
    const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
    return { bytes: bom ? bytes.subarray(3) : bytes, encoding: 'utf-8' };
  }
  let text: string;
  try {
    text = new TextDecoder(enc).decode(bytes);
  } catch {
    throw new EngineError('UNSUPPORTED_FILE', `Unsupported text encoding "${encoding.slice(0, 32)}".`, null);
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return { bytes: new TextEncoder().encode(text), encoding: enc };
}

/** Split text into rows of fields, honouring `"` quoting (doubled quote = literal quote). Stops after `maxRows`. */
export function parseDelimited(text: string, delimiter: string, maxRows: number): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length && rows.length < maxRows; i++) {
    const ch = text[i] as string;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"' && field === '') inQuotes = true;
    else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (rows.length < maxRows && (field !== '' || row.length > 0)) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const CANDIDATES = [',', ';', '\t', '|'] as const;

/** Pick the delimiter whose field count is the most regular over the first rows. `,` when nothing is better. */
export function sniffDelimiter(text: string): string {
  let best: string = ',';
  let bestScore = 0;
  for (const d of CANDIDATES) {
    const rows = parseDelimited(text, d, 60).filter((r) => r.length > 1 || (r[0] ?? '') !== '');
    if (rows.length === 0) continue;
    const freq = new Map<number, number>();
    for (const r of rows) freq.set(r.length, (freq.get(r.length) ?? 0) + 1);
    let modal = 0;
    let n = 0;
    for (const [w, c] of freq) {
      if (c > n || (c === n && w > modal)) {
        modal = w;
        n = c;
      }
    }
    if (modal < 2) continue;
    const score = (n / rows.length) * Math.log2(modal + 1);
    if (score > bestScore + 1e-9) {
      best = d;
      bestScore = score;
    }
  }
  return best;
}

export interface CsvSniff {
  encoding: string;
  delimiter: string;
  header_row: number;
  /** The first rows as text, for the app's preview of a header choice (never sent anywhere). */
  head: string[][];
}

export function sniffCsv(bytes: Uint8Array, encodingOverride: string | null = null): CsvSniff {
  const encoding = encodingOverride ?? detectEncoding(bytes);
  const sample = toUtf8(bytes.subarray(0, Math.min(bytes.length, SAMPLE_BYTES)), encoding).bytes;
  const text = new TextDecoder('utf-8').decode(sample);
  const delimiter = sniffDelimiter(text);
  const head = parseDelimited(text, delimiter, 60);
  return { encoding, delimiter, header_row: detectHeaderRow(head), head };
}
