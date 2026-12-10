# Fixtures

- `sp-pop-totl-vn-th-page1.json`: a **real** API response captured on 2026-12-10 from
  `https://api.worldbank.org/v2/country/vn;th/indicator/SP.POP.TOTL?format=json&date=2021:2022&per_page=3`.
- `sp-pop-totl-vn-th-page2.json`: **constructed** to complete the paging test (`total: 4`, so page 2 holds one row).
  Viet Nam's 2021 population is set to `null` on purpose, to test missing values. It is not real data.
- `error-120.json`: **constructed** from the documented error shape for code 120.
