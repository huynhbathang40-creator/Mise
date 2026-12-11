# 0007: Recipe contract: confirmed date order, number format, casts and trim

Status: proposed
Date: 2026-12-11

## Context
A Cleaning Recipe is data that two emitters turn into code: DuckDB SQL in the app and Power Query M in
the Starter Kit (docs/02). Interview 03 replayed interview 02's recipe and found four places where the
two can disagree: decimals turned into whole numbers (DuckDB rounds "2.5" to 3, M truncates to 2),
thousands separators (DuckDB reads "1,234" as missing, M as 1234), trim (`Text.Trim` removes more
kinds of whitespace than DuckDB's `trim`), and month names. Interview 02 also read `05/11/2026` as day
first without asking.

D13 requires ambiguous dates to be detected during profiling, the day/month order to be confirmed by
the user, recorded in the recipe, and replayed in SQL and M without guessing again. D14 requires SQL
and M to give identical results: a numeric column stays DECIMAL unless every non-missing value is
whole; thousands separators are stripped according to the detected locale, the same way in both, with
the locale recorded in the recipe; trim removes leading and trailing whitespace only, with the same
character set in both; parity is proven by golden tests that run one fixture through both. No recipe
has shipped yet, so `mise_recipe: 1` can still be defined to include these fields without a migration.
ux-designer-applehig proposed field names for the date step (docs/ux/01-date-order-confirmation.md);
data-profiling-engineer is specifying detection, the trim set and the number grammar in docs/02.

## Decision
We will make every step self-contained: an emitter reads only the step (and the trim set of the recipe
version), never the file, the device locale or a global setting. That is what keeps the SQL and M
emitters pure (ADR 0001) and lets replay run without guessing. The zod schema lives in
`src/contracts/recipe.ts`; unknown fields and unknown ops are rejected. We adopt the field names that
data-profiling-engineer specified and measured in docs/02 ("Ambiguous dates", "Numbers", "Trim"), with
the two changes stated below.

We will record the date order on the `parse_date` step as
`{"op": "parse_date", "column", "formats": [...], "day_month_order": {"value": "dmy" | "mdy" | "none", "source": "user" | "evidence" | "none_needed", "evidence": {counts}}}`.
`formats` is the ordered list of strptime patterns to try. The schema rejects a numeric day/month
pattern without a `dmy` or `mdy` value, a value that disagrees with the patterns, and a list holding a
pattern and its day/month swap. `source` is `evidence` when a value in the profiled file proves the
order, `user` only after the user answers, and `none_needed` when no numeric date was seen; there is no
"guess" value, and `evidence` holds counts, never values. Change one: a column the user chose to keep
as text (option C in docs/ux/01) gets no `parse_date` step; its `expected_columns` entry records
`"type": "text", "keep_as_text": true` so replay does not ask again. This keeps `"none"` meaning only
"no numeric date seen". The engine refuses to run a recipe that would need an unrecorded order
(`NEEDS_DATE_ORDER`, ADR 0002); on replay, data that contradicts the saved order stops the run with a
question and is never resolved silently. Month-name patterns use English names in v1; their case
handling must be the same in both emitters, and a lowercase-month parity golden decides it.

We will record the number format on each `cast` step as
`"number_format": {"label", "decimal", "group", "source"}`, and those are the only values the emitters
read. Both emitters apply the same strict grammar from docs/02: a value that does not fit becomes
missing and is counted, never repaired; otherwise they delete the group character, turn the decimal
character into `.`, and parse culture-free. M never passes a culture argument for these columns,
because culture rules are not ours to pin. A replay that finds values outside the stored grammar
reports them, and a file whose format differs stops for confirmation. Whether ambiguous number formats
get the same confirm screen as dates is an open owner question in docs/02; the `source: "user"` value
allows it either way.

We will use logical types in the recipe (`"integer"`, `"decimal"`, `"date"`, `"text"`, `"boolean"`),
never engine type names, in `cast.to` and in `expected_columns[].type`. `"decimal"` maps to DuckDB
`DECIMAL(p,s)` as docs/02 measures it (scale = the most fractional digits present, so nothing is
rounded) and to M `type number`; `precision` and `scale` on the step are measured values, re-measured on
every run and only ever widened. Change two: the whole-number rule (D14a) is evaluated on every file,
not only when the recipe is recorded. A step with `"to": "integer"` means "`BIGINT` in SQL and
`Int64.Type` in M if every non-missing value in this file is whole, otherwise keep it decimal and
report it". Both emitters implement that same branch, so next month's `2.5` is kept as `2.5` on both
sides instead of being rounded by one and truncated by the other.

We will define trim as removing a fixed character set from the start and the end of a value only,
never inside it. The set is part of `mise_recipe: 1`: the 25 Unicode `White_Space` code points listed
in docs/02, exported as `TRIM_CHARS` from `src/contracts/recipe.ts`. Both emitters render it
explicitly, as the `mise_trim` macro at the top of `recipe.sql` and as a `MiseTrim` function in M that
passes the same list to `Text.Trim`; neither relies on its platform's default trim. Changing the set
changes what old recipes do, so it requires a new `mise_recipe` version and a migration.

We will prove all of this with parity goldens in `tests/golden/parity/`: each fixture runs through the
SQL emitter in DuckDB and, by the owner's manual check, through the M emitter in Power Query, and the
outputs must match cell for cell. In CI the M text is compared to its golden file. Fixtures cover
`05/11/2026` under both orders, a contradicting value on replay, `1,234.5` as `en`, `1.234,5` as `eu`,
`1,2,3`, an integer cast whose next file holds `2.5`, leading zeros, padding with tab, NBSP and inner
spaces, and lowercase month names.

## Consequences
SQL and M agree by construction on the cases interview 03 found, and every remaining difference shows
up as a failing golden instead of a surprise in Power BI. Replay never guesses: the recipe holds every
answer, and a file that disagrees stops for a question. Self-contained steps make recipes a little
longer, since the number format repeats on each `cast`; that is the price of pure emitters.

Evaluating the integer rule per file means a column can change type between months. Sums and averages
in DAX are unaffected and the app reports the change, but a user who built a relationship on that
column in Power BI would see a type change; that is still better than silent rounding. `DECIMAL(p,s)`
in SQL against a double in M matches only up to about 15 significant digits; docs/02 asks the M
emitter to flag larger precision, and bi-expert verifies the limit (BI1). Reading DuckDB `DECIMAL`
through Arrow in JavaScript gives the unscaled integer, so the engine must cast to `VARCHAR` or
`DOUBLE` before a number reaches the UI (docs/02).

Two-digit years, times, Vietnamese month names and case-insensitive missing tokens are out of v1 and
stay open in docs/02.

Follow-ups: data-profiling-engineer updates the example recipe in docs/02 ("Cleaning Recipe", which
still shows `"to": "double"`, a single `format` and the old `decimal` field), documents the per-file
integer rule and `keep_as_text`, and implements the schema and goldens (DP1, Phase B); bi-expert
implements the M side, including the integer branch and `MiseTrim`, and verifies `Text.Trim` with a
character list (BI1); ux-designer-applehig renames `day_order`/`confirmed_by` in docs/ux/01 to
`day_month_order.value`/`.source`; qa-engineer adds the parity goldens to the test plan (QA1).

## Alternatives considered
Storing a locale tag such as `vi-VN` and letting each side parse with it was rejected because DuckDB
has no culture-aware number parsing and M's culture rules are not ours to pin. Re-detecting the date
order or the separators on every replay was rejected by D13 and D14. Casting to integer only when the
first file was whole, and rounding later files, was rejected by D14(a). `DOUBLE` for every decimal column was
considered for its exact match with M's `type number`, and rejected in favour of docs/02's measured
`DECIMAL(p,s)`, which keeps sums exact and, because it is re-measured and only widened on each run,
never rounds or overflows on replay. Storing a single file-level number format was rejected because a
file can mix formats across columns. Relying on each platform's
default trim was rejected because the sets differ, which is the bug interview 03 found.
