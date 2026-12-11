// Power Query M emitter: one `let ... in` query that replays a Cleaning Recipe (docs/04 §5, D13, D14, ADR 0007).
// Pure and deterministic: the same recipe and options give byte-identical text. It reads only the steps and
// TRIM_CHARS, never the file, the device locale or a clock. Ops that have no SQL compile rule yet throw (§5.5 row 10).
import type { NumberFormat, Recipe, RecipeStep, RecipeStepOf } from '../../contracts/recipe.ts';
import { GenError } from '../errors.ts';
import { mComment, mId, mNumber, mText, mTextList } from './escape.ts';
import { type HelperGroup, helperLines } from './helpers.ts';

export interface EmitMOptions {
  /** File name shown in the `FilePath` parameter (the user changes it). Default: `<recipe name>.<csv|xlsx>`. */
  fileName?: string;
  /** Columns that held `ß` or `ẞ` in the profiled file (docs/04 §5.5 row 4): their upper-case step gets a note. */
  sharpSColumns?: readonly string[];
}

/** Windows code pages for `Csv.Document`'s `Encoding` (fixed table; anything else throws). */
const CODE_PAGES: Record<string, number> = {
  'utf-8': 65001,
  utf8: 65001,
  'utf-16le': 1200,
  'utf-16be': 1201,
  'windows-1252': 1252,
  'windows-1258': 1258,
  'iso-8859-1': 28591,
  latin1: 28591,
};

export function codePage(encoding: string): number {
  const cp = CODE_PAGES[encoding.trim().toLowerCase()];
  if (cp === undefined)
    throw new GenError('UNSUPPORTED_SOURCE', `No Power Query code page for encoding "${encoding}"`);
  return cp;
}

/** `groupChars` and `decimalChar` M literals per number format (docs/04 §5.2 "cast"). */
export function numberFormatLiterals(f: NumberFormat): { group: string; decimal: string } {
  switch (f.label) {
    case 'none':
      return { group: '""', decimal: '"."' };
    case 'en':
      return { group: '","', decimal: '"."' };
    case 'eu':
      return { group: '"."', decimal: '","' };
    case 'space':
      return { group: '" #(00A0)#(202F)"', decimal: '","' };
    case 'apostrophe':
      return { group: '"\'"', decimal: '"."' };
  }
}

const FORMAT_EXAMPLE: Record<NumberFormat['label'], string> = {
  none: '1234.5',
  en: '1,234.5',
  eu: '1.234,5',
  space: '1 234,5',
  apostrophe: "1'234.5",
};

/**
 * A strptime format (the subset zod allows) as the token list `MiseDateWith` reads: `%d %m %Y %b %B`, one `" "` per
 * run of spaces, and runs of other literal characters. Anything else throws.
 */
export function dateTokens(format: string): string[] {
  const tokens: string[] = [];
  let lit = '';
  const flush = () => {
    if (lit) tokens.push(lit);
    lit = '';
  };
  for (let i = 0; i < format.length; i++) {
    const ch = format[i] as string;
    if (ch === '%') {
      const t = format[i + 1];
      if (t === undefined || !'dmYbB'.includes(t))
        throw new GenError('UNSUPPORTED_STEP', `Date format token %${t ?? ''} has no M template`);
      flush();
      tokens.push(`%${t}`);
      i++;
    } else if (ch === ' ') {
      flush();
      if (tokens[tokens.length - 1] !== ' ') tokens.push(' ');
    } else lit += ch;
  }
  flush();
  return tokens;
}

function stepLabel(step: RecipeStep): string {
  switch (step.op) {
    case 'trim':
      return 'Trim';
    case 'nullify_tokens':
      return 'Nullify Tokens';
    case 'standardize_case':
      return step.columns.length === 1 ? `Upper ${step.columns[0]}` : 'Upper Case';
    case 'parse_date':
      return `Parse ${step.column}`;
    case 'cast':
      return `Cast ${step.column}`;
    case 'dedupe':
      return 'Remove Duplicates';
    case 'fill':
      return `Fill Median ${step.column}`;
    case 'flag_outliers':
      return `Flag Outliers ${step.column}`;
    case 'cap_outliers':
      return `Cap Outliers ${step.column}`;
    case 'rename':
      return 'Rename Columns';
    case 'remove_columns':
      return 'Remove Columns';
    case 'remove_null_rows':
      return 'Remove Null Rows';
  }
}

function helpersFor(step: RecipeStep): HelperGroup[] {
  switch (step.op) {
    case 'trim':
    case 'nullify_tokens':
    case 'standardize_case':
      return ['trim', 'cellText'];
    case 'parse_date':
      return ['trim', 'cellText', 'date'];
    case 'cast':
      return ['trim', 'number'];
    default:
      return [];
  }
}

