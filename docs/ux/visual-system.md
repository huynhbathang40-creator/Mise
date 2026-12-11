# Visual system (Sable)

Import once: `src/ui/tokens/tokens.css`, then `src/ui/glass/glass.css`. TS: `src/ui/tokens/index.ts`.
Liquid Glass-inspired, original. Plain CSS. Text is system fonts (Vietnamese-safe); never set `line-height` below 1.3.

## Rules
- Glass is for **chrome only**: top/bottom bars, sheets, floating cards. Dense data (tables, charts, issue lists) uses solid `.card`.
- Never colour alone: Health bands and errors always carry an icon plus words.
- Always use tokens (`var(--space-4)`, `var(--radius-lg)`), never raw hex or px for spacing. Sizes in `rem`.
- Solid fallback is automatic: no backdrop-filter, `prefers-reduced-transparency`, `prefers-contrast: more`.
- Dark mode follows the OS; force with `<html data-theme="light|dark">`.

## Classes
| Class | Use |
|---|---|
| `.glass-bar` + `.top` / `.bottom` | Sticky header / tab bar (safe areas handled) |
| `.tab` (`aria-current="page"`) | Tab bar item, 44px, icon + label |
| `.glass-card` | Floating callout over content (use sparingly) |
| `.glass-sheet` + `.scrim` | Bottom sheet; the app traps focus and restores it |
| `.card` | Solid content surface (default for panels, issue cards, KPIs) |
| `.btn` + `.btn-primary` / `.btn-secondary` / `.btn-danger` / `.btn-icon` | Buttons, min 44x44; one primary per screen |
| `.field`, `.label`, `.input`, `.select`, `.textarea`, `.field-hint`, `.field-error` | Form pieces; set `aria-invalid="true"` and link the error with `aria-describedby` |
| `.chip` (`aria-pressed`) | Filter chips, 44px high |
| `.badge`, `.badge-green` / `-amber` / `-red`, `.badge-privacy` | Health bands (green >= 90, amber 70-89, red < 70) and "Processed on your device" |
| `.toast` | Transient message; put it in an `aria-live="polite"` region |
| `.text-secondary`, `.text-footnote`, `.text-caption`, `.visually-hidden`, `.skip-link` | Helpers |

Focus ring is global (`:focus-visible`, 3px, `--focus`).

## Phase B components (files under `src/ui/glass/`, all `@import`ed by `glass.css`)
`components.css`, `shell.css` (header/nav/footer), `account.css`, `console.css`. Every class used in `src/` has a rule.
| Class | Markup contract |
|---|---|
| `.score-ring` `data-band="green|amber|red"` `style="--score:86.1"` | `role="img"` + `.score-ring-value` + `.score-ring-label` (icon + band word); `-sm` size |
| `.kpi` (+ `.kpi-label/-value/-delta`, `.is-up/.is-down`) | On a `.card`; delta has an arrow and words. Dashboard keeps its `dash-kpi*` |
| `.toggle` | `<label class="toggle"><input type="checkbox" role="switch">text</label>`, 44px row |
| `.segmented` | Group of `button[aria-pressed]`, `[role=radio][aria-checked]`, or `label > input[radio]` |
| `.table-wrap` + `.table` (`.num` right-aligned) | Solid data table; scrolls sideways on phones |
| `.notice` + `-info/-success/-warning/-danger`, `.notice-actions` | Persistent message with Undo; `role="status"` or `alert` |
| `.stepper` > `.stepper-step` (`.is-current/.is-done`, `aria-current="step"`) | Recipe steps |
| `.card.issue-card` `data-band` | `.issue-head/-title/-penalty/-why/-actions` |
| `.dropzone` (`.is-dragover` or `data-dragover="true"`) | Dashed to solid accent border on drag; `.dropzone-limits` for D8 |
| `.chat-thread > li` `data-who="you|agent"` | Bubble side and tint (attribute is optional) |
| `.agent-list`, `[role=tablist] > .tab`, `.diff` + `.diff-add/-del/-same/-gap/-flagged` | Console; diff keeps `+`/`-` in text and wraps on phones |
| `.account-*` | One 28rem column; error summary uses band-red pair |

Shell: phones show brand + EN/VI on row 1 and a scrolling nav on row 2; from 768px it is one row.

## Tokens (names in `tokenNames`)
Colour roles `--bg --surface --text --text-secondary --accent --success --warning --danger`; type `--text-body` (17px) to
`--text-large-title`; spacing `--space-1..12` (4-pt); radius `--radius-sm/md/lg/xl/pill`; shadow `--shadow-1..3`;
motion `--ease-spring`, `--duration-fast/base/slow` (0 under reduced motion); `--z-bar/sheet/toast/modal`.

## Charts
`echartsTheme('light' | 'dark')` returns an ECharts theme (register with `echarts.registerTheme`). It has an 8-colour categorical
palette, `aria` + decal on, and `chartThemes[appearance].sequential/diverging` for visualMap. Switch with the app's appearance.

## Contrast
All text/surface pairs, glass over white and black, band badges and chart colours were checked: text >= 4.5:1, UI parts >= 3:1.
Light glass is 90% opaque, dark 85%.
