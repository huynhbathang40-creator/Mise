/* eslint-disable no-control-regex -- these tests feed control characters on purpose */
import { createHash } from 'node:crypto';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRIM_CHARS, recipeSchema, type Recipe } from '../../../../src/contracts/recipe.ts';
import { GenError } from '../../../../src/gen/errors.ts';
import {
  codePage,
  dateTokens,
  emitRecipeM,
  helperLines,
  mCodePointList,
  mComment,
  mId,
  mNumber,
  mText,
  mWhiteSpaceList,
} from '../../../../src/gen/m/index.ts';

/** Decode an M text literal back to the string (the inverse of mText), for round-trip tests. */
function unM(lit: string): string {
  expect(lit.startsWith('"') && lit.endsWith('"')).toBe(true);
  const body = lit.slice(1, -1);
  let out = '';
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '"') {
      expect(body[i + 1]).toBe('"');
      out += '"';
      i++;
    } else if (body.startsWith('#(', i)) {
      const end = body.indexOf(')', i);
      const name = body.slice(i + 2, end);
      out +=
        name === '#'
          ? '#'
          : name === 'tab'
            ? '\t'
            : name === 'lf'
              ? '\n'
              : name === 'cr'
                ? '\r'
                : String.fromCharCode(parseInt(name, 16));
      i = end;
    } else out += body[i];
  }
  return out;
}

const base = (steps: unknown[], source: Record<string, unknown> = {}): Recipe =>
  recipeSchema.parse({
    mise_recipe: 1,
    name: 'test',
    created: '2026-12-11T09:00:00Z',
    source: {
      kind: 'csv',
      delimiter: ',',
      encoding: 'utf-8',
      header_row: 1,
      sheet: null,
      expected_columns: [
        { name: 'A', type: 'text' },
        { name: 'N', type: 'decimal' },
      ],
      ...source,
    },
    steps,
  });

describe('M escaping', () => {
  it('quotes, the #( escape, line breaks, emoji and Vietnamese', () => {
    expect(mText('Order "ID"')).toBe('"Order ""ID"""');
    expect(mText('a#(lf)b')).toBe('"a#(#)(lf)b"');
    expect(mText('x\ny\r\tz')).toBe('"x#(lf)y#(cr)#(tab)z"');
    expect(mText('a\u2028b\u0085c\u0001')).toBe('"a#(2028)b#(0085)c#(0001)"');
    expect(mText('Doanh thu 😀 đường')).toBe('"Doanh thu 😀 đường"');
    expect(mText('#')).toBe('"#"');
  });
  it('identifiers: bare when plain, #"..." otherwise and for keywords', () => {
    expect(mId('Source')).toBe('Source');
    expect(mId('s1 Trim')).toBe('#"s1 Trim"');
    expect(mId('each')).toBe('#"each"');
    expect(mId('Mã "y"')).toBe('#"Mã ""y"""');
  });
  it('round-trips any string and never throws', () => {
    fc.assert(fc.property(fc.string({ unit: 'binary' }), (s) => unM(mText(s)) === s));
    fc.assert(
      fc.property(
        fc.string({ unit: 'binary' }),
        (s) => !/[\n\r\u2028\u2029\u0085]/.test(mComment(s)),
      ),
    );
  });
  it('numbers are culture-free and finite', () => {
    expect(mNumber(1.5)).toBe('1.5');
    expect(mNumber(-0)).toBe('0');
    expect(() => mNumber(Number.NaN)).toThrow();
  });
});

describe('TRIM_CHARS rendering', () => {
  it('decodes to the same 25 code points as TRIM_CHARS', () => {
    const list = mWhiteSpaceList();
    expect(list).toBe('{9..13, 32, 133, 160, 5760, 8192..8202, 8232, 8233, 8239, 8287, 12288}');
    const decoded = list
      .slice(1, -1)
      .split(', ')
      .flatMap((p) => {
        const [a, b] = p.split('..').map(Number) as [number, number | undefined];
        return b === undefined ? [a] : Array.from({ length: b - a + 1 }, (_, i) => a + i);
      });
    expect(decoded).toEqual(TRIM_CHARS.map((c) => c.codePointAt(0)));
    expect(decoded).toHaveLength(25);
    expect(mCodePointList([3, 1, 2, 7])).toBe('{1..3, 7}');
  });
});

