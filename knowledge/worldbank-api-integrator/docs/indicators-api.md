# World Bank Indicators API v2 reference notes

Retrieved: 2026-12-10

## Basic call structures
Source: https://datahelpdesk.worldbank.org/knowledgebase/articles/898581-api-basic-call-structures
- Base: `https://api.worldbank.org/v2/`. **Free, no API key.**
- Pattern: `country/{codes}/indicator/{code}?format=json&date=YYYY:YYYY&per_page=N&page=N`
- `country/{codes}`: ISO2 or ISO3 codes joined with `;` (`vn;th`), or `all`.
- Several indicators can be joined with `;` (up to 60), but then the **`source=` parameter is required** (for example `source=2` for WDI).
- `format=json` is needed: the default is XML. `jsonstat` is also offered.
- `date=2000:2023`; months `2012M01:2012M08`; quarters `2013Q1:2013Q4`; `YTD:2013`.
- `mrv=N` gives the most recent N values. `mrnev=N` gives the most recent N **non-empty** values. `gapfill=Y` and `frequency=M|Q|Y` go with `mrv`.
- `per_page` defaults to 50. Page through the results with `page`.
- Localized names: prefix a language code, for example `/v2/vi/country/vn`.
- Limits: 1,500 characters between slashes and 4,000 characters per URL. **There is no sorting parameter.**
- `downloadformat=csv|xml|excel` returns a **ZIP**. Mise uses JSON instead.

## Response shape (real response captured 2026-12-10)
Request: `https://api.worldbank.org/v2/country/vn;th/indicator/SP.POP.TOTL?format=json&date=2021:2022&per_page=3`
```json
[{"page":1,"pages":2,"per_page":3,"total":4,"sourceid":"2","lastupdated":"2026-11-11"},
 [{"indicator":{"id":"SP.POP.TOTL","value":"Population, total"},"country":{"id":"TH","value":"Thailand"},
   "countryiso3code":"THA","date":"2022","value":71735329,"unit":"","obs_status":"","decimal":0}, ...]]
```
- Element 0 is paging metadata (`page`, `pages`, `per_page`, `total`, `lastupdated`). Element 1 is the observations.
- `date` is a **string** and `value` can be `null` (a missing observation). Rows come in API order, not sorted.
- The full fixture is in `../examples/fixtures/`.

## Error codes
Source: https://datahelpdesk.worldbank.org/knowledgebase/articles/898620-api-error-codes
| Code | Response | Meaning |
|---|---|---|
| 105 | 503 Service currently unavailable | temporary, so retry with backoff |
| 110 | 404 API Version not found | |
| 111 | 404 Format not found | |
| 112 | 404 Method not found | |
| 115 | 404 Missing required parameter | |
| 120 | 404 Parameter "XXX" has an invalid value | for example a wrong indicator code |
| 140 | 400 Endpoint not found | |
| 150 | 400 Language not yet supported | |
| 160 | 400 Filtering on an indicator value needs a date range | |
| 199 | 500 Unexpected error | retry once, then serve the cached copy |
- API v1 was fully discontinued on 2020-06-19 and returns "Resource not found". Use v2.
- In the JSON format, errors arrive as a body like `[{"message":[{"id":"120","key":"Invalid value","value":"..."}]}]`.
  Mise's tests treat **any body whose first element has `message`** as an error, whatever the HTTP status.
  (The live error response could not be captured this session because the request timed out. The shape follows the error-code
  page and is pinned by a fixture.)

## Terms
- WDI data is CC BY 4.0: https://www.worldbank.org/en/about/legal/terms-of-use-for-datasets.
  Always show "Source: World Bank, World Development Indicators (CC BY 4.0)".
