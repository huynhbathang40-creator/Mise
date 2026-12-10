---
name: accessibility-wcag
description: "WCAG 2.2 AA for Mise: contrast, targets, focus, screen readers, charts with tables, reduced motion, language tags."
when_to_use: "Use when designing, building or testing any UI."
user-invocable: false
---

# Accessibility (WCAG 2.2 AA)

- **Contrast:** 4.5:1 text, 3:1 large text, icons and UI boundaries; check on glass over worst-case backgrounds.
- **Targets:** ≥ 24×24 CSS px (2.5.8); we use 44×44 for primary touch targets.
- **Focus:** visible focus ring, not obscured by sticky bars (2.4.11); logical order; skip link.
- **Keyboard:** every action works without a mouse; drag-drop has a file-picker alternative (2.5.7).
- **Screen readers:** semantic HTML first; `aria-live="polite"` for progress and score results;
  issue cards are headings + lists; dialogs trap focus and restore it.
- **Charts:** ECharts `aria` + decal; every chart has a **"View as table"** toggle and a text
  summary; color is never the only signal (health bands get labels).
- **Language:** `<html lang>` switches `en`/`vi`; mixed snippets get `lang` on the element.
- **Motion and transparency:** honour `prefers-reduced-motion` and `prefers-reduced-transparency`.
- **Errors:** described in text, linked to the field, with a fix (3.3.1/3.3.3).
- **Auth (console):** no cognitive tests; allow password managers (3.3.8).
- **Tests:** axe-core in Playwright on every route (iPhone + Pixel profiles), plus a manual
  VoiceOver/TalkBack pass before release.
