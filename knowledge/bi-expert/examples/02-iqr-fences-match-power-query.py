"""Example 2: prove DuckDB's quantile_cont matches Power Query's List.Percentile (ExcelInc = default),
so the IQR outlier fences in the app and in the exported M script are identical.

Run: node knowledge/_harness/run-all.cjs bi-expert   (duckdb comes from knowledge/_harness/.pydeps; see setup.cjs)

Reference outputs come from Microsoft's List.Percentile page (retrieved 2026-12-10):
  List.Percentile({5, 3, 1, 7, 9}, 0.25)                                            -> 3
  List.Percentile({5,3,1,7,9}, {0.25,0.5,0.75}, [PercentileMode=PercentileMode.ExcelExc]) -> {2, 5, 8}
"""
import duckdb

vals = [5, 3, 1, 7, 9]
con = duckdb.connect()
con.execute("CREATE TABLE t AS SELECT unnest(?) AS v", [vals])
q1, q2, q3 = con.execute("SELECT quantile_cont(v, [0.25, 0.5, 0.75]) FROM t").fetchone()[0]
assert q1 == 3, q1                     # matches M default (ExcelInc): 3
assert (q2, q3) == (5, 7)

# ExcelExc uses rank p*(n+1); computing it shows why the M docs get {2, 5, 8} - and why Mise must NOT use it.
def excel_exc(xs, p):
    xs = sorted(xs); h = p * (len(xs) + 1)
    lo = int(h); frac = h - lo
    return xs[lo - 1] + frac * (xs[lo] - xs[lo - 1])
assert [excel_exc(vals, p) for p in (0.25, 0.5, 0.75)] == [2, 5, 8]

iqr = q3 - q1
fences = (q1 - 1.5 * iqr, q3 + 1.5 * iqr)
print("DuckDB quantile_cont q1,q2,q3 =", (q1, q2, q3), "== M ExcelInc")
print("IQR fences =", fences)
print("""M to emit (same fences):
    Vals = List.RemoveNulls(prev[Amount]),
    Q = List.Percentile(Vals, {0.25, 0.75}, [PercentileMode=PercentileMode.ExcelInc]),
    Lo = Q{0} - 1.5 * (Q{1} - Q{0}), Hi = Q{1} + 1.5 * (Q{1} - Q{0})""")
print("PASS")
