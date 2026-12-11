// The M helpers of docs/04 §5.2/§5.3: one helper per recipe.sql macro. Emitted once, at the top of the `let`,
// and only when a step needs them (the same way recipe.sql emits its macros). A unit test pins a hash of each
// block, so a change here fails until the JavaScript mirror and the parity goldens are updated with it.
import { TRIM_CHARS } from '../../contracts/recipe.ts';
import { mCodePointList } from './escape.ts';

export type HelperGroup = 'trim' | 'cellText' | 'number' | 'date';

/** The trim set as an M list of code points, rendered from TRIM_CHARS (never a second hand-typed copy). */
export function mWhiteSpaceList(): string {
  return mCodePointList(TRIM_CHARS.map((c) => c.codePointAt(0) as number));
}

const trim = (): string[] => [
  '    // mise_trim: the 25 Unicode White_Space characters, removed from the start and the end only.',
  `    MiseWhiteSpace = List.Transform(${mWhiteSpaceList()}, Character.FromNumber),`,
  '    MiseTrim = (v as any) as any => if v is text then Text.Trim(v, MiseWhiteSpace) else v,',
];

const cellText = (): string[] => [
  "    // The text Mise's Excel writer gives a typed cell. CSV cells are already text.",
  '    MiseIso = (d as date) as text =>',
  '        Text.PadStart(Text.From(Date.Year(d)), 4, "0") & "-" & Text.PadStart(Text.From(Date.Month(d)), 2, "0")',
  '        & "-" & Text.PadStart(Text.From(Date.Day(d)), 2, "0"),',
  '    MiseCellText = (v as any) as any =>',
  '        if v = null or v is text then v',
  '        else if v is date then MiseIso(v)',
  '        else if v is datetime and DateTime.Time(v) = #time(0, 0, 0) then MiseIso(DateTime.Date(v))',
  '        else if v is logical then (if v then "true" else "false")',
  '        else if v is number and Number.Mod(v, 1) = 0 and Number.Abs(v) < 1000000000000000 then Text.From(v)',
  '        else v,',
];

const number = (): string[] => [
  '    // mise_num_<label>: the strict number grammar, then the canonical text "[-]digits[.digits]", or null. Never repaired.',
  '    MiseIsDigits = (t as text) as logical => t <> "" and Text.Select(t, {"0".."9"}) = t,',
  '    MiseCanon = (s as text, groupChars as text, decimalChar as text) as nullable text =>',
  '        let',
  '            sign = if Text.StartsWith(s, "-") or Text.StartsWith(s, "+") then Text.Start(s, 1) else "",',
  '            parts = Text.Split(Text.Middle(s, Text.Length(sign)), decimalChar),',
  '            groups = if groupChars = "" then {parts{0}} else Text.SplitAny(parts{0}, groupChars),',
  '            frac = if List.Count(parts) = 2 then parts{1} else null,',
  '            intOk = List.AllTrue(List.Transform(groups, MiseIsDigits)) and (List.Count(groups) = 1',
  '                    or (Text.Length(groups{0}) <= 3 and List.AllTrue(List.Transform(List.Skip(groups, 1), (g) => Text.Length(g) = 3)))),',
  '            ok = List.Count(parts) <= 2 and intOk and (frac = null or MiseIsDigits(frac))',
  '        in',
  '            if ok then (if sign = "-" then "-" else "") & Text.Combine(groups) & (if frac = null then "" else "." & frac) else null,',
  '    // No culture: the digits as one integer, divided once by an exact power of ten.',
  '    MisePow10 = {1, 10, 100, 1000, 10000, 100000, 1000000, 10000000, 100000000, 1000000000, 10000000000,',
  '        100000000000, 1000000000000, 10000000000000, 100000000000000, 1000000000000000, 10000000000000000,',
  '        100000000000000000, 1000000000000000000, 10000000000000000000, 100000000000000000000,',
  '        1000000000000000000000, 10000000000000000000000},',
  '    MiseExact = (c as text) as number =>',
  '        let',
  '            neg = Text.StartsWith(c, "-"),',
  '            p = Text.Split(if neg then Text.Middle(c, 1) else c, "."),',
  '            frac = if List.Count(p) = 2 then p{1} else "",',
  '            scale = Text.Length(frac),',
  '            n = Number.FromText(p{0} & frac) / (if scale <= 22 then MisePow10{scale} else Number.Power(10, scale))',
  '        in',
  '            if neg then -n else n,',
  "    // mise_whole's test: no fraction, or a fraction of zeros only.",
  '    MiseWholeText = (c as text) as logical => not Text.Contains(c, ".") or Text.Remove(Text.AfterDelimiter(c, "."), {"0"}) = "",',
  '    MiseNumCell = (v as any, groupChars as text, decimalChar as text) as nullable record =>',
  '        if v = null then null',
  '        else if v is number then',
  '            (if decimalChar = "," and Number.Mod(v, 1) <> 0 then null else [n = v, whole = Number.Mod(v, 1) = 0])',
  '        else if v is text then',
  '            (let c = MiseCanon(MiseTrim(v), groupChars, decimalChar) in if c = null then null else [n = MiseExact(c), whole = MiseWholeText(c)])',
  '        else null,',
  '    // cast: whole number only if every value in THIS file is whole, else decimal. Decided at every refresh, like Mise.',
  '    MiseCast = (t as table, col as text, groupChars as text, decimalChar as text, toInteger as logical) as table =>',
  '        let',
  '            cells = List.Buffer(List.RemoveNulls(List.Transform(Table.Column(t, col), (v) => MiseNumCell(v, groupChars, decimalChar)))),',
  '            colType = if toInteger and List.AllTrue(List.Transform(cells, (c) => c[whole])) then Int64.Type else type number',
  '        in',
  '            Table.TransformColumns(t, {{col, (v) => let c = MiseNumCell(v, groupChars, decimalChar) in if c = null then null else c[n], colType}}),',
];

