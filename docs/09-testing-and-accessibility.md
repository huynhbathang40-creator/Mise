# 09: Testing and accessibility

## Test pyramid

| Layer | Tool | What |
|---|---|---|
| Unit | **Vitest** | Score formula, semantic typing, chart-pick rules, insight ranking, the **digit/placeholder validator**, path allow-list, identifier escaping (DAX `'`/`]`, M `#"..."`, Tableau `]]`) |
| Engine integration | Vitest + `@duckdb/duckdb-wasm` running in Node (or the native `duckdb` npm package for speed, with a smaller WASM smoke suite) | Profile and clean real fixture files. Recipe replay on a "next month" fixture with renamed or extra columns. |
| **Golden files** | Vitest snapshots in `tests/golden/` | For each fixture: `profile.json`, `score.json`, `recipe.sql`, `recipe.pq` (M), `measures.dax`, TMDL, `calculated_fields.md`, `.tds`, `star_schema.md`. Any change to an emitter shows up as a reviewed diff. |
| Property-based | **fast-check** | Cleaning is idempotent (`clean(clean(x)) == clean(x)`), dedupe never increases rows, escaping round-trips, the validator rejects every string containing a digit outside placeholders |
| Cross-engine | Script + manual release check | Run `recipe.pq` in Power BI Desktop / Excel Power Query on the fixtures and compare row counts and sums with DuckDB results (especially percentiles, dates and decimal commas). Open the kit in Power BI Desktop and Tableau Public. |
| Functions | Vitest + **MSW** (mock Anthropic + GitHub HTTP) | Insights payload validation, size cap, rate/budget fallback, refusal fallback. Console: auth checks, allow-list, stale `expectedBaseSha`, Git Data API call sequence, background job checkpoint and resume. |
| E2E | **Playwright** with `--trace off` by default | Projects: `Mobile Safari` (iPhone 15), `Mobile Chrome` (Pixel 7), Desktop Chrome. Flows: upload CSV/XLSX → score → Auto-Clean → before/after → dashboard filters → insights (mocked API) → Show your work → download kit (assert zip contents) → recipe export/import → replay. Offline: load, go offline, process a local file. |
| PWA | Playwright | `manifest.webmanifest` has the required fields and 192/512/maskable icons. The service worker registers. An offline reload works. Install-hint logic for iOS. (Lighthouse 12 has no PWA category.) |
| Performance / limits | Playwright + fixtures (1 MB, 10 MB, 50 MB CSV; 2 MB, 10 MB XLSX) | Time to score and peak memory (`performance.measureUserAgentSpecificMemory` where available). Sets the soft limits in 02. Run on real devices before release (iPhone + mid-range Android). |
| LLM eval | **Deferred (D4).** Owner reviews Vietnamese sample sheet instead. If revived: script (manual, **costs money**, needs approval) | 50 fixture fact-sets: (a) number-leak rate must be 0 after validation, (b) placeholder coverage, (c) native-speaker rating of VI and EN sentences (1–5) on a sample. Haiku 5.5 vs Sonnet 5.5 decides the default model (05). |
| Security | CI | Secret scan of `dist/` (`sk-ant-`, `github_pat_`), `npm audit`, CSP header test, a test that console Functions return 401 without auth |

### Fixtures (`tests/fixtures/`)

Messy datasets that cover every issue type:
- `sales_vn.csv`: Vietnamese headers with diacritics, `dd/mm/yyyy`, decimal comma, "N/A", trailing spaces,
  duplicate rows, a casing variant ("Hà Nội" / "ha noi" / "HÀ NỘI"), outliers
- `sales_us.xlsx`: title rows above the header, two sheets, merged-cell artifacts, Excel serial dates
- `survey.csv`: Google Forms export, mostly categorical, no measure
- `worldbank_gdp.json → csv`: a clean baseline (expected score ≥ 90)
- `next_month_*`: the same schema with a renamed column and an extra column, for replay tests
- Edge cases: empty file, header-only, 1 column, very wide (200 columns), UTF-8 BOM, UTF-16, semicolon delimiter

