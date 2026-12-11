---
name: sandbox-worldbank-blocked
description: The build sandbox cannot reach api.worldbank.org (proxy 403), so live World Bank checks must be done by the owner or QA, not by Bao
metadata:
  type: reference
---

In the Claude Code sandbox the agent proxy refuses `api.worldbank.org:443` with HTTP 403 (connect_rejected). Curl probes
return nothing, and the proxy notice says not to test other hosts.

**Why:** the sandbox network policy, seen during the Phase B sample build (2026-12-11). Live indicator-code checks and
real-response fixtures therefore cannot be captured here.

**How to apply:** verify indicator codes with WebSearch (the WB databank metadata pages) and flag any unverified code in
the Handoff. The `co2-gdp` sample uses EN.ATM.CO2E.PC, confirmed by search but not against the live API, so QA must
check it before release. Do not retry the probe or try other hosts.
