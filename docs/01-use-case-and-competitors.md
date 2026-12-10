# 01: Use case and competitors

## The use case

People who build reports in Power BI or Tableau spend much of their time on **data prep**:
fixing types, removing duplicates, filling blanks and taming outliers. They then
re-do the same steps every month when a new export arrives. Mise targets:

- **Business and data analysts and students** (including Vietnamese-speaking users) who get
  messy CSV/Excel exports from ERPs, POS systems, Google Forms or accounting tools and must
  turn them into a Power BI or Tableau report.
- **Small-business owners** who want a quick, trustworthy look at a spreadsheet on their
  phone without uploading company data to a cloud AI.
- **Learners** who want to understand *why* data quality matters (Learn mode).

The core job: *"Make this file ready for my BI tool, show me what is wrong with it, and
let me repeat the same prep next month."*

## Competitor scan

| Product | What it does | Where data goes | Cost / access | Gaps for Mise's user |
|---|---|---|---|---|
| **Julius AI** | Chat-based "AI data analyst". Upload a spreadsheet or connect a database, ask questions, get code-backed analysis and charts. It now also builds reports, dashboards and slides. Connects to Google Drive, OneDrive, SharePoint, Snowflake, BigQuery and Postgres. SOC 2 Type II. | Uploaded to Julius's cloud | Free tier. Plus $20, Pro $45, Business $450 per month (monthly billing, Dec 2026) *(verify)* | Data leaves the device. The answer is a chat result, not a reusable prep recipe. No Power Query, DAX or Tableau export. No Vietnamese focus. |
| **Polymer** | Turns spreadsheets and marketing/e-commerce data (Shopify, ads, Sheets, CSV) into AI-assisted dashboards and embeddable reports | Polymer cloud | Starter about $25/mo billed yearly or $50 monthly *(verify)* | A dashboard is the end product. It does not prep data *for* Power BI or Tableau and does not teach. |
| **Powerdrill (Bloom)** | AI workspace that answers questions across files, databases and public data, then turns answers into reports and slides. Has "Excel AI tools" for data cleanup and PDF-to-Excel. | Powerdrill cloud | Freemium *(verify)* | Cleaning is ad hoc, with no replayable recipe or M export. Cloud upload. |
| **Zoho Analytics + Zoho DataPrep** | Full BI suite with the Zia AI assistant. DataPrep is an AI-powered ETL tool that prepares and cleans data with saved pipelines. | Zoho cloud | Zoho Analytics from about $24/mo billed yearly, with a free plan. DataPrep has separate plans. *(verify)* | Locks you into the Zoho stack. It is not a bridge to Power BI or Tableau, and it needs an account. |
| **Power BI Copilot** | Copilot inside Power BI: create report pages, summaries and DAX help from natural language | Microsoft Fabric tenant | Needs a **paid Fabric capacity (F2 or higher) or Power BI Premium (P1 or higher)**, enabled by a tenant admin. Trial capacities are not supported. | Out of reach for students and small businesses. It helps *after* data is in a model. It does not fix the messy source file on a phone. |
| **Tableau Pulse** | AI metric feed in Tableau Cloud. Tracks defined metrics and surfaces trends, contributors and outliers in plain language. A metric needs a date field and a measure. | Tableau Cloud | Part of Tableau Cloud licences | Needs data already published to Tableau Cloud. It does no prep and no file cleaning. |
| **MISA AVA** | Vietnamese AI assistant inside MISA AMIS (ERP, accounting, HR). Answers CEOs' questions about company figures, drafts documents and runs software functions by chat. Uses NLP for Vietnamese. | MISA cloud, MISA data only | Bundled with MISA AMIS subscriptions *(verify)* | Works only on data inside MISA. It does not clean arbitrary files or export to Power BI or Tableau. It is the strongest Vietnamese-language competitor, so Mise's VI insights must read naturally. |

## Gaps Mise fills (positioning)

1. **Privacy by architecture, not by policy.** Every competitor above uploads the file to
   its cloud. Mise processes it in the browser with DuckDB-WASM. Only the schema and
   aggregates go to Claude, and Privacy Mode can turn the AI off entirely.
2. **Prep *for* the BI tool, not instead of it.** Mise outputs Power Query M, DAX,
   Tableau calculated fields and a star schema. Competitors try to replace the BI tool, or
   (Copilot, Pulse) only work once data is already inside it.
3. **Repeatable.** A versioned Cleaning Recipe replays on next month's file, in Mise and
   in Power Query.
4. **Verifiable numbers.** "Show your work" reveals the SQL behind every insight, and the
   LLM never writes a digit (see 05). This builds trust that chat-analyst tools struggle with.
5. **Teaches.** Learn mode explains why each issue matters, which suits students and
   junior analysts.
6. **Vietnamese + English** insights, with locale-correct number and date formats.
7. **Free, no account, works on a phone** (installable PWA, offline for local files).

## Risks and open questions

- **Expectation gap**: users may expect chat Q&A like Julius. Keep the scope on prep plus
  an auto dashboard, and add "ask a question" later (it could still run code-first SQL).
- **Big files on phones**: browser memory limits apply (see 02). Be clear about the limits
  in the UI.
- **Vietnamese quality**: test VI phrasing with native speakers (see 09).

## Decisions

- Position Mise as a **free, private, bilingual data-prep companion for Power BI and Tableau**.
- Must-have differentiators for v1: in-browser processing, Health Score + Learn mode,
  Recipe + M export, Starter Kit, "Show your work".
- Do not build connectors to cloud warehouses in v1. Files and World Bank samples only.

## Sources

- Julius AI overview and pricing (Dec 2026, third party): https://www.sentra.app/articles/julius-ai
- Julius AI product articles: https://julius.ai/articles/how-conversational-ai-simplifies-data-analysis-for-everyone
- Polymer review and pricing (third party): https://intheworldofai.com/p/polymer
- Powerdrill Excel AI tools: https://powerdrill.ai/features/excel-ai-tools
- Powerdrill Bloom: https://powerdrill.ai/blog/powerdrill-bloom-vs-askyourdatabase
- Zoho Analytics pricing (third party): https://www.spotsaas.com/product/zoho-analytics-zoho-reports/pricing
- Zoho DataPrep (third party): https://www.capterra.ca/software/1018884/zoho-dataprep
- Enable Fabric Copilot for Power BI (Microsoft Learn): https://learn.microsoft.com/en-us/power-bi/create-reports/copilot-enable-power-bi
- Copilot capacity requirement F2+/P1+ (third party): https://i3solutions.com/answers/power-bi-qa-retirement-copilot/
- Tableau Pulse explained: https://www.thedataschool.com/stephanie-pichardo/tableau-pulse-explained-what-it-is-who-its-for-and-where-it-falls-short/
- Tableau Pulse availability: https://www.revolt.bi/en/tableau-pulse-is-here-how-to-get-it/
- MISA AVA, how it works: https://helpava.misa.vn/knowledge-base/misa-ava-hoat-dong-nhu-the-nao/
- MISA AVA in AMIS: https://helpamis.misa.vn/amis-tien-luong/kb/tich-hop-tro-ly-tri-tue-nhan-tao-misa-ava-giup-thuc-hien-nhanh-cac-chuc-nang-tren-phan-mem/
