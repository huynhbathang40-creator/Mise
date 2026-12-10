# Intl number and date formatting (for EN/VI insights)

Sources (retrieved 2026-12-10):
- MDN, Intl.NumberFormat() constructor:
  https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat/NumberFormat
  (page last modified 2026-11-13)
- MDN, Intl.DateTimeFormat: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DateTimeFormat

## Rule for Mise
Numbers in insights are **formatted by code with Intl**, never written by the model. The model
sees placeholders (`{total_revenue}`) and returns them unchanged; code substitutes the formatted
strings afterwards. That's why the same sentence is correct in `en-US` and `vi-VN`.

## Constructor
`new Intl.NumberFormat(locales, options)`. Locales: a BCP 47 tag (`'vi-VN'`, `'en-US'`), an
`Intl.Locale`, or an array. Unsupported/undefined → runtime default (so always pass one).

## Options that matter
- `style`: `"decimal"` (default) | `"currency"` (needs `currency`, ISO 4217, e.g. `"VND"`, no default)
  | `"percent"` (multiplies by 100) | `"unit"` (needs `unit`).
- `currencyDisplay`: `"symbol"` (default, e.g. ₫) | `"narrowSymbol"` | `"code"` | `"name"`.
- `currencySign: "accounting"` wraps negatives in parentheses in many locales.
- Fraction digits: plain default max **3**; currency default = ISO 4217 minor units
  (**VND has 0**, USD 2); percent default max **0**. Set `maximumFractionDigits` explicitly.
- Significant digits (`minimum/maximumSignificantDigits`, 1–21) override fraction digits when
  `roundingPriority` is `"auto"`.
- `roundingMode` default **`"halfExpand"`** (ties away from 0). DuckDB `round()` also rounds half
  away from zero, so "Show your work" SQL and the displayed number agree. `"halfEven"` is available.
- `notation: "compact"` → "1.2M" / "1,2 Tr" style; default compact rounding is max 2 significant digits.
  `compactDisplay: "short" | "long"`.
- `useGrouping`: default `"auto"` (`"min2"` with compact). `signDisplay: "exceptZero"` gives
  "+3.4%" / "-3.4%" / "0%" for period changes (ICU uses an ASCII hyphen-minus in en-US and vi-VN).
- Options override Unicode extension keys (e.g. `-u-nu-`).

## Observed output (Node 22 full ICU, checked by examples/02; Chromium gives the same)
| Value | en-US | vi-VN |
|---|---|---|
| 1234567.891 decimal | 1,234,567.891 | 1.234.567,891 |
| 2690000 VND currency | ₫2,690,000 | 2.690.000 ₫ |
| 0.125 percent, 1 dp | 12.5% | 12,5% |
| +0.034 percent, signDisplay exceptZero | +3.4% | +3,4% |
| 2690000 compact | 2.7M | 2,7 Tr |
| Nov 2026, `{month:'long', year:'numeric', timeZone:'UTC'}` | November 2026 | tháng 11 năm 2026 |

ICU puts a no-break space (U+00A0) between `2.690.000` and `₫`: compare with that, or normalise
before comparing in tests.

Vietnamese uses `.` for thousands and `,` for decimals: a sentence must never mix a
code-formatted number with a model-written one.

## Dates
`new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeZone: 'Asia/Ho_Chi_Minh' })`. Always pass
`timeZone` (Chromium may report the alias `Asia/Saigon`). Month names: `{ month: 'long' }` →
"tháng 11" in vi-VN. For a data period ("Nov 2026") format the **first day of the month in UTC**
with `timeZone: 'UTC'` to avoid off-by-one-month at midnight boundaries.

## Plurals
English needs "1 row / 2 rows": use `Intl.PluralRules('en-US').select(n)` → `one`/`other`.
Vietnamese has no plural inflection (`select()` → `other` always), so templates need only one form.
