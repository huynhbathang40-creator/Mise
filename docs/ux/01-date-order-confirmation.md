# Flow 1: Confirm the day/month order of ambiguous dates (D13)

Task UX1, part 1. Answers interview 02 ("design the step where the user confirms the day/month order").

## What the person is trying to do

They tapped **Auto-Clean** to get a clean file. They did not ask a question about dates, and most people have never
thought of `05/11/2026` as two possible dates. So the step must:

1. appear **only when it is truly needed** (never "just in case"),
2. show **their own dates** and **what each reading would give**, in words (month names), so nobody has to decode `dd/MM`,
3. take **one tap plus Continue**, and be easy to change later,
4. never guess silently, now or on next month's replay (D13).

## When it appears

Detection happens during **profiling** (the engine, Linh's area), not at the Auto-Clean tap, so the Health Score screen
can already say "Needs your answer". Rules this UX relies on (to be fixed by the engine spec and ADR 0007; flagged in the handoff):

| Case | Example | What the user sees |
|---|---|---|
| **Ambiguous column**: at least one text value fits `nn/nn/yyyy` (also `-` or `.` separators) with both parts 1 to 12 and different from each other, **and no value in the column proves the order** | `05/11/2026` alone | The question (this spec) |
| **Proven by the data**: some value has a first part above 12 (`25/11/2026`: day first) or a second part above 12 (`11/25/2026`: month first) and no value contradicts it | `05/11/2026` plus `25/11/2026` | **No question.** The order is recorded as `day_month_order.source: "evidence"`. The Preview shows one line "Dates read as day/month, because `25/11/2026` can only be day first" with a Change link |
| **Mixed**: the column holds both proofs (a `25/11/2026` and a `11/25/2026`) | | The question, with the **mixed** variant (see "Variants") |
| **Not ambiguous**: ISO `2026-11-05`, month names `Nov 4 2026`, equal parts `05/05/2026`, 4-digit-first | | Nothing. These rows in a mixed-format column are never affected by the choice |
| **No such column** | | Step is skipped. Auto-Clean goes straight to Preview. No empty screen, no message |

Only slash/dash/dot **numeric** values are ambiguous. In the sample file of interview 02, `05/11/2026`, `06/11/2026` and
`10/11/2026` sit among ISO rows (`2026-11-01`...), so the question is asked for **Order Date** once.

Two-digit years (`05/11/26`) are treated the same way (the year reading is the engine's job, flagged in the handoff).

## Where it sits in the main flow

```mermaid
flowchart TD
  score["Health Score + issue cards"] -->|"issue card: Dates can be read two ways\n(status: Needs your answer)"| score
  score -->|"Auto-Clean (primary)"| check{"Ambiguous date\ncolumns left\nunanswered?"}
  check -->|"no"| preview["Before / after preview"]
  check -->|"yes"| q1["Date order sheet\nQuestion 1 of N"]
  q1 -->|"Continue"| more{"More columns?"}
  more -->|"yes"| q2["Question 2 of N"]
  q2 -->|"Continue"| more
  more -->|"no"| preview
  q1 -->|"Back / Close"| score
  preview -->|"Change date order (link)"| q1
  preview -->|"Apply"| dash["Dashboard"]
  dash --> recipe["Recipe saved with day_month_order"]
  recipe -.->|"next month"| replay["Replay: same order, shown, not asked"]
  replay -->|"data contradicts saved order"| conflict["Conflict screen"]
```

Why a **sheet** (modal, `role="dialog"`) in front of the score and not a new tab: it is a short, finishing detour in the
middle of one task; Back returns to the score with nothing changed. Why **one question per screen** (Assistive Access
guidance in the HIG notes): each column gets its own examples, which would not fit side by side on a phone.

## Screen: Date order sheet

Large title (sheet header): **Which comes first in your dates?** Reading order, top to bottom:

1. **Column line**: "Column: Order Date" (the column name is the user's own text, shown with `lang` left unset).
2. **Your dates** (up to 3 values, local only). Chosen deterministically: ambiguous values, distinct, first one, the one
   with the smallest first part, the one with the largest first part, so the examples differ visibly. Shown as a
   plain list, each in the file's original text, for example `05/11/2026`.
3. **Neighbours** (only if the column also has unambiguous rows): "Other dates in this column: 2026-11-01, 2026-11-03,
   Nov 4 2026". This is the strongest hint a person has ("these are all November") and it costs one line.
4. **Two options** as a radio group, each a full-width 56 px-high row (target 44+), showing the **readings** for the
   first example value in words, then the span the whole column would cover:

   | Option | Label | Reading of `05/11/2026` | Span for the column (computed by code) |
   |---|---|---|---|
   | A | **Day first** (day/month/year) | 5 November 2026 | 1 Nov 2026 to 15 Nov 2026 |
   | B | **Month first** (month/day/year) | 11 May 2026 | 1 May 2026 to 15 Nov 2026 |
   | C | **Don't convert this column** | stays as text | the dashboard has no time axis from this column |

   The span line is the quiet tie-breaker: when one reading spreads data across seven months and the other across
   two weeks, people see it without being told. Never colour-code one reading as "right". Spans use `Intl` dates and
   are produced by code, not by an LLM.
5. **Suggestion tag** on exactly one of A or B: "Suggested: other dates here are in November" (see "Default").
6. **Primary button** (bottom, thumb zone, sticky above the home indicator, safe-area padded): **Continue** (or
   **Done** on the last question). Secondary: **Learn why** (opens the Learn card, below). Close (x) top corner.

The primary button is **enabled only after an option is selected**. The suggested option is **preselected** (so one tap
on Continue works for the common case), but the sheet cannot be skipped: the choice is not recorded until Continue.

### Default (what is preselected)

Order of evidence for the suggestion, first match wins. The reason is always shown in the tag, never hidden:

1. **Neighbour evidence**: one reading puts every ambiguous value inside the date range of the unambiguous rows (and the other does not) → suggest it. Tag: "Suggested: other dates here are in {month} {year}".
2. **Saved recipe** (replay, see below): not a suggestion, it is the answer, shown not asked.
3. **Reading fits a smaller span** (at least 3 times narrower): suggest it. Tag: "Suggested: this reading keeps the dates close together".
4. **Device/app locale**: Vietnamese and en-GB → day first; en-US → month first. Tag: "Suggested: the usual order for your language".
5. Otherwise **nothing preselected** and Continue stays disabled. (C is never preselected.)

A suggestion is a convenience, not a guess that gets recorded without the person's tap: the recipe stores
`day_month_order.source: "user"` only after Continue.

### Variants

- **Mixed column** (both proofs exist): extra line before the options: "This column mixes both orders. Mise can't tell
  which rows are which." Options A and B each add "{n} rows won't fit and will be left empty" (counted by code, and
  the rows will appear as missing values in the after-score). No suggestion tag; nothing preselected.
- **Several columns, same ambiguity**: after the first answer, the next question shows a checkbox "Use the same order for {n} other date columns" only if their evidence does not contradict the answer. Unchecked by default.
- **More than 3 date columns**: still one per screen, with "Question {i} of {n}" at the top.

### States

| State | What the user sees |
|---|---|
| **Empty** (no ambiguous column) | The sheet never opens. The Health Score shows no date-order issue. Nothing to explain. |
| **Loading** | Profiling already produced the candidates. The sample/span computation is a local query; if it takes more than 300 ms show an inline "Reading your dates..." line with `aria-live="polite"` inside the sheet, and keep Close available. Never a frozen sheet. |
| **Ready / success** | Options as above. After Continue on the last question the sheet closes and the Preview is announced: "Dates in {column} are read as {order}." with an **Undo**-style link "Change" (no toast that times out, see Preview). |
| **Error** (sample or span query failed, worker error) | Inline message in the sheet: "We couldn't read the dates to show examples. You can pick an order anyway, or leave this column as text." Options A and B appear **without** the example rows and spans, and C stays. A **Try again** button re-runs the query. |
| **Offline** | No difference. Everything is local. |
| **Reload or app killed mid-question** | The answered questions are persisted to IndexedDB with the session; on return the sheet reopens at the first unanswered question. Back at the score, the issue card still says "Needs your answer". |
| **Back / Close** | Returns to the Health Score. Already-continued answers in this run are kept (shown as answered in the issue card); the unanswered ones remain open. Nothing is cleaned. |
| **Large file** | No size limit message belongs here; D8 limits are shown on the Home/drop screen and in parse errors. The step runs on the profile, not on a fresh parse. |

## Health Score screen: the issue card

An issue card for the column sits with the other date issues:

- Title: **Some dates can be read two ways**; status chip **Needs your answer** (text and icon, not colour alone).
- Body: the same neighbours line and one example, plus a button **Choose date order** (opens the sheet).
- **Learn mode** "Why it matters" (card structure from the `learn-mode-teaching` skill, at most 80 words): what it is
  (`05/11/2026` is 5 November or 11 May); why it matters for the numbers (a wrong reading puts sales in the wrong month,
  and the trend and year-to-date in Power BI or Tableau come out wrong without any error); what Mise does (asks you
  once, remembers the answer in the recipe, never guesses on its own); when not to (if the dates are not real dates, pick
  "Don't convert"). Plus **See the SQL** and the Power Query equivalent. The SQL and M are emitted by code from the
  recorded order, never written by an LLM.
- Score effect: the ambiguity itself is not an extra penalty (it would double count the existing "wrong or mixed types"
  issue). Open point for Linh, in the handoff.

## Preview (before / after)

- The date column is shown **in its cleaned form**, with a line under the column header: "Read as day/month" and a link
  **Change date order** that reopens the sheet at that column. Changing recomputes the preview (progress shown if over
  300 ms) and the Health Score. No confirmation dialog: nothing is applied until **Apply**.
- If rows could not be parsed under the chosen order (mixed variant, or wrong-looking), the card says "{n} dates didn't fit
  and are empty" with a link **Show them** (local rows). These are counted in missing values.
- After **Apply**, a persistent (not auto-dismissing) `role="status"` notice appears on the Dashboard header area until
  dismissed or until the next navigation: "Cleaned. Dates in {column} were read as {order}." with **Undo** (restores the
  pre-clean state, focus moves to Undo as in the knowledge example).

## What the recipe records (ADR 0007, `src/contracts/recipe.ts`)

The recipe's `parse_date` step (interview 02, `s4`) carries `day_month_order`:

```json
{
  "id": "s4", "op": "parse_date", "column": "Order Date",
  "formats": ["%Y-%m-%d", "%d/%m/%Y", "%b %d %Y"],
  "day_month_order": {
    "value": "dmy",
    "source": "user",
    "evidence": { "day_first": 0, "month_first": 0, "ambiguous": 3 }
  }
}
```

- `day_month_order.value` is `"dmy"`, `"mdy"` or `"none"`. `"none"` goes only with `source: "none_needed"` (the column has no numeric day/month format, so nothing was asked). Option C ("Don't convert this column") emits **no** `parse_date` step; the column stays text and the Preview keeps a note.
- `day_month_order.source` is `"user"` (tapped Continue), `"evidence"` (proven by the data) or `"none_needed"`. **`"guess"` does not exist**: a numeric day/month format without `dmy` or `mdy` is invalid and the engine must refuse to run it silently (replay shows the question).
- `evidence` holds counts only (`day_first`, `month_first`, `ambiguous`), never values. The recipe has **no timestamp**: screens must not show "You chose this on {date}". Example values and the suggestion reason are session-only UI state, not recipe data.
- The `formats` list for the slash pattern contains **only the chosen order**, so SQL (`try_strptime`) and Power Query M (`Date.FromText` with the matching culture or a split into parts) read it the same way. This is the D13/D14 parity requirement; the emitters belong to Linh and Minh.
- The recipe screen (step list) shows the step as: **Read dates in {column} as day/month**, "You chose this" (or "Proven by your dates" when `source` is `evidence`), with a **Change** control. Deleting the step uses Undo, as in the knowledge example.
- Exported M gets a comment line with the same wording, so the BI user knows why the step exists.

## Next month: replay (same recipe, new file)

```mermaid
flowchart TD
  open["Open recipe, drop next month's file"] --> match{"Column present\nand still ambiguous?"}
  match -->|"not ambiguous (ISO etc.)"| quiet["No notice; order unused"]
  match -->|"yes, saved day_month_order"| fit{"Does the new data\ncontradict it?"}
  fit -->|"no"| shown["Show choice, don't ask:\n'Dates read as day/month (you chose this)'"]
  fit -->|"yes: a value proves the other order"| conflict["Conflict screen"]
  match -->|"yes, no saved order\n(new column or earlier ISO-only)"| ask["Ask: the same sheet"]
  shown --> preview["Preview"]
  conflict -->|"Keep my saved order"| keep["Mismatches become empty, counted"]
  conflict -->|"Use the other order this time"| once["This run only; recipe unchanged"]
  conflict -->|"Update the recipe"| upd["Recipe changed, source user"]
  keep --> preview
  once --> preview
  upd --> preview
  ask --> preview
```

- **Shown, not asked**: the replay summary lists "Dates in {column}: read as {order}. You chose this. **Change**". It
  is a line in the same Preview, no extra step, so the monthly routine stays short (the main reason for the recipe).
- **Conflict screen**: "This file disagrees with your saved date order." Shows the saved order, one value that
  contradicts it (for example `11/25/2026` cannot be day first), the count of such rows, and three options (above).
  Default selection: **none**; Continue disabled until chosen. "Keep my saved order" explains consequence in a sentence
  ("{n} dates won't fit and will be empty"). Replay never silently picks a side (D13).
- A new ambiguous column that is not in the recipe uses the normal sheet. Choosing adds a step to the recipe (the person
  is asked "Add to recipe?" only through the existing save-recipe screen, not here).
- A column missing from the new file is handled by the existing recipe-mismatch flow, not here.

## Copy keys (Insight Writer fills EN and VI)

Seed EN is a design draft. Placeholders in braces. No VI yet.

| Key | Where | Seed EN | Placeholders |
|---|---|---|---|
| `dateOrder.issue.title` | issue card | Some dates can be read two ways | |
| `dateOrder.issue.status` | issue chip | Needs your answer | |
| `dateOrder.issue.body` | issue card | Dates like {example} could be {readingA} or {readingB}. Choose the order once and Mise remembers it. | `example`, `readingA`, `readingB` |
| `dateOrder.issue.cta` | issue card button | Choose date order | |
| `dateOrder.sheet.title` | sheet title | Which comes first in your dates? | |
| `dateOrder.sheet.progress` | multi-column | Question {i} of {n} | `i`, `n` |
| `dateOrder.sheet.column` | column line | Column: {column} | `column` |
| `dateOrder.sheet.yourDates` | list heading | Your dates | |
| `dateOrder.sheet.neighbours` | context line | Other dates in this column: {list} | `list` |
| `dateOrder.option.dmy.label` | radio | Day first (day/month/year) | |
| `dateOrder.option.mdy.label` | radio | Month first (month/day/year) | |
| `dateOrder.option.none.label` | radio | Don't convert this column | |
| `dateOrder.option.reading` | under A/B | {example} reads as {date} | `example`, `date` |
| `dateOrder.option.span` | under A/B | All your dates would run from {start} to {end} | `start`, `end` |
| `dateOrder.option.none.help` | under C | The column stays as text. There will be no time axis from it. | |
| `dateOrder.option.misfit` | mixed variant | {n} rows won't fit and will be left empty | `n` |
| `dateOrder.mixed.note` | mixed variant | This column mixes both orders. Mise can't tell which rows are which. | |
| `dateOrder.suggest.neighbours` | suggestion tag | Suggested: other dates here are in {month} {year} | `month`, `year` |
| `dateOrder.suggest.span` | suggestion tag | Suggested: this keeps the dates close together | |
| `dateOrder.suggest.locale` | suggestion tag | Suggested: the usual order for your language | |
| `dateOrder.sameForOthers` | checkbox | Use the same order for {n} other date columns | `n` |
| `dateOrder.cta.continue` | primary | Continue | |
| `dateOrder.cta.done` | primary, last question | Done | |
| `dateOrder.cta.learn` | secondary | Why am I asked? | |
| `dateOrder.cta.close` | close, accessible name | Close and go back to your score | |
| `dateOrder.loading` | loading line | Reading your dates... | |
| `dateOrder.error.examples` | error | We couldn't read the dates to show examples. You can pick an order anyway, or leave this column as text. | |
| `dateOrder.error.retry` | button | Try again | |
| `dateOrder.preview.line` | preview | Read as {order} | `order` (`day/month` or `month/day`) |
| `dateOrder.preview.evidence` | preview, proven case | Read as {order}, because {example} can only be that order | `order`, `example` |
| `dateOrder.preview.change` | link | Change date order | |
| `dateOrder.preview.misfit` | preview | {n} dates didn't fit and are empty | `n` |
| `dateOrder.preview.misfitShow` | link | Show them | |
| `dateOrder.done.status` | after Apply | Cleaned. Dates in {column} were read as {order}. | `column`, `order` |
| `dateOrder.recipe.step` | recipe step name | Read dates in {column} as {order} | `column`, `order` |
| `dateOrder.recipe.chosen` | recipe step detail | You chose this | |
| `dateOrder.recipe.none` | step when C | Dates in {column} are kept as text | `column` |
| `dateOrder.replay.line` | replay summary | Dates in {column} are read as {order}. You chose this. | `column`, `order` |
| `dateOrder.conflict.title` | conflict screen | This file disagrees with your saved date order | |
| `dateOrder.conflict.body` | conflict screen | {example} can't be read as {order}. {n} dates in {column} have this problem. | `example`, `order`, `n`, `column` |
| `dateOrder.conflict.keep` | option | Keep my saved order ({n} dates will be empty) | `n` |
| `dateOrder.conflict.once` | option | Use the other order this time only | |
| `dateOrder.conflict.update` | option | Change the saved order in my recipe | |
| `dateOrder.learn.what` / `.why` / `.does` / `.when` | Learn card (4 short parts, at most 80 words total) | See learn-mode skill | `example`, `readingA`, `readingB` |
| `dateOrder.a11y.options` | radio group name | Date order for {column} | `column` |

`{order}` values are separate keys so VI can inflect: `dateOrder.order.dmy` ("day/month"), `dateOrder.order.mdy` ("month/day").

## Accessibility

- The sheet is `role="dialog"` with `aria-modal="true"` and `aria-labelledby` = the title. Focus moves to the title (made focusable with `tabindex="-1"`) on open, is trapped, and returns to the Auto-Clean (or Change) button on close. Escape closes (Back).
- The options are a **real radio group** (`<fieldset><legend>` with the name from `dateOrder.a11y.options`), not styled divs. Each row's label includes the reading and the span, so a screen reader hears "Day first, day/month/year. 05/11/2026 reads as 5 November 2026. All your dates would run from 1 November to 15 November 2026." Arrow keys move between options.
- Dates in words ("5 November 2026") use `Intl` with the active language and `<time datetime>` for the reading. The raw original `05/11/2026` is in a `<code>`-style span with `lang` unset, with `translate="no"`.
- The suggestion tag is text inside the label, not a colour. Selection shows a check icon plus the checked radio, not colour alone.
- Continue disabled state uses `aria-disabled` plus a visible hint "Choose an option to continue" linked with `aria-describedby`. Do not rely on a disabled button as the only signal.
- Progress ("Question 2 of 3") and the loading line are `aria-live="polite"`. Errors are `role="alert"` and say what to do.
- Targets 44 px high minimum for every row and button, 12 px gap, sticky button not covered by safe area and never obscuring the focused row (WCAG 2.4.11). At 200% text the sheet reflows, scrolls inside, no horizontal scroll.
- `prefers-reduced-motion`: sheet appears with a fade, no slide. `prefers-reduced-transparency`: the sheet background is solid.
- The question uses plain words and examples, no abbreviations like `dd/MM`. No time limit anywhere.

## Acceptance criteria (QA)

| Id | Criterion |
|---|---|
| DO-1 | With a column holding `05/11/2026` and ISO rows only, tapping Auto-Clean opens the sheet once, before Preview. With no ambiguous column the sheet never opens. |
| DO-2 | A column containing `25/11/2026` (or `11/25/2026`) is not asked; the Preview shows the evidence line and `day_month_order.source` is `"evidence"` in the recipe. |
| DO-3 | A column with both proofs shows the mixed note and the misfit counts; nothing is preselected and Continue is disabled until a choice. |
| DO-4 | A and B each show the reading of the first example and the date span, both from code; spans for the interview-02 fixture are 1 to 15 November 2026 (day first) and 1 May to 15 November 2026 (month first). |
| DO-5 | The recipe contains `day_month_order` (`value`, `source`, counts-only `evidence`) for every ambiguous column, and a parse_date step without `day_month_order` is rejected by replay (the sheet or conflict screen shows instead). |
| DO-6 | Replay of the same file shows the saved order and does **not** ask. Replay of a file with a contradicting value shows the conflict screen with no preselection. |
| DO-7 | The SQL and the Power Query M for the step read `05/11/2026` as the same date (golden test shared with the D14 parity suite). |
| DO-8 | Close/Back returns to the score with the card still saying "Needs your answer"; reload mid-question reopens the first unanswered question. |
| DO-9 | Choosing C produces no `parse_date` step for the column and the dashboard does not use it as a time axis. |
| DO-10 | Mobile E2E (iPhone 13 and Pixel 7): all controls at least 44 x 44, no horizontal scroll at 200% text, focus moves to the dialog title and returns on close, axe has no violations on the sheet, the preview line and the conflict screen, in EN and VI. |
| DO-11 | Offline: the whole flow works with the network off. No request to any `/api/*` carries a date value. |
| DO-12 | Both languages: every key above exists in EN and VI, no digit hard-coded in a template, VI dates shown as `dd/MM/yyyy` or in words. |
