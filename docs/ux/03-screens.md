# Screens: Phase B (Wren)

Covers every route. Date-order sheet: [01](01-date-order-confirmation.md). Account screens: [02](02-optional-accounts.md). Visual classes: [visual-system.md](visual-system.md). Copy keys `area.screen.element` (Thu fills EN/VI; seed EN below is a draft). Mobile first (iPhone 13, 390 px); at >= 768 px the tab bar becomes a sidebar and panels go two columns. Targets 44 px, safe-area padding, one primary button per screen, sticky at the bottom (thumb zone). No pricing or payment anywhere.

## Flow

```mermaid
flowchart TD
  home["/ Home: drop or sample"] -->|file or sample| parse["Parsing (progress, Cancel)"]
  parse -->|ok| score["/ Health Score + issue cards"]
  parse -->|fail| home
  score -->|Auto-Clean| amb{"Ambiguous dates?"}
  amb -->|yes| sheet["Date order sheet (01)"] --> prev
  amb -->|no| prev["/clean Before/after"]
  prev -->|Apply| dash["/dashboard + insights"]
  dash --> kit["/kit Starter Kit"]
  dash --> rec["Recipe sheet: save, export M"]
  rec -.->|next month, new file| home
  learn["/learn"] -.-> score
```

Tab bar (5): **Check** `/`, **Clean** `/clean`, **Dashboard** `/dashboard`, **Kit** `/kit`, **Learn** `/learn`. Tabs without data show their empty state with one button back to Check. Settings (gear, top right, every tab): Language, AI on/off, What we send, Install help, Account (optional), Agent Console (super_admin only). Footer links: How it works, Resources, Privacy. Session (file profile, answers, recipe) persists in IndexedDB; reload returns to the same screen.

## Global patterns

- **Privacy badge** `.badge-privacy` "Processed on your device" in the top bar of Check, Clean, Dashboard, Kit; tapping opens the **What we send** sheet.
- **What we send sheet:** three blocks: "Stays on your device" (rows, file, example values, recipe); "Sent only when AI is on" (column names, types, aggregate numbers; shown as the live JSON that would go, read-only, copyable); "Never sent" (cell values, file name). Contains the **AI toggle** and the line "With AI off, insights use template sentences."
- **Toggle** (`role="switch"`): AI on/off; state in text ("On"/"Off"), saved locally; applies at once and announces "AI is off. Insights use template sentences."
- **Progress:** any step > 300 ms shows a determinate bar or a named step ("Reading", "Checking", "Scoring") in `aria-live="polite"`, with Cancel when it can be cancelled. Work runs in the worker; the UI never freezes.
- **Errors** say what happened, why and what to do, with a retry button; `role="alert"` for blocking ones. **Undo** (persistent notice, no timeout) instead of confirm dialogs, except deleting a saved recipe (confirm twice, no Undo possible).
- **Offline:** everything works except AI insights (templates) and World Bank samples not yet cached (D16: cached ones list as "Available offline").
- **Install hint:** Android shows Install when `beforeinstallprompt` fired; iOS Safari not standalone shows a one-time "Share, then Add to Home Screen" hint (dismissible, remembered). Both live in Settings and as a footer card on Home, never blocking.
- **Learn mode toggle** sits in the Check header (persists); on = every issue card and recipe step expands its "Why it matters".

## 1. Home / upload (`/`, empty)

Layout, top to bottom: large title "Check your data"; privacy badge; **drop zone** (card, dashed border, 160 px high) with a visible **Choose a file** button (the keyboard/tap alternative to drag-drop); a line with limits **"CSV up to 50 MB, Excel up to 10 MB on phones (about 500 MB and 50 MB on computers)"**, shown before choosing (D8); **World Bank samples** list (3 to 6 rows: title, one-line description, "Available offline" tag when cached); "Your file never leaves this device"; install hint card.
- Primary: **Choose a file**. Sample row tap = same pipeline.
- States: *empty* above; *loading* (parsing): progress bar, step names, Cancel; *error*: too large ("This file is {size}. The limit on this device is {limit}. Try a smaller export or split it by month."), unsupported type ("Mise reads .csv, .xlsx and .xls files"), unreadable ("We couldn't read this file. Save it as CSV (UTF-8) and pick it again."), empty file, password-protected Excel; samples *loading* (skeleton rows), *offline & uncached* (row disabled with "Needs a connection"), proxy error with Retry; *success* moves to Health Score and focus goes to its heading.
- Excel with several sheets: a sheet picker (radio list with row counts) before parsing finishes; header row confirmation line "First row used as column names. Change".
- Keys: `home.title`, `home.drop.hint`, `home.drop.cta`, `home.limits`, `home.samples.title`, `home.samples.offline`, `home.error.tooLarge|badType|unreadable|empty|locked`, `home.sheetPicker.title`, `home.install.android|ios`.