const date = (): string[] => [
  '    // parse_date: strptime for %d %m %Y %b %B, literals and space. Year: exactly 4 digits, 1000 or later.',
  '    MiseRun = (s as text, pos as number, chars as text) as text =>',
  '        Text.Combine(List.FirstN(Text.ToList(Text.Middle(s, pos)), (ch) => Text.Contains(chars, ch))),',
  '    MiseMonths = {"jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"},',
  '    MiseMonthNames = {"january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"},',
  '    MiseDateWith = (s as text, tokens as list) as nullable date =>',
  '        let',
  '            r = List.Accumulate(tokens, [pos = 0, d = null, m = null, y = null, ok = true], (st, tok) =>',
  '                if not st[ok] then st else',
  '                let',
  '                    digits = MiseRun(s, st[pos], "0123456789"),',
  '                    nd = Text.Length(digits),',
  '                    word = Text.Lower(MiseRun(s, st[pos], "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ")),',
  '                    gap = MiseRun(s, st[pos], " #(tab)#(lf)#(000B)#(000C)#(cr)")',
  '                in',
  '                    if tok = "%d" then (if nd >= 1 and nd <= 2 then st & [pos = st[pos] + nd, d = Number.FromText(digits)] else st & [ok = false])',
  '                    else if tok = "%m" then (if nd >= 1 and nd <= 2 then st & [pos = st[pos] + nd, m = Number.FromText(digits)] else st & [ok = false])',
  '                    else if tok = "%Y" then (if nd = 4 and Number.FromText(digits) >= 1000 then st & [pos = st[pos] + 4, y = Number.FromText(digits)] else st & [ok = false])',
  '                    else if tok = "%b" then (if List.Contains(MiseMonths, word) then st & [pos = st[pos] + Text.Length(word), m = List.PositionOf(MiseMonths, word) + 1] else st & [ok = false])',
  '                    else if tok = "%B" then (if List.Contains(MiseMonthNames, word) then st & [pos = st[pos] + Text.Length(word), m = List.PositionOf(MiseMonthNames, word) + 1] else st & [ok = false])',
  '                    else if tok = " " then (if gap <> "" then st & [pos = st[pos] + Text.Length(gap)] else st & [ok = false])',
  '                    else (if Text.Middle(s, st[pos], Text.Length(tok)) = tok then st & [pos = st[pos] + Text.Length(tok)] else st & [ok = false]))',
  '        in',
  '            if r[ok] and r[pos] = Text.Length(s) then (try #date(r[y], r[m], r[d]) otherwise null) else null,',
  '    MiseDate = (v as any, formats as list) as nullable date =>',
  '        let s = MiseCellText(v) in',
  '        if s is text then List.First(List.RemoveNulls(List.Transform(formats, (f) => MiseDateWith(MiseTrim(s), f))), null) else null,',
];

const BLOCKS: Record<HelperGroup, () => string[]> = { trim, cellText, number, date };
/** Emission order, fixed. */
export const HELPER_ORDER: readonly HelperGroup[] = ['trim', 'cellText', 'number', 'date'];

/** The helper lines for the needed groups, in a fixed order. */
export function helperLines(needed: ReadonlySet<HelperGroup>): string[] {
  return HELPER_ORDER.filter((g) => needed.has(g)).flatMap((g) => BLOCKS[g]());
}