function unsupported(step: RecipeStep, what: string): never {
  throw new GenError(
    'UNSUPPORTED_STEP',
    `Step ${step.id} (${what}) has no SQL and M pair yet, so neither emitter ships it (docs/04 §5.5 row 10)`,
    step.id,
  );
}

/** Refuse what §5.5 row 10 refuses, before any text is built. */
function checkSupported(step: RecipeStep): void {
  if (step.op === 'remove_null_rows') unsupported(step, 'remove_null_rows');
  if (step.op === 'fill' && step.method !== 'median') unsupported(step, `fill ${step.method}`);
  if (step.op === 'cast' && step.to !== 'integer' && step.to !== 'decimal')
    unsupported(step, `cast to ${step.to}`);
}

const DATE_ORDER_WORD = { dmy: 'day first', mdy: 'month first' } as const;

function parseDateComment(step: RecipeStepOf<'parse_date'>): string[] {
  const o = step.day_month_order;
  if (o.value === 'none') return [];
  const why =
    o.source === 'user'
      ? 'You chose this in Mise'
      : 'Mise found dates in this column that only work ' + DATE_ORDER_WORD[o.value];
  return [
    `    // Dates in ${mComment(step.column)} are read ${DATE_ORDER_WORD[o.value]}. ${why} (day_month_order: ${o.value}, source: ${o.source}).`,
  ];
}

/** `{{"a", each f}, ...}` built at refresh time over a column list. */
const perColumn = (cols: string, body: string) => `List.Transform(${cols}, (c) => {c, ${body}})`;

interface Ctx {
  prev: string;
  numeric: Set<string>;
  lines: string[];
  sharpS: ReadonlySet<string>;
}

function needNumeric(ctx: Ctx, step: RecipeStep, column: string): void {
  if (!ctx.numeric.has(column))
    throw new GenError(
      'UNSUPPORTED_STEP',
      `Step ${step.id} needs a numeric column; "${column}" has no earlier cast, fill or cap step`,
      step.id,
    );
}

/** Fences for flag/cap: recomputed at refresh on the previous step's rows, or the pinned literals. */
function fenceLines(ctx: Ctx, step: RecipeStepOf<'flag_outliers' | 'cap_outliers'>) {
  const v = mId(`${step.id} Vals`);
  const q = mId(`${step.id} Q`);
  const lo = mId(`${step.id} Lo`);
  const hi = mId(`${step.id} Hi`);
  const col = mText(step.column);
  if (step.pinned) {
    ctx.lines.push(
      `    // ${mComment(step.column)}: fences pinned in Mise (recompute: false).`,
      `    ${lo} = ${mNumber(step.pinned.lo)},`,
      `    ${hi} = ${mNumber(step.pinned.hi)},`,
    );
  } else {
    const k = mNumber(step.k);
    ctx.lines.push(
      `    // Outlier fences on the same rows as recipe.sql: after the previous step, nulls removed, PERCENTILE.INC = DuckDB quantile_cont.`,
      `    ${v} = List.RemoveNulls(Table.Column(${ctx.prev}, ${col})),`,
      `    ${q} = if List.IsEmpty(${v}) then {null, null}`,
      `        else List.Percentile(${v}, {0.25, 0.75}, [PercentileMode = PercentileMode.ExcelInc]),`,
      `    ${lo} = ${q}{0} - ${k} * (${q}{1} - ${q}{0}),`,
      `    ${hi} = ${q}{1} + ${k} * (${q}{1} - ${q}{0}),`,
    );
  }
  return { lo, hi };
}