## 2. Health Score (`/`, after parse)

Top: **ScoreRing** (number to 1 decimal + band word + icon: "Ready to cook" >= 90, "Needs a little prep" 70 to 89.9, "Needs prep" < 70) with `role="img"` label "Health score 86.1 of 100, needs a little prep"; "Provisional" chip while ambiguous dates or separators are unconfirmed. Then summary line (rows, columns), **Learn mode toggle**, **issue cards** sorted by penalty, then sticky primary **Auto-Clean**.
- **IssueCard** (heading + list): title, status chip, affected count + one local example, penalty "-6.7 points" (from the profile breakdown, never recomputed), expandable **Why it matters** (Learn mode: what, why, what Mise does, when not to; <= 80 words), **Show your work** (SQL + Power Query step, copy button), toggle "Include in Auto-Clean" for opt-in fixes (fill, cap). Date-order card per 01.
- States: *loading* skeleton ring + "Scoring..."; *empty-issues* ("Nothing to fix. Your file is ready to cook.", primary becomes **See dashboard**); *error* (profile failed: retry, pick another file); *success* announces "Health score 86.1, 5 things to check".
- Keys: `score.title`, `score.band.ready|little|needs`, `score.provisional`, `score.points`, `issue.<id>.title|why|body`, `issue.showSql`, `issue.include`, `learn.toggle`, `score.cta.clean`, `score.clean.none`.

## 3. Auto-Clean before/after (`/clean`)

Header: before score -> after score ("86.1 to 98.3", both bands in words). **Tabs** Before | After (segmented control; side by side from 768 px) over a **DataTable** (first 50 rows, horizontally scrollable, sticky first column, changed cells marked with an icon and a "changed" text, not colour only). Under it **DiffView** summary list: one row per recipe step ("Trimmed spaces in 3 columns", "12 pseudo-nulls set to empty", "1 duplicate row removed") each with a "Show rows" link and Learn text. Date lines per 01 ("Read as day/month. Change date order").
- Primary: **Apply**. Secondary: **Back to score**. Opt-in fixes are switches above the diff; changing one recomputes with progress.
- States: *loading* "Cleaning..." with step names; *empty* (no data yet: "Pick a file first" + button to Check); *error* ("Cleaning stopped at {step}. Your original file is untouched. Try again or turn that step off."); *success* after Apply: navigates to Dashboard with a persistent notice "Cleaned. Score is now {score}. **Undo**".
- Keys: `clean.title`, `clean.tab.before|after`, `clean.step.<op>`, `clean.showRows`, `clean.cta.apply`, `clean.done`, `clean.undo`, `clean.error`, `clean.empty`.

## 4. Dashboard + insights (`/dashboard`)

KPI row (horizontal scroll, 2 to 4 **KPI cards**: label, value, delta with arrow + word), filter chips (date range, 1 to 2 categories; removable, cross-filter on bar tap), **ChartPanel** per spec (title in plain words, chart, **View as table** toggle, text summary, **Show your work** SQL), then **Insights** list. One column on phones.
- **InsightCard**: sentence (EN/VI, numbers from code), source tag "Written by AI" or "Template" (so AI-off is visible), **Show your work** (SQL, copyable), Learn link. Insights banner when AI is off or budget exhausted: "AI insights are paused. These sentences are templates." (no error tone).
- Primary: **Get your Starter Kit** (sticky). Secondary in header: **Save recipe**.
- States: *loading* skeleton panels, charts stream in; *empty* (no cleaned data: "Clean a file first", button); *no measure* ("No numbers to chart. Showing counts per category"); *error per panel* (panel shows message + Retry, others unaffected); insights *error* falls back to templates silently with the tag; *success* announces "Dashboard ready, {n} charts".
- Keys: `dash.title`, `dash.kpi.<id>`, `dash.filter.*`, `dash.chart.viewTable`, `insight.tag.ai|template`, `insight.showWork`, `insight.paused`, `dash.cta.kit`, `dash.empty`, `dash.error.panel`.

