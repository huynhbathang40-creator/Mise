# Mise UX flow specs

Owner: `ux-designer-applehig` (Wren). Task UX1 in [build-plan.md](../build-plan.md). Status: draft for review, no app code yet.

| File | Covers | Decisions |
|---|---|---|
| [01-date-order-confirmation.md](01-date-order-confirmation.md) | Confirming day/month order for ambiguous dates before Auto-Clean, recipe record, replay | D13, D14, D8 |
| [02-optional-accounts.md](02-optional-accounts.md) | Sign up, log in, log out, forgot password, Continue with Google, `/agents` for non-owners | D17, D1, D11, D15 |
| [03-screens.md](03-screens.md) | End-to-end flow, every route's screen, states, components, QA criteria | D4, D6, D8, D13, D17 |

## Conventions used in these specs

- **Copy keys** are `area.screen.element`, flat, stable. Insight Writer (task IW1) fills EN and VI. A key's "Seed EN"
  is a design draft only, written so the screen can be judged. VI is left empty on purpose. UI copy may hold
  placeholders such as `{column}` or `{n}` (ICU). Numbers and dates in copy are always placeholders formatted by the app
  with `Intl` (`vi-VN`: `dd/MM/yyyy`, `1.234,5`).
- **Acceptance criteria** have ids (`DO-1`, `AC-1`...) so QA can map each one to a Playwright test and an axe check.
- **Targets**: 44 x 44 CSS px for every control, at least 12 px between neighbouring bezeled controls (HIG), safe-area padding.
- **Never**: pricing or payment screens, auto-dismissing messages that carry information or an action, confirm
  dialogs where Undo works.
- **Privacy**: user files, rows and sample values never leave the device. Sample values in the date-order step are
  shown locally only and are never sent to `/api/insights`.
- Mermaid diagrams render on GitHub.