describe('helper blocks are pinned (update m-mirror.ts with any change)', () => {
  const hash = (g: Parameters<typeof helperLines>[0]) =>
    createHash('sha256').update(helperLines(g).join('\n')).digest('hex').slice(0, 16);
  it('pins each block', () => {
    expect({
      trim: hash(new Set(['trim'])),
      cellText: hash(new Set(['cellText'])),
      number: hash(new Set(['number'])),
      date: hash(new Set(['date'])),
    }).toMatchInlineSnapshot(`
      {
        "cellText": "515e7647b0891372",
        "date": "a502c228a93e886b",
        "number": "a78bc9a8b26236e4",
        "trim": "3703063b1c93c557",
      }
    `);
  });
});

describe('dates', () => {
  it('turns strptime formats into MiseDateWith tokens', () => {
    expect(dateTokens('%d/%m/%Y')).toEqual(['%d', '/', '%m', '/', '%Y']);
    expect(dateTokens('%b %d, %Y')).toEqual(['%b', ' ', '%d', ',', ' ', '%Y']);
    expect(dateTokens('%d.%m.%Y г.')).toEqual(['%d', '.', '%m', '.', '%Y', ' ', 'г.']);
    expect(dateTokens('%d  %m %Y')).toEqual(['%d', ' ', '%m', ' ', '%Y']);
    expect(() => dateTokens('%H:%M %Y')).toThrow(GenError);
  });
  it('writes the date-order comment from the recipe, never a culture', () => {
    const r = base(
      [
        {
          id: 's1',
          op: 'parse_date',
          column: 'A',
          formats: ['%m/%d/%Y'],
          day_month_order: {
            value: 'mdy',
            source: 'evidence',
            evidence: { day_first: 0, month_first: 2, ambiguous: 1 },
          },
        },
      ],
      {
        expected_columns: [
          { name: 'A', type: 'date' },
          { name: 'N', type: 'decimal' },
        ],
      },
    );
    const m = emitRecipeM(r);
    expect(m).toContain(
      '// Dates in A are read month first. Mise found dates in this column that only work month first',
    );
    expect(m).not.toMatch(/Date\.FromText|Culture|"en-GB"|"vi-VN"/);
  });
});

describe('ops without a SQL and M pair are refused (docs/04 §5.5 row 10)', () => {
  const cases: [string, unknown][] = [
    ['remove_null_rows', { id: 's1', op: 'remove_null_rows', columns: ['A'] }],
    ['fill value', { id: 's1', op: 'fill', column: 'N', method: 'value', value: 0 }],
    ['fill down', { id: 's1', op: 'fill', column: 'N', method: 'down' }],
    ['cast text', { id: 's1', op: 'cast', column: 'A', to: 'text' }],
    ['cast boolean', { id: 's1', op: 'cast', column: 'A', to: 'boolean' }],
  ];
  it.each(cases)('%s throws UNSUPPORTED_STEP', (_, step) => {
    expect(() => emitRecipeM(base([step]))).toThrow(GenError);
  });
  it('fences and medians need a numeric column', () => {
    expect(() =>
      emitRecipeM(base([{ id: 's1', op: 'fill', column: 'N', method: 'median' }])),
    ).toThrow(/numeric/);
  });
  it('unknown encodings throw', () => {
    expect(codePage('UTF-8')).toBe(65001);
    expect(() => codePage('shift_jis')).toThrow(GenError);
  });
});

describe('purity', () => {
  beforeEach(() => {
    vi.spyOn(Date, 'now').mockImplementation(() => {
      throw new Error('clock used');
    });
    vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('random used');
    });
  });
  afterEach(() => vi.restoreAllMocks());
  it('emits byte-identical text without a clock or randomness, for any column name', () => {
    fc.assert(
      fc.property(
        fc
          .string({ minLength: 1, maxLength: 40 })
          .filter((s) => !/[\u0000-\u0008\u000e-\u001f\u007f]/.test(s)),
        (name) => {
          const r = base(
            [
              { id: 's1', op: 'trim', columns: [name] },
              {
                id: 's2',
                op: 'cast',
                column: name,
                to: 'decimal',
                precision: 6,
                scale: 2,
                number_format: { label: 'en', decimal: '.', group: ',', source: 'evidence' },
              },
              {
                id: 's3',
                op: 'cap_outliers',
                column: name,
                method: 'iqr',
                k: 1.5,
                recompute: true,
              },
            ],
            { expected_columns: [{ name, type: 'decimal' }] },
          );
          const a = emitRecipeM(r);
          return a === emitRecipeM(r) && a.includes(mText(name)) && a.endsWith('\n');
        },
      ),
      { numRuns: 200 },
    );
  });
});
