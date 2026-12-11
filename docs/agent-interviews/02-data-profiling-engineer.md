# Interview 02: data-profiling-engineer (Linh)

## Question

> @agent-data-profiling-engineer Take a small messy sales CSV (create one with missing values, duplicate rows, a date stored as text and one outlier). Show the exact DuckDB SQL you would run to profile it, the Data Health Score you get from 0 to 100 and how it is calculated, and the cleaning recipe you would record.

## Answer

Linh (the data-profiling-engineer agent) ran everything below in real DuckDB-WASM in a headless browser. **The messy file scores 86.1 ("Needs a little prep"), and 98.3 ("Ready to cook") after the cleaning recipe.** The score depends on one rule Linh had to assume, explained under "How the score is calculated". Nothing was committed, and the demo files are only in the scratchpad.

## 1. The messy CSV (16 rows, 7 columns)
```
Order ID,Order Date,Customer,Region,Product,Quantity,Amount
1001,2026-11-01,Lan,North,Coffee,2,25.50
1002,05/11/2026,Minh,north,Tea,1,12.00
1003,2026-11-03, An ,South,Coffee,3,N/A
1004,Nov 4 2026,Binh,South,Tea,2,24.00
1005,2026-11-05,Hoa,North,Cake,1,
1006,06/11/2026,Lan,North,Coffee,2,25.50
1007,2026-11-07,Minh,South,Tea,4,48.00
1008,2026-11-08,An,North,Cake,2,30.00
1009,2026-11-09,Binh,South,Coffee,1,12.75
1010,10/11/2026,Hoa,North,Tea,3,36.00
1011,2026-11-11,Lan,South,Cake,2,30.00
1012,2026-11-12,Minh,North,Coffee,5,9999.00
1002,05/11/2026,Minh,north,Tea,1,12.00
1007,2026-11-07,Minh,South,Tea,4,48.00
1013,2026-11-14,,South,Tea,2,24.00
1014,2026-11-15,Hoa,North,Cake,1,15.00
```
- **Missing values:** two Amounts are missing (`N/A` and blank), and one Customer is blank.
- **Duplicates:** the rows for orders 1002 and 1007 each appear twice.
- **Dates stored as text:** the dates come in three formats.
- **Outlier:** one Amount is 9999.
- **Extra mess:** `north` and `North` are both used, and one name is stored as ` An ` with spaces around it.

## 2. Profiling SQL (as run)
```sql
CREATE TABLE raw_text AS SELECT ROW_NUMBER() OVER () AS _mise_row, * FROM read_csv('sales.csv', header=true, all_varchar=true);
CREATE TABLE step_0 AS SELECT * EXCLUDE (_mise_row) FROM raw_text;
SELECT column_name, column_type, approx_unique::INT, null_percentage::DOUBLE FROM (SUMMARIZE step_0);

-- missing (per column; counts placeholder text such as N/A as missing)
SELECT count(*) FILTER (WHERE ("Amount" IS NULL OR trim("Amount") IN ('', 'NA','N/A','null','-','#N/A')))::INT AS n FROM step_0;

-- duplicate rows
SELECT (SELECT count(*) FROM step_0) - (SELECT count(*) FROM (SELECT DISTINCT * FROM step_0)) AS n;

-- types / date formats: TRY_CAST(c AS DOUBLE), try_strptime(c,'%Y-%m-%d'),
--   try_strptime(c,'%d/%m/%Y'), try_strptime(c,'%b %d %Y') on non-missing values

-- inconsistent categories
SELECT (count(DISTINCT "Region") > count(DISTINCT lower(trim("Region")))
        OR count(*) FILTER (WHERE "Region" <> trim("Region")) > 0) AS affected
FROM step_0 WHERE NOT ("Region" IS NULL OR trim("Region") IN ('', 'NA','N/A','null','-','#N/A'));

-- outliers (IQR × 1.5, numeric non-ID columns)
WITH f AS (SELECT quantile_cont(TRY_CAST("Amount" AS DOUBLE),0.25) q1,
                  quantile_cont(TRY_CAST("Amount" AS DOUBLE),0.75) q3 FROM step_0),
     x AS (SELECT TRY_CAST("Amount" AS DOUBLE) v FROM step_0)
SELECT count(v)::INT n,
       count(*) FILTER (WHERE v < q1-1.5*(q3-q1) OR v > q3+1.5*(q3-q1))::INT n_out FROM x, f;
```
**What the run found:**
- The "normal" range for Amount came out as Q1 17.25 to Q3 34.5. That puts the upper cut-off at 60.4, so 9999 is flagged.
- Order Date is mostly in ISO format (11 of 16 values), so the other 5 dates don't parse in that format.

