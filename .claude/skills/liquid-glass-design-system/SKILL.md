---
name: liquid-glass-design-system
description: "Mise's Apple Liquid Glass-inspired visual design system for the web: tokens, materials, type, color, motion, dark mode."
when_to_use: "Use when creating or applying visual styles, tokens, components, icons or chart themes."
user-invocable: false
---

# Liquid Glass-inspired design system (web)

Inspired by Apple's Liquid Glass material (translucent, light-refracting layers over content),
adapted to the web and to accessibility. Do not copy Apple assets, SF Symbols or trademarks.

## Tokens (CSS custom properties, `src/styles/tokens.css`)
- Color: semantic roles (`--bg`, `--surface-glass`, `--text`, `--text-secondary`, `--accent`,
  `--success`, `--warning`, `--danger`), light + dark; accent `#1f6f5c` (theme_color).
  Health bands: green ≥ 90, amber 70-89, red < 70 **always paired with text/icons**.
- Material: `--glass-blur: 20px; --glass-tint: color-mix(in oklab, var(--bg) 70%, transparent);`
  `backdrop-filter: blur() saturate(180%)` with a **solid fallback** (`@supports not (backdrop-filter...)`)
  and under `prefers-reduced-transparency: reduce`.
- Type: system stack (`-apple-system, system-ui, "Segoe UI", Roboto, "Noto Sans", sans-serif`) that
  renders Vietnamese diacritics; dynamic sizes with `rem`; line-height ≥ 1.4 for VI stacked marks.
- Radius 12/16/24, spacing 4-pt grid, elevation via layered translucency, not heavy shadows.
- Motion: 200-300 ms spring-like easing; disable under `prefers-reduced-motion`.

## Rules
- Text on glass must still meet **4.5:1** (3:1 for large text and UI parts) against the worst
  background behind it; add a tint layer when needed.
- Glass for chrome (tab bar, sheets, toolbars); solid surfaces for dense data (tables, charts).
- Provide chart themes (ECharts light/dark) from the same tokens.
- Components: Button, Card, Sheet, TabBar, Chip, Toggle, ScoreRing, IssueCard, KPI card, Toast.
