---
name: localization-engineering
description: "i18n engineering for Mise: locale files, lang switching, Intl number/date formats, Vietnamese fonts and layout."
when_to_use: "Use when wiring translations, formatting numbers/dates, or fixing text layout in EN/VI."
user-invocable: false
---

# Localization engineering

- Library: a light i18n layer (e.g. `i18next` + `react-i18next`, or a tiny typed `t()`), JSON per
  locale in `src/locales/{en,vi}/`. Type-check keys; CI fails on missing keys in either language.
- Locale choice: saved preference → `navigator.languages` (`vi*` → vi) → en. Toggle in settings;
  set `document.documentElement.lang`.
- Formatting only with `Intl.NumberFormat` / `Intl.DateTimeFormat` / `Intl.RelativeTimeFormat`
  for `en-US` and `vi-VN` (VND has no decimals; percent with one decimal).
- Parsing user data is separate from display locale: the recipe records the data's decimal and date
  format explicitly.
- Fonts: system stack with Vietnamese coverage; avoid fonts that clip stacked diacritics; line-height ≥ 1.4.
- Layout: VI strings run ~20-30 % longer; no fixed-width buttons; test truncation at 320 px.
- Normalize text to NFC before comparing or storing (macOS/iOS input can produce NFD).
- Kit README and calculated-field descriptions ship in both languages.