## 5. Cleaning Recipe (sheet over Dashboard; also in Kit)

Content: step list (**Stepper**-style numbered list; each step name, short detail, Learn text, Change/Remove with Undo), recipe name field, **Save recipe** (primary; saved to IndexedDB, "Saved on this device only"), **Export recipe file** (.mise.json), **Copy Power Query M**, **Import recipe**. Next month: Home has a **Replay a recipe** row (saved recipes list); drop the new file; the score screen shows "Recipe {name} applied" with a **Replay summary** (date order shown not asked, per 01), then straight to the Preview.
- States: *empty* ("No saved recipes yet. Clean a file, then save the steps."); *replay mismatch* (missing columns listed, options "Skip those steps" / "Choose another column" per step, nothing silent); *date conflict* per 01; *invalid imported file* (error with the reason, no import); *delete* confirm twice.
- Keys: `recipe.title`, `recipe.save`, `recipe.saved`, `recipe.export`, `recipe.copyM`, `recipe.import`, `recipe.replay.summary`, `recipe.mismatch.*`, `recipe.delete.confirm`, `recipe.empty`.

## 6. Starter Kit (`/kit`)

File list (readme, cleaned CSV, fact/dim/date CSVs, Power Query M, DAX, Tableau calcs, star schema, data dictionary): name, size, one-line purpose, **Copy** and **Download** per file; primary **Download all (.zip)**. Top block "Expected KPI values" (from code) so users can check their BI numbers. Tool selector chips Power BI | Tableau reorder the list and show 3 numbered "How to use" steps. Roadmap line: "Power BI project and Tableau data source files are coming later."
- States: *empty* (nothing cleaned: button to Check); *loading* "Building your kit..." progress; *error* (which file failed, Retry; others still downloadable); *success* "Kit ready, {n} files" and a persistent "Downloaded" note.
- Keys: `kit.title`, `kit.file.<kind>`, `kit.copy`, `kit.download`, `kit.downloadAll`, `kit.expected`, `kit.howto.pbi|tableau`, `kit.roadmap`.

## 7. How it works (`/how-it-works`)

Static, 4 plain steps (Check, Clean, See, Take it to Power BI or Tableau) with icons, then three privacy cards (on-device processing, what AI sees, accounts optional), a **Sample walkthrough** link that loads a sample, then FAQ disclosure list (size limits, offline, languages). Primary: **Try a sample**. States: none (static). Keys `how.*`.

## 8. Resources (`/resources`)

Grouped link lists: Learn Power BI, Tableau, data cleaning basics, Power Query docs, plus "Report a problem" (GitHub issues link). External links get "(opens in a new tab)" in the accessible name. Offline: page loads, links note "Needs a connection". Primary: none (reference page). Keys `resources.*`.

## 9. Account screens

As specified in [02](02-optional-accounts.md): sheets from Settings (S1 to S11), deep routes `/account/callback|reset|confirm`. Never reached from the core flow as a gate.

## 10. Agents (`/agents`, super_admin only)

Not signed in or not owner: the "this area is for the owner" screen (02). Owner view: tabs **Agents | Chat | Proposals** (segmented, sidebar from 768 px).
- **Agents list:** `AgentCard` per agent (17): first name + role, model badge (text), one-line personality, **Knowledge** disclosure (note files with source and retrieval date), button **Chat**.
- **Chat:** thread (user and agent bubbles, agent name and model on each reply, streaming text with Stop), composer fixed above the keyboard, token budget meter "{used} of 300k today" (text + bar), refusal shown as "{agent} declined this request" (no retry elsewhere, D20), budget exhausted state disables the composer with the reason. A proposal made in chat appears as a card linking to Proposals.
- **Proposals:** list with status chips (`pending`, `approving`, `committed`, `stale`, `rejected`; word + icon). Detail: title, agent, file list (max 20, 200 KB), **DiffView** per file (unified, +/- lines marked with symbols and words, "Show full file"), deny-list or validation errors shown above the diff and Approve disabled. Primary **Approve** (sticky) opens a confirm sheet: "This commits {n} files straight to main. Netlify will rebuild the site." with **Approve and commit** and Cancel; secondary **Reject**. *stale*: "Main changed since this was proposed. Ask the agent to redo it." *committed*: commit link and "Rollback: use Netlify instant rollback".
- States: loading skeletons; empty ("No proposals yet"); errors (401/403 -> signed-out screen; 503 fail-closed: "The console is closed because it isn't configured"; network: Retry). Keys `agents.*`.

