# Vite: env variables and modes (keeping secrets out of the bundle)

Source: https://vite.dev/guide/env-and-mode (retrieved 2026-12-10). Harness version: vite 8.4.2.

- `import.meta.env` constants are **statically replaced at build time**. Built-ins: `MODE`,
  `BASE_URL`, `PROD`, `DEV`, `SSR`. `if (import.meta.env.DEV) {...}` is tree-shaken from production.
- Only variables prefixed **`VITE_`** reach client code (`envPrefix` can change the prefix; never set
  it to `''`). Values are always **strings**: convert `"true"`/`"123"` yourself.
- The docs warn: `VITE_*` must **not** contain secrets (API keys); they are bundled into the
  source. Use serverless functions for secrets. Mise: `ANTHROPIC_INSIGHTS_KEY`, `ANTHROPIC_AGENT_KEY`,
  `GITHUB_TOKEN` exist only as Netlify env vars read by Functions (no Supabase secret or JWT secret exists at
  all, D17; the only `VITE_` values are the public `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`). Never prefix them `VITE_`.
  On the Netlify Free plan env vars are visible to the build too (no scopes), so the
  `VITE_`-only rule plus a bundle scan (examples/02) is the protection.
- Files: `.env`, `.env.local` (git-ignored), `.env.[mode]`, `.env.[mode].local`. Mode-specific
  wins over generic; variables already in the process environment win over all files. `.env`
  is read at startup: restart the dev server after edits. Add `*.local` to `.gitignore`.
- `$` in values expands (`dotenv-expand`); escape as `\$`.
- Types: augment `ImportMetaEnv` in `src/vite-env.d.ts` (no `import` statements in that file, or the
  augmentation breaks); `strictImportMetaEnv` makes unknown keys a type error.
- HTML: `%VITE_X%` is replaced in `index.html`; unknown names are left as-is.
- Modes: `dev` → `development`, `build` → `production`; `--mode staging` loads `.env.staging`.
  `NODE_ENV` and mode are separate (`vite build --mode development` still has `NODE_ENV=production`).
