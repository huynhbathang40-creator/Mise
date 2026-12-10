# Apple HIG: Materials (Liquid Glass), Color, Typography: notes for a web PWA

Sources (Apple Human Interface Guidelines, retrieved 2026-12-10):
- Materials: https://developer.apple.com/design/human-interface-guidelines/materials
  (change log: Liquid Glass guidance added 2025-06-09, updated 2025-09-09)
- Color: https://developer.apple.com/design/human-interface-guidelines/color
- Typography: https://developer.apple.com/design/human-interface-guidelines/typography
- Accessibility (contrast table): https://developer.apple.com/design/human-interface-guidelines/accessibility

Mise is a web app, so these are translated into CSS; the SwiftUI/UIKit APIs the HIG names
(`glassEffect`, `Material`, `UIVibrancyEffect`) don't exist on the web. "Liquid Glass-style" here
means: translucent blurred functional layer + legibility fallbacks, not a copy of Apple's assets.

## Materials / Liquid Glass
- Liquid Glass is a **functional layer for controls and navigation** (tab bars, sidebars, toolbars)
  that floats above content; content scrolls and peeks through beneath it.
- **Don't use Liquid Glass in the content layer.** Use standard materials there (e.g. backgrounds).
  Exception: transient controls (sliders, toggles) take a glass look while being activated.
- **Use it sparingly**: overuse distracts from content. Limit it to the most important functional elements.
- Two variants: **regular** (blurs and adjusts luminosity for legibility; use for text-heavy
  components such as alerts, sidebars, popovers; most system components) and **clear** (highly
  translucent; only over visually rich backgrounds such as photos/video).
- For clear glass over **bright** content, add a **dark dimming layer of 35% opacity**; not needed
  over dark content.
- System settings (reduce transparency, increase contrast) change glass appearance: provide fallbacks.
- Standard materials (iOS): ultra-thin, thin, regular (default), thick. Thicker = more opaque =
  better contrast for fine text; thinner keeps more context. Choose by **semantic use**, not by
  the tint it happens to give.
- Use vibrant (high-contrast) label colors on materials; avoid the lowest-contrast (quaternary)
  label level on thin/ultra-thin materials.

## Color
- **Don't use the same color to mean different things** (e.g. accent for interactive *and* static text).
- Every color must work in **light, dark, and increased-contrast** (light and dark) variants;
  provide both light and dark even if you ship one appearance, for glass adaptivity.
- **Don't rely on color alone** for status or interactivity: add text, shape, or icon.
- Don't redefine semantic colors (no separator color as text color).
- Liquid Glass has no inherent color; it takes color from content behind it. Apply color
  **sparingly**: reserve tint for primary actions/status, tint the **background** of a prominent
  button (not its label), and don't tint the background of many controls.
- Over colorful content, prefer monochrome toolbars/tab bars. Keep the resting state (top of the
  scroll) legible.
- Consider cultural meaning of colors (red ≠ danger everywhere: in Vietnam red is also luck/celebration,
  so pair red status with an icon and words).

## Typography (iOS, "Large" = default Dynamic Type size)
| Style | Weight | Size pt | Leading pt |
|---|---|---|---|
| Large Title | Regular | 34 | 41 |
| Title 1 | Regular | 28 | 34 |
| Title 2 | Regular | 22 | 28 |
| Title 3 | Regular | 20 | 25 |
| Headline | Semibold | 17 | 22 |
| Body | Regular | 17 | 22 |
| Callout | Regular | 16 | 21 |
| Subhead | Regular | 15 | 20 |
| Footnote | Regular | 13 | 18 |
| Caption 1 | Regular | 12 | 16 |
| Caption 2 | Regular | 11 | 13 |

- iOS default text size **17 pt, minimum 11 pt**. Thin weights need larger sizes.
- Support enlarging text to **at least 200%** (Accessibility page). On the web: sizes in `rem`, no
  fixed heights on text containers, layout that reflows.
- SF Pro is the iOS system font; on the web use `font-family: system-ui, -apple-system, ...` rather
  than shipping SF (its license restricts use to Apple platforms). Vietnamese stacked diacritics
  (ế, ộ, ữ) need the leading from the table (≈1.3×) or more; never `line-height: 1`.

## Contrast (Accessibility page; WCAG AA values used by Accessibility Inspector)
| Text size | Weight | Minimum ratio |
|---|---|---|
| up to 17 pt | all | 4.5:1 |
| 18 pt | all | 3:1 |
| all | bold | 3:1 |
Check **both** light and dark appearances.

## Found by running examples/01 (2026-12-10)
Contrast must be measured on glass **composited over the worst content that can scroll beneath it**
(white and black). With a 72%-opaque glass fill, secondary labels fell to 3.3:1 (light) and 3.1:1
(dark). Mise's regular glass therefore uses **85% opacity** (`#FFFFFFD9` / `#1C1C1ED9`) plus blur;
the blur only helps, so the check ignores it and stays conservative. Clear (more translucent)
glass is reserved for controls without small text, matching the HIG's regular/clear split.
