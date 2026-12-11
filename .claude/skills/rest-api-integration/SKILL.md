---
name: rest-api-integration
description: "Integrate external REST APIs from Netlify Functions for Mise, especially the World Bank Indicators API: pagination, error shapes, caching, retries."
when_to_use: "Use when calling the World Bank API or any external HTTP API from a Function."
user-invocable: false
---

# External REST API integration (World Bank first)

World Bank Indicators API v2 — free, **no key** (`docs/10`):
`https://api.worldbank.org/v2/country/{vn;th}/indicator/{CODE}?format=json&date=2000:2024&per_page=1000&page=N`
- Response: `[ {page, pages, per_page, total, lastupdated}, [ {indicator, country, countryiso3code, date, value, unit, obs_status, decimal} ] ]`.
- **Errors can come back with HTTP 200** as `[{"message":[{"id":"120","value":"Invalid value"}]}]`: check the shape.
- Several indicators need `source=2`; URL ≤ 4,000 chars; no server-side sorting; `/v2/vi/...` for VI names.

## Proxy rules (`/api/worldbank?sample=<id>`)
- **Whitelisted sample ids only** (asean-economy, vietnam-population, internet-mobile, co2-gdp);
  never forward arbitrary URLs (no open proxy).
- Follow `pages`, flatten to CSV `country,iso3,indicator,year,value`, return `text/csv` (< 6 MB).
- Cache: Netlify Blobs store `wb-cache` (store names cannot contain `/`), key `{sample}`, 24 h +
  `Cache-Control: public, max-age=86400`. The service worker may also keep these responses offline: the only
  `/api/*` cache exception (D16).
- Timeouts (10 s per request), 2 retries with backoff on 5xx/network, then serve stale cache.
- Validate responses with zod; log failures without user data.
- Attribution everywhere: "Source: World Bank, World Development Indicators, CC BY 4.0".
- *(verify the current CO2 indicator code before shipping that sample.)*
