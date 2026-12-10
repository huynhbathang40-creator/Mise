// Example 2: deterministic chart auto-pick from semantic column types (docs/03). No AI; every rule unit-tested.
// Run: node knowledge/dataviz-designer/examples/02-auto-pick-rules.mjs
export function semanticType(col) {
  const name = col.name.toLowerCase();
  if (col.type === 'DATE' || col.type === 'TIMESTAMP') return 'date';
  if (/^(year|năm|yr)$/.test(name) && col.type.includes('INT') && col.min >= 1900 && col.max <= 2100) return 'year';
  if (/(^|_| )(id|code|mã|sku)$/.test(name) || (col.distinct >= col.rows * 0.98 && col.type !== 'DOUBLE')) return 'id';
  if (['DOUBLE', 'BIGINT', 'INTEGER', 'DECIMAL'].some(t => col.type.startsWith(t))) return col.distinct === 2 ? 'boolean' : 'measure';
  if (col.distinct === 2) return 'boolean';
  return col.distinct <= 50 ? 'category' : 'high_card_text';
}

export function pickPanels(cols) {
  const typed = cols.map(c => ({ ...c, sem: semanticType(c) }));
  const measures = typed.filter(c => c.sem === 'measure');
  const primary = measures.find(c => /revenue|sales|amount|doanh thu|value/i.test(c.name)) ?? measures.sort((a, b) => b.sum - a.sum)[0];
  const date = typed.find(c => c.sem === 'date' || c.sem === 'year');
  const cats = typed.filter(c => c.sem === 'category' && c.distinct >= 3 && c.distinct <= 12).sort((a, b) => a.distinct - b.distinct);
  const highCard = typed.find(c => c.sem === 'high_card_text');
  const panels = [{ kind: 'kpi', measure: primary?.name ?? null, delta: Boolean(date) }];
  if (!primary) {
    const c = cats[0] ?? typed.find(x => x.sem === 'category');
    if (c) panels.push({ kind: 'bar', by: c.name, value: 'COUNT(*)' });
    return panels;
  }
  if (date) panels.push({ kind: 'line', x: date.name, y: primary.name, maxPoints: 60 });
  if (cats[0]) panels.push({ kind: cats[0].distinct <= 5 ? 'donut_or_bar' : 'bar', by: cats[0].name, y: primary.name, sort: 'desc' });
  if (highCard) panels.push({ kind: 'bar', by: highCard.name, y: primary.name, topN: 10, other: true });
  if (!date && measures.length >= 2) panels.push({ kind: 'scatter', x: measures[0].name, y: measures[1].name, sample: 5000 });
  if (!date && measures.length === 1) panels.push({ kind: 'histogram', x: primary.name });
  return panels;
}

// ---- tests (one per rule) ----
const T = (name, type, distinct, rows = 1000, extra = {}) => ({ name, type, distinct, rows, sum: 0, ...extra });
const cases = [
  ['sales file', [T('Order Date', 'DATE', 300), T('Region', 'VARCHAR', 4), T('Customer', 'VARCHAR', 400), T('Order ID', 'BIGINT', 1000), T('Amount', 'DOUBLE', 900, 1000, { sum: 5e6 })],
    ['kpi', 'line', 'donut_or_bar', 'bar']],
  ['no date, two measures', [T('Price', 'DOUBLE', 500, 1000, { sum: 10 }), T('Qty', 'BIGINT', 40, 1000, { sum: 99 })], ['kpi', 'scatter']],
  ['year column is time, not a measure', [T('year', 'INTEGER', 20, 200, { min: 2000, max: 2024 }), T('GDP', 'DOUBLE', 200, 200, { sum: 1 })], ['kpi', 'line', 'histogram'].slice(0, 2)],
  ['only categories', [T('Branch', 'VARCHAR', 6), T('Status', 'VARCHAR', 2)], ['kpi', 'bar']],
];
let pass = true;
for (const [label, cols, expected] of cases) {
  const got = pickPanels(cols).map(p => p.kind);
  const ok = JSON.stringify(got) === JSON.stringify(expected);
  pass &&= ok;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: ${got.join(', ')}`);
}
const idCol = semanticType(T('Mã KH', 'VARCHAR', 1000));
pass &&= idCol === 'id';
console.log(`${idCol === 'id' ? 'ok  ' : 'FAIL'} Vietnamese id column "Mã KH" -> ${idCol}`);
console.log(JSON.stringify({ pass }));
process.exit(pass ? 0 : 1);
