// Example 3: emit tableau/calculated_fields.md from a schema, with bracket escaping, compute-using notes
// for table calcs, and a lint that enforces the LOD rules from Tableau's docs (no ATTR/table calc inside {}).
// Run: node knowledge/bi-expert/examples/03-tableau-calculated-fields.mjs
const f = name => '[' + name.replaceAll(']', ']]') + ']';

export function emitFields({ measure, ratioOf, dim, date, id }) {
  return [
    { name: `Total ${measure}`, formula: `SUM(${f(measure)})`, kind: 'aggregate' },
    { name: `${ratioOf[0]} Ratio`, formula: `IIF(SUM(${f(ratioOf[1])}) = 0, NULL, SUM(${f(ratioOf[0])}) / SUM(${f(ratioOf[1])}))`, kind: 'aggregate' },
    { name: `${measure} by ${dim} (fixed)`, formula: `{ FIXED ${f(dim)} : SUM(${f(measure)}) }`, kind: 'lod' },
    { name: `${measure} % of Total`, formula: `SUM(${f(measure)}) / MIN({ FIXED : SUM(${f(measure)}) })`, kind: 'lod' },
    { name: `${measure} YoY %`, kind: 'table_calc', computeUsing: `YEAR(${f(date)})`,
      formula: `(ZN(SUM(${f(measure)})) - LOOKUP(ZN(SUM(${f(measure)})), -1)) / ABS(LOOKUP(ZN(SUM(${f(measure)})), -1))` },
    { name: `Distinct ${id}`, formula: `COUNTD(${f(id)})`, kind: 'aggregate' },
  ];
}

export function lint(fields) {
  const errs = [];
  for (const x of fields) {
    const s = x.formula.replace(/\[(?:[^\]]|\]\])*\]/g, '[]');            // drop field names before counting
    for (const [o, c] of [['(', ')'], ['{', '}'], ['[', ']']])
      if (s.split(o).length !== s.split(c).length) errs.push(`${x.name}: unbalanced ${o}${c}`);
    for (const lod of s.matchAll(/\{([^{}]*)\}/g)) {
      if (/\bATTR\s*\(/.test(lod[1])) errs.push(`${x.name}: ATTR is not supported inside an LOD`);
      if (/\b(LOOKUP|RUNNING_\w+|WINDOW_\w+|INDEX)\s*\(/.test(lod[1])) errs.push(`${x.name}: table calc inside an LOD`);
    }
    if (x.kind === 'table_calc' && !x.computeUsing) errs.push(`${x.name}: table calc needs Compute using`);
  }
  return errs;
}

export function toMarkdown(fields) {
  return fields.map(x => `### ${x.name}\n\n\`\`\`\n${x.formula}\n\`\`\`\n` +
    (x.computeUsing ? `\nCompute using: ${x.computeUsing}\n` : '')).join('\n');
}

const fields = emitFields({ measure: 'Doanh thu', ratioOf: ['Profit', 'Doanh thu'], dim: 'Region [VN]', date: 'Order Date', id: 'Customer ID' });
const errs = lint(fields);
const bad = lint([{ name: 'bad', kind: 'lod', formula: '{ FIXED [Region] : ATTR([Sales]) }' }]);
const md = toMarkdown(fields);
const pass = errs.length === 0 && bad.length === 1 && md.includes('{ FIXED [Region [VN]]] : SUM([Doanh thu]) }');
console.log(md);
console.log(JSON.stringify({ pass, errs, badCaught: bad }, null, 2));
process.exit(pass ? 0 : 1);
