// Culture-free number formatting for the kit README (numbers come from DuckDB; code formats them, never an LLM).
// Input is decimal text from SQL (`printf('%.6f', x)`), so rounding works on the digits, half away from zero,
// with no binary surprises and no `toLocaleString` (the device locale must not change a golden file).

/** Round decimal text to `places` digits, half away from zero. Returns `[-]int[.frac]` without grouping. */
export function roundDecimalText(text: string, places: number): string {
  const m = /^\s*([+-]?)(\d*)(?:\.(\d*))?\s*$/.exec(text);
  if (!m || (m[2] === '' && (m[3] ?? '') === '')) throw new Error(`not a decimal number: ${text}`);
  const neg = m[1] === '-';
  let intPart = (m[2] || '0').replace(/^0+(?=\d)/, '');
  const frac = (m[3] ?? '').padEnd(places + 1, '0');
  let kept = frac.slice(0, places);
  const roundUp = (frac[places] as string) >= '5';
  if (roundUp) {
    // Add one unit in the last kept place, carrying into the integer part.
    const digits = (intPart + kept).split('').map(Number);
    let i = digits.length - 1;
    for (; i >= 0; i--) {
      if (digits[i] === 9) digits[i] = 0;
      else {
        digits[i] = (digits[i] as number) + 1;
        break;
      }
    }
    if (i < 0) digits.unshift(1);
    const all = digits.join('');
    intPart = all.slice(0, all.length - places) || '0';
    kept = all.slice(all.length - places);
  }
  const isZero = /^0*$/.test(intPart + kept);
  return `${neg && !isZero ? '-' : ''}${intPart}${places > 0 ? '.' + kept : ''}`;
}

/** Group thousands with `,` (the README states the separators; Power BI shows your Windows settings). */
export function groupThousands(plain: string): string {
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(plain);
  if (!m) return plain;
  return `${m[1]}${(m[2] as string).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${m[3] ?? ''}`;
}

export type KpiFormat = '#,0' | '#,0.00' | '0.0%';

/** Format decimal text by a DAX format hint. For `0.0%` the text is the ratio (0.25 → 25.0%). */
export function formatKpi(text: string | null, format: KpiFormat): string {
  if (text === null) return '(blank)';
  if (format === '0.0%') {
    const pct = shiftDecimal(text, 2);
    return `${groupThousands(roundDecimalText(pct, 1))}%`;
  }
  return groupThousands(roundDecimalText(text, format === '#,0' ? 0 : 2));
}

/** Multiply decimal text by 10^n without floating point. */
export function shiftDecimal(text: string, n: number): string {
  const m = /^\s*([+-]?)(\d*)(?:\.(\d*))?\s*$/.exec(text);
  if (!m) throw new Error(`not a decimal number: ${text}`);
  const frac = (m[3] ?? '').padEnd(n, '0');
  const int = `${m[2] ?? ''}${frac.slice(0, n)}`.replace(/^0+(?=\d)/, '') || '0';
  const rest = frac.slice(n);
  return `${m[1]}${int}${rest ? '.' + rest : ''}`;
}
