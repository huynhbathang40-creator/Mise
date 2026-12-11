---
name: tooling-gotchas
description: Write tool turns  / /﻿ escapes into raw characters (breaks regex literals, trips no-irregular-whitespace); vitest -u may run the whole suite
metadata:
  type: feedback
---

After writing TS with ` `, ` `, `\u0085`, ` `, ` `, `﻿` etc. inside strings or regex literals, grep for raw
characters (`grep -nP '[\x{2028}\x{2029}\x{feff}\x{00a0}]'`) and convert them back with perl; raw U+2028 inside a regex literal
is a TypeScript syntax error and raw NBSP/BOM fail eslint `no-irregular-whitespace`.

**Why:** happened on 2026-12-11 building src/gen (5 files broke at once).
**How to apply:** check right after every Write that contains Unicode escapes. Also: `npx vitest run -u <path>` ran the
whole suite once, so only use `-u` when no other owner's snapshot is failing (other agents work in parallel in this repo).
