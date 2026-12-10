# 10: Sample datasets from the World Bank Indicators API

The user found this API in the directory at https://mcp-api.netlify.app/ (a catalogue of free APIs,
MCP servers and setup guides). The World Bank Indicators API v2 is **free and needs no key**.

## Call structure

Base: `https://api.worldbank.org/v2/`

```
https://api.worldbank.org/v2/country/{codes}/indicator/{indicator}?format=json&date=2000:2023&per_page=1000&page=1
```

| Parameter | Meaning |
|---|---|
| `country/{codes}` | ISO2/ISO3 codes joined with `;` (`vn;th;id`), or `all` |
| `indicator/{code}` | e.g. `NY.GDP.MKTP.CD`. Up to 60 indicators joined with `;`, but then `source=` is **required** (for example `source=2` = WDI). |
| `format=json` | JSON (the default is XML). `jsonstat` is also available. |
| `date=2000:2023` | Year range. Months (`2012M01:2012M08`), quarters (`2013Q1:2013Q4`) and `YTD:2013` also work. |
| `mrv=N` / `mrnev=N` | Most recent N values / most recent N non-empty values |
| `per_page` / `page` | Default 50 per page. Page through using the metadata in the response. |
| `gapfill=Y`, `frequency=M|Q|Y` | Used together with `mrv` |
| Localized | Prefix a language: `/v2/vi/country/vn` gives Vietnamese country names where available |
| Limits | 1,500 characters between slashes, 4,000 characters per URL. **No sorting.** |
| Downloads | `downloadformat=csv|xml|excel` returns a **ZIP** |

JSON response shape: `[ {page, pages, per_page, total, sourceid, lastupdated}, [ {indicator:{id,value}, country:{id,value}, countryiso3code, date, value, unit, obs_status, decimal}, ... ] ]`.
Errors come back as a message object (for example id 120 "Invalid value"), sometimes with HTTP 200, so
check the shape.

## Sample datasets for Mise (curated)

| Sample | Indicators | Why it is a good demo |
|---|---|---|
| "ASEAN economy" | `NY.GDP.MKTP.CD` (GDP, current US$), `NY.GDP.PCAP.CD` (GDP per capita), `NY.GDP.MKTP.KD.ZG` (GDP growth %) for `vn;th;id;my;ph;sg;kh;la;mm;bn`, 2000–latest | Trend + breakdown + top N. Has real missing values (good for the Health Score). |
| "Vietnam population" | `SP.POP.TOTL`, `SP.URB.TOTL.IN.ZS` (urban %), `SP.DYN.LE00.IN` (life expectancy) | Simple time series for a first try |
| "Internet and mobile" | `IT.NET.USER.ZS`, `IT.CEL.SETS.P2` for ASEAN | Outliers + growth insights |
| "CO₂ vs GDP" | `EN.GHG.CO2.PC.CE.AR5` *(verify the current CO₂ indicator code, since WDI renamed some)*, `NY.GDP.PCAP.CD` | Scatter / relationship chart |

Ship each as an indicator spec (JSON) in the app. Show the indicator names and source attribution
("Source: World Bank, World Development Indicators, CC BY 4.0") on the sample card and in the kit README.

## Fetching (via a Function)

The CSP is `connect-src 'self'`, so the browser calls **our** proxy, `/api/worldbank?sample=asean-economy`:
- The Function builds the URL from a **whitelisted sample id** (no arbitrary URLs, so it is not an
  open proxy), follows `pages`, flattens the result to CSV rows
  `country, iso3, indicator, year, value`, and returns CSV (well under 6 MB).
- It caches in Netlify Blobs (`wb-cache/{sample}`, 24 h) and with `Cache-Control: public, max-age=86400`
  so the CDN serves repeats. The data changes only a few times a year.
- The browser loads the CSV into DuckDB exactly like a user file, so the sample also exercises the full
  pipeline. Pivot to wide format (one column per indicator) with DuckDB `PIVOT` for the dashboard.
- Because the API offers JSONP and the docs do not mention CORS, the server-side proxy also avoids
  any CORS uncertainty. *(verify CORS headers if a direct browser call is ever wanted.)*

## Decisions

- 3–4 curated samples via a whitelisted, cached proxy Function. The CSV goes through the normal pipeline.
- Show the World Bank attribution (CC BY 4.0) in the app and in the Starter Kit.

## Sources

- World Bank API basic call structures: https://datahelpdesk.worldbank.org/knowledgebase/articles/898581-api-basic-call-structures
- World Bank API developer information: https://datahelpdesk.worldbank.org/knowledgebase/topics/125589-developer-information
- World Bank API error codes: https://datahelpdesk.worldbank.org/knowledgebase/articles/898620-api-error-codes
- World Bank data terms of use (CC BY 4.0): https://www.worldbank.org/en/about/legal/terms-of-use-for-datasets
- API directory where the user found it: https://mcp-api.netlify.app/
- DuckDB PIVOT: https://duckdb.org/docs/stable/sql/statements/pivot
