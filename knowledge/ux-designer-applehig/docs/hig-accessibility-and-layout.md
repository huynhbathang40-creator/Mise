# Apple HIG: Accessibility and Layout: notes for Mise's flows

Sources (Apple Human Interface Guidelines, retrieved 2026-12-10):
- Accessibility: https://developer.apple.com/design/human-interface-guidelines/accessibility
- Layout: https://developer.apple.com/design/human-interface-guidelines/layout
Mise is a web PWA, so each rule is followed by how it applies here.

## Accessibility principles
An accessible interface is **intuitive** (familiar, consistent interactions), **perceivable** (never
one channel only: sight, hearing, speech or touch) and **adaptable** (respects system settings).

### Vision
- Let people enlarge text **at least 200%**. iOS default text 17 pt, minimum 11 pt. → `rem` sizes,
  no fixed-height text boxes, reflow instead of truncation.
- Contrast (WCAG AA as used by Accessibility Inspector): ≤17 pt text 4.5:1; 18 pt+ or bold 3:1.
  Check light **and** dark. If defaults can't meet it, the Increase Contrast setting must.
- **Convey information with more than color**: shapes, icons, text. Health Score bands get a word
  and an icon, not just red/amber/green. Let people adjust chart colors where possible.
- Describe the UI for **VoiceOver**: every control and chart has a label (web: accessible names,
  `aria-label`, a data table behind each chart).

### Mobility
| Platform | Default control size | Minimum |
|---|---|---|
| iOS, iPadOS | **44×44 pt** | 28×28 pt |
| macOS | 28×28 pt | 20×20 pt |
- **Spacing matters as much as size**: about **12 pt** padding around bezeled elements, about
  **24 pt** around elements without a bezel.
- Use **simple gestures** for frequent actions; **offer on-screen alternatives** to every gesture
  (swipe-to-delete also has a Delete button).
- Support keyboard-only use (Full Keyboard Access), Voice Control (label everything), Switch Control.

### Cognitive
- Keep actions simple and consistent; prefer familiar system behaviours over custom gestures.
- **Minimize time-boxed UI**: no auto-dismissing toasts for anything people must read or act on;
  dismiss by an explicit action.
- No autoplay without controls.
- **Reduce Motion**: cut automatic/repeating animation, zoom, scaling, peripheral motion; tighten
  springs; replace x/y/z transitions with fades; don't animate into or out of blurs.
- Assistive Access guidance worth copying: one interaction per screen for multistep flows, and
  **confirm twice before hard-to-recover actions** (deleting a recipe). Mise prefers Undo where
  it can, and a confirmation where Undo is impossible.

## Layout
- **Order content by importance**: top and leading side first (reading order). → Health Score and
  the one primary action at the top; details below.
- Align to make scanning easy; **indentation conveys hierarchy** (indented = subordinate).
- **Differentiate controls from content**: controls on the glass layer, content scrolling beneath;
  extend background content under bars.
- **Adapt gracefully**: respect **safe areas** (Dynamic Island, home indicator, toolbars) and margins;
  keep functionality the same at every size; only the amount visible changes (tab bar on phone →
  sidebar on wide screens). → `viewport-fit=cover` + `env(safe-area-inset-*)` padding.
- Consider every size-class combination (portrait/landscape, split view); don't lock orientation.
