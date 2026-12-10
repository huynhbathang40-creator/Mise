# Playwright: device emulation and accessibility testing

Retrieved 2026-12-10. Versions in this repo's harness: playwright 1.63.0 (preinstalled),
@axe-core/playwright 4.14.1, axe-core 4.14.1.

Sources:
- Playwright, "Emulation": https://playwright.dev/docs/emulation
- Playwright, "Accessibility testing": https://playwright.dev/docs/accessibility-testing
- Device registry: https://github.com/microsoft/playwright/blob/main/packages/isomorphic/deviceDescriptorsSource.json

## Emulation

- `devices['iPhone 13']`, `devices['Pixel 7']` etc. set the user agent, screen size, viewport,
  `hasTouch` and `isMobile`. Spread them into `browser.newContext({...devices[name]})` or
  `use: {...devices[name]}` in a project.
- Override properties **after** the spread (`viewport`, `isMobile`), because the device sets them.
- Device descriptors assume a platform ("Desktop Chrome" sends a Windows UA). Set
  `userAgent: undefined` to use the host's own UA.
- Context options: `locale`, `timezoneId`, `permissions`, `geolocation`, `colorScheme`
  (`light|dark|no-preference`), `reducedMotion` (`reduce|no-preference`), `forcedColors`
  (`active|none`), `contrast` (`more|no-preference`), `offline`, `javaScriptEnabled`.
  `page.emulateMedia({...})` changes them for one page.
- **Locale and timezone change the browser only, not the Node test runner.** Set `TZ` for the runner.
- Offline emulation covers navigations, `fetch`, XHR and WebSockets (not WebRTC).
  Use it to test Mise's service worker.

Suggested Mise projects (`playwright.config.ts`):

```ts
import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  projects: [
    { name: 'iphone', use: { ...devices['iPhone 13'] } },   // runs WebKit
    { name: 'pixel',  use: { ...devices['Pixel 7'] } },     // runs Chromium
    { name: 'vi-dark', use: { ...devices['Pixel 7'], locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh',
                               colorScheme: 'dark', reducedMotion: 'reduce' } },
  ],
});
```

## Accessibility testing with axe

- `new AxeBuilder({ page }).analyze()` scans the page **in its current state**. Open menus or
  sheets and `waitFor()` them first.
- `.include(sel)` / `.exclude(sel)`. Exclude removes the element **and all descendants** from
  **all** rules, so use it sparingly.
- `.withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa'])` limits the scan to WCAG A/AA rules.
  Mise adds `'wcag22aa'`.
- `.disableRules(['duplicate-id'])` for a known rule-wide problem.
- For known issues, don't snapshot the whole `violations` array (it contains rendered HTML and
  is fragile). Snapshot a **fingerprint**: `{rule: v.id, targets: v.nodes.map(n => n.target)}`.
- Attach the full results with `testInfo.attach('accessibility-scan-results', {...})`.
- Share config through a fixture (`test.extend({ makeAxeBuilder })`).
- Disclaimer from the docs: automated scans find only some problems. Mise also needs manual
  VoiceOver/TalkBack passes.

## Gotchas found by running the examples

1. **Native `<input type=file>` is about 21px tall** in Chromium on a phone profile. axe doesn't flag
   it (its `target-size` rule only enforces 24×24 with spacing exceptions). Mise's own 44pt check
   caught it. Style the input or the label to 44px (`examples/01`).
2. **Chromium resolves `Asia/Ho_Chi_Minh` to the alias `Asia/Saigon`** in
   `Intl.DateTimeFormat().resolvedOptions().timeZone`. Never assert the exact zone string (`examples/02`).
3. `vi-VN` formats as `1.234.567,891` and `2.690.000 ₫` (the space before ₫ is a no-break space:
   match it with `\s?`, not a literal space).
4. Writing a golden file by hand-checking the output found an **unescaped measure reference**
   (`[Total Revenue [VND]]`). Golden files are only useful if someone reads them once
   (`examples/03`).

## Examples

- `examples/01-axe-on-phones.playwright.cjs`: axe WCAG A/AA/2.2 on iPhone 13 and Pixel 7, with
  a good page at 0 violations, a bad page caught, a fingerprint helper and a 44pt target check.
- `examples/02-emulate-vi-dark-reduced-motion.playwright.cjs`: vi-VN number/currency/date and
  time zone, dark mode, reduced motion.
- `examples/03-golden-file.test.mjs`: golden-file tests with `node --test`, `UPDATE_GOLDEN=1`
  to regenerate.
