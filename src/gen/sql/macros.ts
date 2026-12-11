// The macros at the top of recipe.sql (docs/02 "Trim", "Numbers", "Recipe compile rules"). Pure text.
// Each macro is one short call in "Show your work"; the engine installs all of them once per session and
// recipe.sql lists only the ones its steps use.
import type { NumberFormat, RecipeStep } from '../../contracts/recipe.ts';
import { TRIM_CHARS } from '../../contracts/recipe.ts';
import { lit } from './ident.ts';

export type NumberLabel = NumberFormat['label'];
export const NUMBER_LABELS: readonly NumberLabel[] = ['none', 'en', 'eu', 'space', 'apostrophe'];

const hex = (cp: number) => `\\x{${cp.toString(16)}}`;

/** The 25 White_Space code points as a regex character class body, ranges joined (`\x{9}-\x{d}`). */
export function trimClassBody(): string {
  const cps = TRIM_CHARS.map((c) => c.codePointAt(0) as number).sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < cps.length; ) {
    let j = i;
    while (j + 1 < cps.length && (cps[j + 1] as number) === (cps[j] as number) + 1) j++;
    // A run of 3 or more is written as a range; shorter runs as single code points.
    if (j - i >= 2) parts.push(`${hex(cps[i] as number)}-${hex(cps[j] as number)}`);
    else for (let k = i; k <= j; k++) parts.push(hex(cps[k] as number));
    i = j + 1;
  }
  return parts.join('');
}

const TRIM_CLASS = `[${trimClassBody()}]`;
const GROUP_SPACE = '[ \\x{a0}\\x{202f}]';

/** The strict grammar per format label (docs/02 "The grammar"). Used by the macros and by profiling. */
export const NUMBER_GRAMMAR: Record<NumberLabel, string> = {
  none: '[+-]?\\d+(\\.\\d+)?',
  en: '[+-]?(\\d{1,3}(,\\d{3})+|\\d+)(\\.\\d+)?',
  eu: '[+-]?(\\d{1,3}(\\.\\d{3})+|\\d+)(,\\d+)?',
  space: `[+-]?(\\d{1,3}(${GROUP_SPACE}\\d{3})+|\\d+)(,\\d+)?`,
  apostrophe: "[+-]?(\\d{1,3}('\\d{3})+|\\d+)(\\.\\d+)?",
};

/** SQL expression that turns a grammar-fitting, trimmed value `v` into canonical text (`1234.5`). */
export function stripExpr(label: NumberLabel, v: string): string {
  switch (label) {
    case 'none':
      return v;
    case 'en':
      return `replace(${v}, ',', '')`;
    case 'eu':
      return `replace(replace(${v}, '.', ''), ',', '.')`;
    case 'space':
      return `replace(regexp_replace(${v}, ${lit(GROUP_SPACE)}, '', 'g'), ',', '.')`;
    case 'apostrophe':
      return `replace(${v}, '''', '')`;
  }
}

export const MACRO_NAMES = [
  'mise_trim',
  'mise_year_ok',
  'mise_num_none',
  'mise_num_en',
  'mise_num_eu',
  'mise_num_space',
  'mise_num_apostrophe',
  'mise_whole',
  'mise_upper',
  'mise_bool',
] as const;
export type MacroName = (typeof MACRO_NAMES)[number];

/** `mise_num_<label>` for a label. */
export function numMacro(label: NumberLabel): MacroName {
  return `mise_num_${label}`;
}

const MACRO_SQL: Record<MacroName, string> = {
  mise_trim: `CREATE OR REPLACE MACRO mise_trim(x) AS regexp_replace(x, ${lit(`^${TRIM_CLASS}+|${TRIM_CLASS}+$`)}, '', 'g');`,
  mise_year_ok: 'CREATE OR REPLACE MACRO mise_year_ok(t) AS CASE WHEN year(t) BETWEEN 1000 AND 9999 THEN t END;',
  mise_num_none: numberMacro('none'),
  mise_num_en: numberMacro('en'),
  mise_num_eu: numberMacro('eu'),
  mise_num_space: numberMacro('space'),
  mise_num_apostrophe: numberMacro('apostrophe'),
  mise_whole:
    "CREATE OR REPLACE MACRO mise_whole(v) AS TRY_CAST(CASE WHEN regexp_full_match(v, '[+-]?\\d+(\\.0+)?') THEN regexp_replace(v, '\\.0+$', '') END AS BIGINT);",
  mise_upper:
    "CREATE OR REPLACE MACRO mise_upper(x) AS array_to_string(list_transform(string_split(mise_trim(x), 'ß'), s -> upper(s)), 'ß');",
  mise_bool:
    "CREATE OR REPLACE MACRO mise_bool(x) AS CASE lower(mise_trim(x)) WHEN 'true' THEN TRUE WHEN 'false' THEN FALSE END;",
};

function numberMacro(label: NumberLabel): string {
  const name = `mise_num_${label}`;
  return `CREATE OR REPLACE MACRO ${name}(x) AS CASE WHEN regexp_full_match(mise_trim(x), ${lit(NUMBER_GRAMMAR[label])}) THEN ${stripExpr(label, 'mise_trim(x)')} END;`;
}

export function macroSql(name: MacroName): string {
  return MACRO_SQL[name];
}

/** Every macro, in dependency order (`mise_trim` first). Installed once per engine session. */
export function allMacrosSql(): string[] {
  return MACRO_NAMES.map((n) => MACRO_SQL[n]);
}

/** The macros a list of steps needs, in `MACRO_NAMES` order (`mise_trim` is always first). */
export function macrosFor(steps: readonly RecipeStep[]): MacroName[] {
  const used = new Set<MacroName>(['mise_trim']);
  for (const s of steps) {
    if (s.op === 'parse_date') used.add('mise_year_ok');
    if (s.op === 'cast') {
      if (s.to === 'date') used.add('mise_year_ok');
      if (s.to === 'boolean') used.add('mise_bool');
      if (s.to === 'integer' || s.to === 'decimal') {
        used.add(numMacro(s.number_format?.label ?? 'none'));
        if (s.to === 'integer') used.add('mise_whole');
      }
    }
    if (s.op === 'standardize_case') used.add('mise_upper');
  }
  return MACRO_NAMES.filter((n) => used.has(n));
}
