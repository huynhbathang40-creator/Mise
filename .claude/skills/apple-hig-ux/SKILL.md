---
name: apple-hig-ux
description: "Apple Human Interface Guidelines applied to Mise's web PWA: flows, navigation, touch targets, feedback, progressive disclosure."
when_to_use: "Use when designing user flows, screens, interactions, empty/error states or onboarding for Mise."
user-invocable: false
---

# Apple HIG UX for a web PWA

Reference: https://developer.apple.com/design/human-interface-guidelines/

## Core flow (no account needed, no pricing)
Drop/pick file (or a World Bank sample) → Health Score + issues (Learn mode) → Auto-Clean with
before/after → Dashboard + insights → Starter Kit download → save recipe for next month.
Accounts are optional (D17): log in / sign up / Continue with Google live outside this flow and never
block it. Ambiguous dates (D13) add a confirm-order step before Auto-Clean.

## Principles
- **Clarity, deference, depth:** content first; chrome recedes. One primary action per screen.
- **Navigation:** tab bar on phones (Check, Clean, Dashboard, Kit, Learn), max 5; large titles;
  back behaves predictably; state survives reloads (IndexedDB).
- **Touch:** targets ≥ 44×44 pt (WCAG 2.2 minimum 24×24 CSS px; we use 44); thumb-reachable
  primary actions at the bottom; respect safe areas (`env(safe-area-inset-*)`).
- **Feedback:** progress for every step > 300 ms (parsing, profiling); never a frozen UI
  (work runs in the worker); undo instead of confirm dialogs where possible.
- **Progressive disclosure:** score first, then issue cards, then "Why it matters" (Learn), then SQL.
- **Errors:** say what happened, why, and what to do, in EN/VI; show the size limits (D8) up front.
- **Privacy as UX:** a visible "Processed on your device" badge, the "What we send" panel and the
  AI-off toggle (D4).
- **Install:** Android install button via `beforeinstallprompt`; iOS one-time
  "Share → Add to Home Screen" hint.
- Deliverables: user flows (Mermaid), screen specs with states (empty, loading, error, success),
  copy keys for the Insight Writer, acceptance criteria for QA.
