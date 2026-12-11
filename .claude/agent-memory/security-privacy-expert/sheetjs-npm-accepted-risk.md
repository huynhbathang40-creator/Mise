---
name: sheetjs-npm-accepted-risk
description: Phase A gate (2026-12-11) accepted npm xlsx@0.18.5 as Medium risk because cdn.sheetjs.com is blocked; mitigations in docs/08 "Phase B build checklist" item 12
metadata:
  type: project
---
cdn.sheetjs.com is blocked by this environment's proxy (403), so Phase B uses npm `xlsx@0.18.5`, which has
CVE-2023-30533 (prototype pollution on read, fixed 0.19.3) and CVE-2024-22363 (ReDoS, fixed 0.20.2, unverified).
Accepted at the Phase A gate as Medium with mitigations: dedicated per-file XLSX worker terminated after parse,
timeout, size/row caps, no HTML/formula parsing, npm audit exception for those two ids only.

**Why:** owner approved building now; no other SheetJS source is reachable.
**How to apply:** at every release review check the mitigations are implemented and re-check whether the CDN is
reachable so we can move to the official tarball (>= 0.20.3). The `web-app-security` skill still says "SheetJS from
the official CDN tarball" until meta-agent updates it.
