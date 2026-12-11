# M and DAX functions still to verify (NOT FETCHED)

Status: **NOT FETCHED.** On 2026-12-11 `learn.microsoft.com` did not resolve from the meta-agent's session, and
the MicrosoftDocs GitHub repositories were not enabled for it. Nothing below is taken from the official pages.
Do not ship an emitter that depends on an item here until you (BI1) have read the page and replaced the
question with the documented answer, the retrieval date and an example output.

| Question Mise needs answered | Why it matters | Official page |
|---|---|---|
| `Date.FromText`: the options record fields (`Format`, `Culture`), how a custom `Format` is written (`dd/MM/yyyy`?), whether single-digit day/month parse with `dd`, and what an unparseable value does (error, so wrap in `try ... otherwise null`?) | D13: the recipe's `formats` list must map 1:1, in order, to M, with no culture shortcut picking the day/month order | https://learn.microsoft.com/en-us/powerquery-m/date-fromtext |
| `Int64.From(value, culture, roundingMode)`: the default `RoundingMode` for `2.5` (DuckDB `BIGINT` cast gives 3) and whether text input is read with the current culture when `culture` is omitted | D14(a): integer casts only behind the every-value-is-whole check; any rounding default must never be reached | https://learn.microsoft.com/en-us/powerquery-m/int64-from |
| `Number.From(value, culture)`: text parsing with and without `culture`; is `"1234.5"` culture-free when `culture` is `"en-US"` or omitted on a vi-VN machine? | D14(b): after stripping by `number_format`, the canonical text must parse the same on every machine | https://learn.microsoft.com/en-us/powerquery-m/number-from |
| `Text.Trim(text, optional trim)`: can `trim` be a **list of characters**, and which characters does the default remove? | D14(c), ADR 0007: `MiseTrim` passes the 25 `White_Space` code points explicitly | https://learn.microsoft.com/en-us/powerquery-m/text-trim |
| Power BI fixed decimal (4 decimals) and `type number` precision (about 15 significant digits) | ADR 0007: the M emitter flags `DECIMAL(p,s)` with `p > 15` | https://learn.microsoft.com/en-us/power-bi/connect-data/desktop-data-types |
| DAX `TOTALMTD(<expression>, <dates>[, <filter>])`: needs a marked date table with contiguous dates? | Starter Kit month-to-date measure | https://learn.microsoft.com/en-us/dax/totalmtd-function-dax |
| DAX `DISTINCTCOUNT(<column>)`: does it count BLANK as a value? | Starter Kit distinct-customer measure; compare with DuckDB `count(DISTINCT c)`, which ignores NULL | https://learn.microsoft.com/en-us/dax/distinctcount-function-dax |

When an answer is verified, move it into `power-query-m-reference.md` or `dax-reference.md` with the source
link and retrieval date, delete its row here, and tell the Orchestrator so the meta-agent updates the
`power-query-m` and `dax-measures` skills.