## Components needed

| Component | Notes | Owner |
|---|---|---|
| AppShell, TabBar, TopBar, SettingsSheet | tab bar to sidebar at 768 px; skip link; focus restore | Rhea |
| DropZone + FilePicker | drag-drop plus button; shows D8 limits | Rhea |
| SampleList | World Bank rows, offline tag | Rhea |
| ProgressBar / StepProgress | determinate or named steps, `aria-live` | Rhea, Sable |
| ScoreRing | `role="img"`, band word + icon | Sable styles, Rhea |
| IssueCard | expandable Why/SQL, include switch | Rhea |
| Toggle (`role="switch"`) | Learn, AI, include-in-clean | Sable styles |
| SegmentedControl | Before/After, Chat tabs | Sable |
| DataTable | sticky header and first column, changed-cell marker, virtualised | Rhea, Sable |
| DiffView | row/step diff (clean) and text diff (proposals) | Rhea |
| Stepper | recipe steps with Change/Remove/Undo | Rhea |
| KpiCard, ChartPanel (View as table, summary, SQL) | ECharts themes from tokens | Flo, Sable |
| FilterChip | removable, `aria-pressed` | Sable |
| InsightCard + SqlBlock (copy) | source tag AI/Template | Rhea |
| PrivacyBadge, WhatWeSendSheet | live payload preview | Rhea |
| Sheet / Dialog | focus trap, restore, Escape | Rhea |
| Notice (persistent, with Undo) and Toast | no timeout for actionable | Sable |
| EmptyState, ErrorState (retry) | one button each | Sable |
| FileRow (Kit), AgentCard, ChatBubble, Composer, BudgetMeter, StatusChip | | Rhea, Sable |

## Accessibility (all screens)

One `<h1>` per route, focus moves to it on navigation; landmarks (header, nav, main); issue cards are headings + lists; radio groups are real radios; charts have `aria` + decal, a table view and a text summary; band, change and status are words + icons; contrast 4.5:1 on glass; 200% text reflows with no horizontal scroll except DataTable (scrolls inside its region, keyboard focusable); `lang` switches `en`/`vi`; reduced motion and transparency honoured; drag-drop always has the picker (2.5.7); no time limits; progress and results in `aria-live="polite"`, blocking errors `role="alert"`.

## Acceptance criteria (QA)

| Id | Criterion |
|---|---|
| SC-1 | Home shows the 50 MB / 10 MB limits before any file is chosen; an over-limit file gives the too-large message with sizes. |
| SC-2 | Core flow upload -> score -> clean -> dashboard -> kit works with no account, offline (except samples and AI). |
| SC-3 | Score, bands and penalties on `sales_messy` show 86.1 before and 98.3 after, with band words. |
| SC-4 | Learn toggle expands every issue card; state persists after reload. |
| SC-5 | AI off: no request to `/api/insights`; insight cards carry the "Template" tag. "What we send" shows the same payload that is sent when on. |
| SC-6 | Apply shows a persistent notice with Undo that restores the pre-clean data. |
| SC-7 | Every chart has View as table and Show your work; every screen has empty, loading and error states reachable in tests. |
| SC-8 | Reload on any route restores the session from IndexedDB. |
| SC-9 | Recipe saved, exported (.mise.json, M) and replayed on a second file without re-asking the date order; a missing column shows the mismatch screen. |
| SC-10 | Agents: non-owner never sees console content; Approve is disabled when validation fails; stale and refusal states render. |
| SC-11 | iPhone 13 and Pixel 7: targets >= 44 px, safe areas respected, no horizontal scroll at 200% text, axe clean on every route in EN and VI. |