function emitStep(ctx: Ctx, step: RecipeStep): void {
  const name = mId(`${step.id} ${stepLabel(step)}`);
  const prev = ctx.prev;
  const out = ctx.lines;
  switch (step.op) {
    case 'trim':
      out.push(
        `    ${name} = Table.TransformColumns(${prev},`,
        `        ${perColumn(mTextList(step.columns), 'each MiseTrim(MiseCellText(_))')}),`,
      );
      break;
    case 'nullify_tokens': {
      const cols =
        step.columns[0] === '*' && step.columns.length === 1
          ? `Table.ColumnNames(${prev})`
          : mTextList(step.columns);
      out.push(
        `    ${name} = Table.TransformColumns(${prev},`,
        `        ${perColumn(cols, `each let t = MiseCellText(_) in if t is text and List.Contains(${mTextList(step.tokens)}, MiseTrim(t)) then null else _`)}),`,
      );
      break;
    }
    case 'standardize_case': {
      for (const c of step.columns)
        if (ctx.sharpS.has(c))
          out.push(
            `    // Note: ${mComment(c)} holds ß or ẞ. Upper case of ß may differ between Mise and Power Query: check it after refresh.`,
          );
      out.push(
        `    ${name} = Table.TransformColumns(${prev},`,
        `        ${perColumn(mTextList(step.columns), 'each let t = MiseCellText(_) in if t is text then Text.Upper(MiseTrim(t), "en-US") else _')}),`,
      );
      break;
    }
    case 'parse_date': {
      const formats = `{${step.formats.map((f) => mTextList(dateTokens(f))).join(', ')}}`;
      out.push(
        ...parseDateComment(step),
        `    ${name} = Table.TransformColumns(${prev},`,
        `        {{${mText(step.column)}, each MiseDate(_, ${formats}), type date}}),`,
      );
      ctx.numeric.delete(step.column);
      break;
    }
    case 'cast': {
      const f = step.number_format as NumberFormat;
      const lit = numberFormatLiterals(f);
      const toInteger = step.to === 'integer';
      const col = mComment(step.column);
      if (toInteger)
        out.push(
          `    // ${col}: whole numbers if every value in this file is whole; otherwise decimals, never rounded.`,
        );
      if (f.label !== 'none' || !toInteger)
        out.push(
          `    // ${col}: number format ${f.label} (${FORMAT_EXAMPLE[f.label]}), read without any culture setting.`,
        );
      if (step.precision !== undefined && step.precision > 15)
        out.push(
          `    // Warning: ${col} has up to ${step.precision} significant digits. Power Query reads numbers as doubles (about 15 digits), so the last digits can differ from Mise.`,
        );
      out.push(
        `    ${name} = MiseCast(${prev}, ${mText(step.column)}, ${lit.group}, ${lit.decimal}, ${toInteger ? 'true' : 'false'}),`,
      );
      ctx.numeric.add(step.column);
      break;
    }
    case 'dedupe':
      out.push(
        step.columns === null
          ? `    ${name} = Table.Distinct(Table.Buffer(${prev})),`
          : `    ${name} = Table.Distinct(Table.Buffer(${prev}), ${mTextList(step.columns)}),`,
      );
      break;
    case 'fill': {
      needNumeric(ctx, step, step.column);
      const v = mId(`${step.id} Vals`);
      const med = mId(`${step.id} Median`);
      out.push(
        `    // Median of the non-missing values (PERCENTILE.INC at 0.5 = DuckDB quantile_cont). The column becomes a decimal number.`,
        `    ${v} = List.RemoveNulls(Table.Column(${prev}, ${mText(step.column)})),`,
        `    ${med} = if List.IsEmpty(${v}) then null else List.Percentile(${v}, 0.5, [PercentileMode = PercentileMode.ExcelInc]),`,
        `    ${name} = Table.TransformColumns(${prev}, {{${mText(step.column)}, each if _ = null then ${med} else _, type number}}),`,
      );
      break;
    }
    case 'flag_outliers': {
      needNumeric(ctx, step, step.column);
      const { lo, hi } = fenceLines(ctx, step);
      const field = `[${mId(step.column)}]`;
      out.push(
        `    ${name} = Table.AddColumn(${prev}, ${mText(`is_outlier_${step.column}`)},`,
        `        each if ${field} = null or ${lo} = null then null else ${field} < ${lo} or ${field} > ${hi}, type logical),`,
      );
      break;
    }
    case 'cap_outliers': {
      needNumeric(ctx, step, step.column);
      const { lo, hi } = fenceLines(ctx, step);
      out.push(
        `    ${name} = Table.TransformColumns(${prev},`,
        `        {{${mText(step.column)}, each if _ = null then null else List.Min({List.Max({_, ${lo}}), ${hi}}), type number}}),`,
      );
      break;
    }
    case 'rename': {
      const pairs = step.renames.map((r) => `{${mText(r.from)}, ${mText(r.to)}}`).join(', ');
      out.push(`    ${name} = Table.RenameColumns(${prev}, {${pairs}}),`);
      const was = new Set(ctx.numeric);
      for (const r of step.renames) ctx.numeric.delete(r.from);
      for (const r of step.renames) if (was.has(r.from)) ctx.numeric.add(r.to);
      break;
    }
    case 'remove_columns':
      out.push(`    ${name} = Table.RemoveColumns(${prev}, ${mTextList(step.columns)}),`);
      for (const c of step.columns) ctx.numeric.delete(c);
      break;
    case 'remove_null_rows':
      unsupported(step, 'remove_null_rows');
  }
  if (step.op === 'fill' || step.op === 'cap_outliers') ctx.numeric.add(step.column);
  ctx.prev = name;
}