## Accessibility (target: WCAG 2.2 AA)

| Area | Requirement |
|---|---|
| Upload | Drag-and-drop is never the only path. A labelled `<input type="file">` button is keyboard and screen-reader operable. Announce progress with `aria-live="polite"`. |
| Health Score | The score is text ("72 out of 100, Needs a little prep"), not only a colored gauge. The gauge has `role="img"` + label. Issue cards are headings + lists. |
| Color | Never color-only meaning: use icons/text for severity and ECharts **decal** patterns. Contrast ≥ 4.5:1 for text, ≥ 3:1 for UI and chart marks. Check both light and dark themes. |
| Charts | ECharts `aria.enabled` description + a **"View as table"** toggle with a real `<table>` (caption, `scope` headers) and the SQL. Tooltips are not the only way to read values. |
| Before/after | The diff is marked with text ("changed: 'ha noi' → 'HÀ NỘI'") in addition to highlighting |
| Touch targets | At least 24×24 CSS px (WCAG 2.5.8). We aim for 44×44 on mobile. |
| Keyboard | Every control is reachable. Visible focus (2.4.7, and 2.4.11 *Focus Not Obscured* with sticky headers). No keyboard traps in dialogs. Escape closes them. |
| Motion | Respect `prefers-reduced-motion` (no chart animations). |
| Language | `<html lang="en">` / `lang="vi"` switches with the UI language. Mixed-language snippets get `lang` attributes so screen readers pronounce Vietnamese correctly. |
| Zoom / reflow | Works at 320 px width and 200 % zoom without horizontal scrolling (except data tables, which scroll inside a labelled region). |
| Forms / errors | Errors are linked with `aria-describedby`, in plain language (EN + VI). For example "This file is too large for this phone (82 MB). Try the desktop or the first 100,000 rows." |
| Learn mode | Readable explanations (plain language, short sentences). Each one is a self-contained `<details>` element. |

### A11y tooling

- **@axe-core/playwright** in every E2E flow (fail on serious and critical issues).
- `eslint-plugin-jsx-a11y` for React.
- Manual pass each release with VoiceOver (iOS) and TalkBack (Android), keyboard-only on desktop,
  and 200 % zoom.

## CI pipeline (GitHub Actions or the Netlify build)

1. `npm ci` → typecheck → lint (incl. jsx-a11y) → Vitest (unit + golden + property)
2. Build → secret scan of `dist/` → Playwright (mobile + desktop projects, axe) against `vite preview`
3. Push to `main` → Netlify production build (runs the same tests + secret scan; a failure never publishes) → smoke E2E against production; rollback on failure (Deploy Previews off, D2)
4. LLM eval: deferred (D4)

## Decisions

- Vitest + golden files are the backbone, because Mise generates code (SQL, M, DAX, Tableau) and every
  emitter must be snapshot-tested.
- Playwright on iPhone and Pixel profiles + axe-core. Real-device checks before release.
- WCAG 2.2 AA with table fallbacks for every chart and EN + VI `lang` handling.
- The free digit/placeholder validator tests gate any change to the insight prompt or model; the owner re-reviews the VI sample sheet.

## Sources

- Vitest: https://vitest.dev/guide/
- Playwright emulation (devices): https://playwright.dev/docs/emulation
- Playwright accessibility testing with axe: https://playwright.dev/docs/accessibility-testing
- axe-core: https://github.com/dequelabs/axe-core
- fast-check: https://fast-check.dev/
- MSW (Mock Service Worker): https://mswjs.io/docs/
- WCAG 2.2: https://www.w3.org/TR/WCAG22/
- Understanding 2.5.8 Target Size (Minimum): https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html
- WAI tables tutorial: https://www.w3.org/WAI/tutorials/tables/
- ECharts accessibility: https://echarts.apache.org/handbook/en/best-practices/aria/
- MDN `prefers-reduced-motion`: https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion
- Lighthouse 12 (PWA category removed): https://developer.chrome.com/blog/lighthouse-12-0