## 3. Health Score: 86.1
**How the score is calculated:** each issue type takes points off: penalty = weight × severity × importance, and the score is 100 minus the total. The skill doesn't define severity, so **Linh assumed severity = the share of data affected (from 0 to 1), with every column equally important.** That assumption needs your decision.

| Issue | Found | Severity | Weight | Penalty |
|---|---|---|---|---|
| Missing values | 3 of 112 cells | 0.027 | 30 | 0.80 |
| Duplicate rows | 2 of 16 | 0.125 | 20 | 2.50 |
| Wrong or mixed types | Order Date (1 of 7 columns) | 0.143 | 25 | 3.57 |
| Outliers | 1 of 30 numeric cells | 0.033 | 10 | 0.33 |
| Inconsistent categories | Region and Customer (2 of 3 text columns) | 0.667 | 10 | 6.67 |
| Structure problems | none | 0 | 5 | 0 |
| **Total** | | | | **13.875** |

**100 − 13.875 = 86.1, so the band is "Needs a little prep".**

## 4. Cleaning recipe
```json
{"mise_recipe":1,"name":"Sales demo",
 "source":{"kind":"csv","delimiter":",","encoding":"utf-8","header_row":1,"sheet":null,
   "expected_columns":[{"name":"Order ID","type":"integer"},{"name":"Order Date","type":"date"},
     {"name":"Customer","type":"text"},{"name":"Region","type":"text"},{"name":"Product","type":"text"},
     {"name":"Quantity","type":"integer"},{"name":"Amount","type":"double"}]},
 "steps":[
  {"id":"s1","op":"trim","columns":["Order Date","Customer","Region","Product","Amount"]},
  {"id":"s2","op":"nullify_tokens","columns":["Order Date","Customer","Region","Product","Quantity","Amount"],"tokens":["","NA","N/A","null","-","#N/A"]},
  {"id":"s3","op":"standardize_case","column":"Region","to":"upper"},
  {"id":"s4","op":"parse_date","column":"Order Date","formats":["%Y-%m-%d","%d/%m/%Y","%b %d %Y"]},
  {"id":"s5","op":"cast","column":"Order ID","to":"BIGINT"},
  {"id":"s6","op":"cast","column":"Quantity","to":"BIGINT"},
  {"id":"s7","op":"cast","column":"Amount","to":"DOUBLE","decimal":"."},
  {"id":"s8","op":"dedupe","columns":null},
  {"id":"s9","op":"flag_outliers","column":"Amount","method":"iqr","k":1.5,"recompute":true}]}
```
Each step compiles to its own table built from the previous one, `step_1` … `step_9`. Here are the key steps:
```sql
s4: try_strptime("Order Date", ['%Y-%m-%d','%d/%m/%Y','%b %d %Y'])::DATE AS "Order Date"
s7: TRY_CAST("Amount" AS DOUBLE) AS "Amount"
s8: CREATE OR REPLACE TABLE step_8 AS SELECT DISTINCT * FROM step_7;
s9: ... SELECT step_8.*, ("Amount" < q1-1.5*(q3-q1) OR "Amount" > q3+1.5*(q3-q1)) AS "is_outlier_Amount" ...
```
Auto-Clean is cautious by default: it doesn't fill in missing values, and it flags outliers without changing them.

**After cleaning there are 14 rows, and the score is 98.3 ("Ready to cook").** The only penalties left are the 3 missing cells, which are kept on purpose (0.92), and the outliers (0.77).

## Things to note
- **Outliers went from 1 to 2.** Once the duplicates were removed, the normal range was worked out again and became tighter. 48.00 is now flagged along with 9999. That is how the rule is meant to work, but it shows the outlier check is sensitive on small files.
- **Some dates are ambiguous.** Dates like `05/11/2026` were read as day/month, which fits the other November rows. Real files will need a step where the user confirms the date order.
- **Not tested yet.** This is demo code in the scratchpad, not `src/engine`, and no golden tests were written.

## Suggested next steps
- **software-architect:** fix the severity rule, and put the weights in one config file with golden tests.
- **bi-expert:** add Power Query M output for the multi-format `parse_date` step and the new `cast` types.
- **data-profiling-engineer:** turn this demo into engine code, using this CSV as a test file.
- **ux-designer-applehig:** design the step where the user confirms the day/month order of ambiguous dates.

Should severity be the share of data affected (from 0 to 1), as Linh assumed?