function sourceLines(recipe: Recipe): { lines: string[]; last: string } {
  const s = recipe.source;
  const lines: string[] = ['    // ---- Source ----'];
  if (s.kind === 'csv') {
    if (s.delimiter === null)
      throw new GenError('UNSUPPORTED_SOURCE', 'A csv source needs a delimiter');
    lines.push(
      `    Source = Csv.Document(File.Contents(FilePath), [Delimiter = ${mText(s.delimiter)}, Encoding = ${codePage(s.encoding)}, QuoteStyle = QuoteStyle.Csv]),`,
    );
  } else {
    if (s.sheet === null) throw new GenError('UNSUPPORTED_SOURCE', 'An xlsx source needs a sheet');
    lines.push(
      `    Source = Excel.Workbook(File.Contents(FilePath), null, true){[Item = ${mText(s.sheet)}, Kind = "Sheet"]}[Data],`,
    );
  }
  let prev = 'Source';
  if (s.header_row > 1) {
    lines.push(`    ${mId('Skipped Rows')} = Table.Skip(Source, ${s.header_row - 1}),`);
    prev = mId('Skipped Rows');
  }
  const promoted = mId('Promoted Headers');
  lines.push(`    ${promoted} = Table.PromoteHeaders(${prev}, [PromoteAllScalars = true]),`);
  const map = new Map((s.column_map ?? []).map((m) => [m.expected, m.actual]));
  const names = s.expected_columns.map((c) => map.get(c.name) ?? c.name);
  const check = mId('Check Columns');
  lines.push(
    "    // Like Mise's replay: stop with a clear message if a recipe column is missing from this file.",
    `    ${check} = let missing = List.Difference(${mTextList(names)},`,
    `            Table.ColumnNames(${promoted})) in`,
    `        if List.IsEmpty(missing) then ${promoted}`,
    `        else error Error.Record("Mise", "These recipe columns are missing from the file: " & Text.Combine(missing, ", ")),`,
  );
  prev = check;
  const renames = (s.column_map ?? []).filter((m) => m.actual !== m.expected);
  if (renames.length > 0) {
    const mapped = mId('Map Columns');
    lines.push(
      "    // The rename mapping you chose in Mise: this file's names become the recipe's names.",
      `    ${mapped} = Table.RenameColumns(${prev}, {${renames.map((m) => `{${mText(m.actual)}, ${mText(m.expected)}}`).join(', ')}}),`,
    );
    prev = mapped;
  }
  const empty = mId('Empty To Null');
  lines.push(
    '    // Mise reads an empty field as empty (null); Csv.Document reads it as "". Make them the same.',
    `    ${empty} = Table.TransformColumns(${prev},`,
    `        List.Transform(Table.ColumnNames(${prev}), (c) => {c, each if _ = "" then null else _})),`,
  );
  return { lines, last: empty };
}

function defaultFileName(recipe: Recipe): string {
  const base =
    recipe.name
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64) || 'data';
  return `${base}.${recipe.source.kind}`;
}

/** `powerbi/recipe.pq` for a recipe. Throws `GenError` for an op or source with no template. */
export function emitRecipeM(recipe: Recipe, options: EmitMOptions = {}): string {
  recipe.steps.forEach(checkSupported);
  const needed = new Set<HelperGroup>(recipe.steps.flatMap(helpersFor));
  const fileName = options.fileName ?? defaultFileName(recipe);
  const src = sourceLines(recipe);
  const ctx: Ctx = {
    prev: src.last,
    numeric: new Set(),
    lines: [],
    sharpS: new Set(options.sharpSColumns ?? []),
  };
  for (const step of recipe.steps) emitStep(ctx, step);

  const lines = [
    `// Mise recipe "${mComment(recipe.name)}" (mise_recipe ${recipe.mise_recipe}). Generated by Mise from your recipe, not by AI.`,
    '// Power Query > New Source > Blank Query > Advanced Editor: paste, then set FilePath.',
    'let',
    `    FilePath = ${mText(`C:\\data\\${fileName}`)},`,
    '',
  ];
  if (needed.size > 0)
    lines.push(
      '    // ---- Mise helpers: the same rules as the macros at the top of recipe.sql ----',
      ...helperLines(needed),
      '',
    );
  lines.push(...src.lines);
  if (ctx.lines.length > 0)
    lines.push(
      '',
      '    // ---- Recipe steps (one per recipe step, same ids as recipe.sql) ----',
      ...ctx.lines,
    );
  // The last binding of a `let` has no trailing comma.
  const lastIdx = lines.length - 1;
  lines[lastIdx] = (lines[lastIdx] as string).replace(/,$/, '');
  lines.push('in', `    ${ctx.prev}`, '');
  return lines.join('\n');
}
