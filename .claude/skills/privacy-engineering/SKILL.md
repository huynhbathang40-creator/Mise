---
name: privacy-engineering
description: "Protect Mise's privacy promise: files stay in the browser, only schema and aggregates go to the AI, PII masking, small-cell suppression, What-we-send panel."
when_to_use: "Use when any data could leave the device, when building the insights payload, or when reviewing logs and telemetry."
user-invocable: false
---

# Privacy engineering

**Promise:** files are processed in the browser only; only the schema and aggregated statistics
are ever sent to an AI. Accounts are optional (D17) and never needed for a core feature; Supabase stores
account data only (`auth.users`, `profiles`), never files, datasets, recipes or insights (D19).
`/api/insights` stays anonymous (D19): no user id travels with a payload.

## The insights payload (the only data that leaves)
- Column names + semantic types (offer "alias column names" → `Column A`).
- Aggregated facts with placeholders; category labels only from columns not flagged as personal.
- PII detection (EN + VI): name, email, phone, ID number (`cmnd`, `cccd`), address, `họ tên`, `sđt`
  → labels replaced by `Item 1..n`.
- **Small-cell suppression:** drop groups with < 5 rows.
- Never raw rows, sample values, example values or the file.
- zod schema on the client **and** in the Function; reject anything extra; size cap (e.g. 16 KB).
- **"What we send" panel** shows the exact JSON; **AI-off toggle** → templates only (D4).

## Elsewhere
- No analytics that capture content; no third-party scripts.
- **CSP `connect-src 'self'` on every page** (ADR 0003). Only `/api/*` and `/auth/v1/*` leave Netlify; `/auth/v1/*`
  carries only email, password or OAuth codes, and the `/learn` self-check says so. If the rewrite fails its test,
  the Supabase origin is allowed **only on `/account` and `/agents`**; the data pages never get it.
- Accounts: the browser never reads `profiles`; the role is read server-side from `public.profiles.role`, never
  `app_metadata` or `user_metadata` (D17). Our code never sends `options.data` / `updateUser({ data })`, so no file
  content can ride in user_metadata (docs/08 §5.4 residual risk); the canary test checks `/auth/v1/*` bodies.
- Payload code (`src/insights/payload/**`), shared schemas (`src/contracts/**`) and network code (`src/app/api/**`)
  are on the Agent Console deny list (ADR 0005).
- Function logs: counts, timings, token usage only — never payload text.
- The Agent Console never receives user datasets.
- Starter Kit and recipes are generated and downloaded locally.
- Review gate: any change to payload shape, logging, storage or network calls needs Security & Privacy sign-off.
