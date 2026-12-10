---
name: bilingual-en-vi-writing
description: "Write clear English and natural Vietnamese for Mise: insights with placeholders, Learn mode, UI and error copy."
when_to_use: "Use when writing any user-facing text, insight templates or translations."
user-invocable: false
---

# Bilingual EN/VI writing

- Write **both languages natively**, not word-for-word. Vietnamese: natural business register,
  correct diacritics (NFC normalized), common data terms people actually use
  ("dữ liệu bị thiếu", "trùng lặp", "giá trị ngoại lai", "doanh thu").
- Keep BI product terms in English where users expect them (Power BI, Tableau, DAX, Power Query),
  optionally with a VI gloss on first use.
- **Insight sentences:** placeholders for every number/date (`{{v1}}`, `{{pct}}`, `{{period}}`);
  **no digits** in templates or model output; the app formats with `Intl` (`vi-VN`: `1.234.567,5`;
  dates `dd/MM/yyyy`).
- Each insight kind has a **template sentence in EN and VI** that works without AI (fallback and
  AI-off mode).
- Tone: plain, short (≤ 25 words per sentence), active voice, no hype, no blame ("Some dates use two
  formats" not "Your data is wrong").
- Copy lives in `src/locales/{en,vi}/*.json` with stable keys; ICU plurals for EN; VI has no plural forms.
- Owner review (D4): produce a sample sheet (key, EN, VI, context) for the owner, a native
  speaker; apply their corrections as the source of truth.
