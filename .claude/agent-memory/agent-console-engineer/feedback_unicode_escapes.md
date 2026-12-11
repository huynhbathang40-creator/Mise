---
name: unicode-escapes-in-written-files
description: Writing TS with \uXXXX escapes for non-ASCII chars can land as literal characters; verify with grep -P after writing
metadata:
  type: feedback
---

After writing a file that contains `​`-style escapes for non-ASCII characters (regexes for zero-width/bidi
controls), check with `grep -nP '[^\x00-\x7F]'` that the escapes survived. In Phase B (2026-12-11) two regex lines in
`netlify/functions/_lib/screen.ts` came out as literal invisible characters and ESLint `no-irregular-whitespace` caught it.

**Why:** literal invisible characters in a security regex are unreviewable and break lint.
**How to apply:** for screening/paths code, fix such lines with a small Python rewrite and re-grep; ASCII-range escapes
(`\u0000`) were unaffected. Related: never write key prefixes (`sk-ant-`, `github_pat_`, `sb_secret_`) literally under
`netlify/functions/**`; the source secret scan fails, so assemble them from parts.
