-- Mise cleaning recipe: Sales demo
-- step_0 is the loaded file (every column text) with _mise_row = row_number() OVER () as its first column.
CREATE OR REPLACE MACRO mise_trim(x) AS regexp_replace(x, '^[\x{9}-\x{d}\x{20}\x{85}\x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}]+|[\x{9}-\x{d}\x{20}\x{85}\x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}]+$', '', 'g');
CREATE OR REPLACE MACRO mise_year_ok(t) AS CASE WHEN year(t) BETWEEN 1000 AND 9999 THEN t END;
CREATE OR REPLACE MACRO mise_num_none(x) AS CASE WHEN regexp_full_match(mise_trim(x), '[+-]?\d+(\.\d+)?') THEN mise_trim(x) END;
CREATE OR REPLACE MACRO mise_num_en(x) AS CASE WHEN regexp_full_match(mise_trim(x), '[+-]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?') THEN replace(mise_trim(x), ',', '') END;
CREATE OR REPLACE MACRO mise_whole(v) AS TRY_CAST(CASE WHEN regexp_full_match(v, '[+-]?\d+(\.0+)?') THEN regexp_replace(v, '\.0+$', '') END AS BIGINT);
CREATE OR REPLACE MACRO mise_upper(x) AS array_to_string(list_transform(string_split(mise_trim(x), 'ß'), s -> upper(s)), 'ß');

-- s1: trim "Customer"
CREATE OR REPLACE TABLE step_1 AS
SELECT * REPLACE (
  mise_trim("Customer") AS "Customer"
)
FROM step_0;
-- s2: nullify_tokens "Amount"
CREATE OR REPLACE TABLE step_2 AS
SELECT * REPLACE (
  CASE WHEN mise_trim("Amount") IN ('', 'NA', 'N/A', 'null', '-', '#N/A') THEN NULL ELSE "Amount" END AS "Amount"
)
FROM step_1;
-- s3: standardize_case "Region"
CREATE OR REPLACE TABLE step_3 AS
SELECT * REPLACE (
  mise_upper("Region") AS "Region"
)
FROM step_2;
-- s4: cast "Order ID"
CREATE OR REPLACE TABLE step_4 AS
SELECT * REPLACE (
  mise_whole(mise_num_none("Order ID")) AS "Order ID"
)
FROM step_3;
-- s5: parse_date "Order Date"
CREATE OR REPLACE TABLE step_5 AS
SELECT * REPLACE (
  COALESCE(mise_year_ok(try_strptime(mise_trim("Order Date"), '%Y-%m-%d')), mise_year_ok(try_strptime(mise_trim("Order Date"), '%d/%m/%Y')), mise_year_ok(try_strptime(mise_trim("Order Date"), '%b %d %Y')))::DATE AS "Order Date"
)
FROM step_4;
-- s6: cast "Quantity"
CREATE OR REPLACE TABLE step_6 AS
SELECT * REPLACE (
  mise_whole(mise_num_none("Quantity")) AS "Quantity"
)
FROM step_5;
-- s7: cast "Amount"
CREATE OR REPLACE TABLE step_7 AS
SELECT * REPLACE (
  TRY_CAST(mise_num_en("Amount") AS DECIMAL(6,2)) AS "Amount"
)
FROM step_6;
-- s8: dedupe
CREATE OR REPLACE TABLE step_8 AS
SELECT * FROM step_7
QUALIFY row_number() OVER (PARTITION BY "Order ID", "Order Date", "Customer", "Region", "Product", "Quantity", "Amount" ORDER BY _mise_row) = 1
ORDER BY _mise_row;
-- s9: flag_outliers "Amount"
CREATE OR REPLACE TABLE step_9 AS
WITH f AS (SELECT quantile_cont("Amount"::DOUBLE, 0.25) AS _mise_q1, quantile_cont("Amount"::DOUBLE, 0.75) AS _mise_q3 FROM step_8)
SELECT step_8.*, ("Amount"::DOUBLE < f._mise_q1 - 1.5*(f._mise_q3-f._mise_q1) OR "Amount"::DOUBLE > f._mise_q3 + 1.5*(f._mise_q3-f._mise_q1)) AS "is_outlier_Amount"
FROM step_8, f
ORDER BY _mise_row;

-- final table: step_9 (drop _mise_row on export; ORDER BY _mise_row)
