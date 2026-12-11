// README.txt of the Starter Kit, EN + VI (docs/04 §4, D6). Pure: every number arrives already computed by DuckDB
// and formatted by code; the clock value arrives as an argument. The Vietnamese is for the owner's review (D4).
import type { StarPlan } from './plan.ts';

export interface ReadmeKpi {
  label: string;
  value: string;
  checkEn: string;
  checkVi: string;
}

export interface ReadmeInput {
  recipeName: string;
  /** ISO date-time passed in by the caller. */
  created: string;
  plan: StarPlan;
  /** Paths in the zip, in manifest order. */
  files: readonly string[];
  kpis: readonly ReadmeKpi[];
  /** Columns cast with more than 15 significant digits (docs/04 §5.5 row 1). */
  bigNumberColumns: readonly string[];
  /** Rows in each data file, by path. */
  rowsByPath: Readonly<Record<string, number>>;
}

// eslint-disable-next-line no-control-regex -- removing control characters is the point
const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, ' ');

function describe(path: string, plan: StarPlan, lang: 'en' | 'vi'): string {
  const en = lang === 'en';
  const dim = plan.dims.find((d) => `data/${d.table}.csv` === path);
  if (path === `data/${plan.flatTable}.csv`)
    return en
      ? 'All cleaned rows in one table. Use it in Tableau and Excel.'
      : 'Mọi dòng đã làm sạch trong một bảng. Dùng cho Tableau và Excel.';
  if (path === `data/${plan.factTable}.csv`)
    return en
      ? 'Fact table for Power BI: numbers, ids, dates and one key per dimension.'
      : 'Bảng fact cho Power BI: số liệu, mã, ngày và một khóa cho mỗi dimension.';
  if (dim)
    return en
      ? `Dimension: one row per ${oneLine(dim.column)}, key ${oneLine(dim.key)}.`
      : `Dimension: một dòng cho mỗi ${oneLine(dim.column)}, khóa ${oneLine(dim.key)}.`;
  if (path === 'data/dim_date.csv' && plan.date)
    return en
      ? `Date table: one row per day from ${plan.date.from} to ${plan.date.to}.`
      : `Bảng ngày: một dòng cho mỗi ngày từ ${plan.date.from} đến ${plan.date.to}.`;
  const fixed: Record<string, [string, string]> = {
    'README.txt': ['This file.', 'Tệp này.'],
    'mise.recipe.json': [
      'Your cleaning recipe: open it in Mise next month to clean a new file the same way.',
      'Công thức làm sạch: mở trong Mise tháng sau để làm sạch tệp mới theo cùng cách.',
    ],
    'powerbi/recipe.pq': [
      'The same cleaning as Power Query M (Advanced Editor).',
      'Cùng các bước làm sạch, viết bằng Power Query M (Advanced Editor).',
    ],
    'powerbi/measures.dax': [
      'DAX measures to paste into Power BI.',
      'Các measure DAX để dán vào Power BI.',
    ],
    'tableau/calculated_fields.md': [
      'Calculated fields to paste into Tableau.',
      'Các calculated field để dán vào Tableau.',
    ],
    'schema/star_schema.md': [
      'Tables, columns and relationships (diagram).',
      'Bảng, cột và quan hệ (sơ đồ).',
    ],
    'schema/data_dictionary.csv': [
      'Every column: type, meaning, empty %, an example.',
      'Mọi cột: kiểu, ý nghĩa, % trống, một ví dụ.',
    ],
  };
  const f = fixed[path];
  return f ? (en ? f[0] : f[1]) : '';
}

function fileList(input: ReadmeInput, lang: 'en' | 'vi'): string[] {
  const width = Math.max(...input.files.map((f) => f.length));
  return input.files.map((f) => {
    const rows = input.rowsByPath[f];
    const n = rows === undefined ? '' : lang === 'en' ? ` (${rows} rows)` : ` (${rows} dòng)`;
    return `  ${f.padEnd(width)}  ${describe(f, input.plan, lang)}${n}`;
  });
}

function kpiTable(kpis: readonly ReadmeKpi[], lang: 'en' | 'vi'): string[] {
  if (kpis.length === 0)
    return [
      lang === 'en' ? '  (No numeric measure was found.)' : '  (Không tìm thấy measure số nào.)',
    ];
  const lw = Math.max(...kpis.map((k) => oneLine(k.label).length));
  const vw = Math.max(...kpis.map((k) => k.value.length));
  return kpis.flatMap((k) => [
    `  ${oneLine(k.label).padEnd(lw)}  ${k.value.padStart(vw)}`,
    `  ${' '.repeat(lw)}  ${lang === 'en' ? 'check' : 'kiểm tra'}: ${oneLine(lang === 'en' ? k.checkEn : k.checkVi)}`,
  ]);
}

function relationships(plan: StarPlan): string[] {
  const out = plan.dims.map(
    (d) => `     ${d.table}[${oneLine(d.key)}] 1 -> * ${plan.factTable}[${oneLine(d.key)}]`,
  );
  if (plan.date)
    out.push(`     dim_date[Date] 1 -> * ${plan.factTable}[${oneLine(plan.date.column)}]`);
  return out;
}

export function renderReadme(input: ReadmeInput): string {
  const { plan } = input;
  const flat = `data/${plan.flatTable}.csv`;
  const pbiFiles = plan.star
    ? `every file in data/ except ${plan.flatTable}.csv`
    : `${flat}${plan.date ? ' and data/dim_date.csv' : ''}`;
  const pbiFilesVi = plan.star
    ? `mọi tệp trong data/ trừ ${plan.flatTable}.csv`
    : `${flat}${plan.date ? ' và data/dim_date.csv' : ''}`;
  const rels = relationships(plan);
  const big = input.bigNumberColumns.map(oneLine).join(', ');

  const en: string[] = [
    '== English ==',
    '',
    'Generated by Mise from your data and your recipe, not by AI. The kit was built in your browser;',
    'no file was uploaded.',
    '',
    'What is inside',
    ...fileList(input, 'en'),
    '',
    'Power BI Desktop',
    `  1. Home > Get Data > Text/CSV: load ${pbiFiles}.`,
    '     Keep the table names Power BI gives them (the file names): measures.dax uses them.',
    '     If Windows uses a decimal comma, open Transform Data and set number and date columns with',
    '     Change Type > Using Locale > English (United States). The files use "." for decimals.',
  ];
  let step = 2;
  if (rels.length > 0)
    en.push(
      `  ${step++}. Model view: create these relationships (one-to-many, single direction, from the dimension):`,
      ...rels,
    );
  if (plan.date)
    en.push(`  ${step++}. Select dim_date > Table tools > Mark as date table > column Date.`);
  en.push(
    `  ${step++}. Modeling > New measure: paste each block of powerbi/measures.dax.`,
    `  ${step++}. Compare with the expected values below.`,
    '  Next month: clean the new file in Mise first (it asks when something changed), or paste',
    '  powerbi/recipe.pq into Home > Get Data > Blank Query > Advanced Editor and set FilePath. Power Query',
    '  cannot ask: values that no longer fit the recipe become empty, so compare Column quality with Mise.',
    '',
    'Tableau',
    `  1. Connect > Text file > ${flat}.`,
    '  2. Create each field in tableau/calculated_fields.md (Analysis > Create Calculated Field).',
    '  3. Totals and shares should match the expected values below.',
    '',
    'Expected values (computed by DuckDB in Mise, on all rows)',
    ...kpiTable(input.kpis, 'en'),
    '  Here "," separates thousands and "." decimals; your tools show your own settings. Power BI adds decimal',
    '  numbers as doubles, so compare at the shown precision.',
  );
  if (big)
    en.push(
      '',
      `Note: ${big} has more than 15 significant digits. Power Query and Power BI keep about 15,`,
      '  so the last digits can differ from Mise. Mise keeps them exact.',
    );

  const vi: string[] = [
    '== Tiếng Việt ==',
    '',
    'Tạo bởi Mise từ dữ liệu và công thức của bạn, không phải AI. Bộ kit được tạo ngay trong trình duyệt;',
    'không có tệp nào được tải lên.',
    '',
    'Bên trong có gì',
    ...fileList(input, 'vi'),
    '',
    'Power BI Desktop',
    `  1. Home > Get Data > Text/CSV: nạp ${pbiFilesVi}.`,
    '     Giữ nguyên tên bảng Power BI đặt (tên tệp): measures.dax dùng các tên đó.',
    '     Nếu Windows dùng dấu phẩy thập phân, mở Transform Data và đặt các cột số và ngày bằng',
    '     Change Type > Using Locale > English (United States). Các tệp dùng "." cho phần thập phân.',
  ];
  step = 2;
  if (rels.length > 0)
    vi.push(
      `  ${step++}. Model view: tạo các quan hệ sau (một-nhiều, một chiều, từ dimension sang fact):`,
      ...rels,
    );
  if (plan.date)
    vi.push(`  ${step++}. Chọn dim_date > Table tools > Mark as date table > cột Date.`);
  vi.push(
    `  ${step++}. Modeling > New measure: dán từng khối trong powerbi/measures.dax.`,
    `  ${step++}. So sánh với các giá trị mong đợi bên dưới.`,
    '  Tháng sau: làm sạch tệp mới trong Mise trước (Mise sẽ hỏi khi có thay đổi), hoặc dán powerbi/recipe.pq',
    '  vào Home > Get Data > Blank Query > Advanced Editor rồi đặt FilePath. Power Query không thể hỏi: giá trị',
    '  không còn khớp công thức sẽ thành trống, nên hãy so Column quality với Mise.',
    '',
    'Tableau',
    `  1. Connect > Text file > ${flat}.`,
    '  2. Tạo từng trường trong tableau/calculated_fields.md (Analysis > Create Calculated Field).',
    '  3. Tổng và tỷ trọng phải khớp các giá trị mong đợi bên dưới.',
    '',
    'Giá trị mong đợi (DuckDB tính trong Mise, trên mọi dòng)',
    ...kpiTable(input.kpis, 'vi'),
    '  Ở đây "," tách hàng nghìn và "." là dấu thập phân; công cụ của bạn hiển thị theo cài đặt của bạn.',
    '  Power BI cộng số thập phân dạng double, nên hãy so ở độ chính xác được hiển thị.',
  );
  if (big)
    vi.push(
      '',
      `Lưu ý: ${big} có hơn 15 chữ số có nghĩa. Power Query và Power BI giữ khoảng 15 chữ số,`,
      '  nên các chữ số cuối có thể khác Mise. Mise giữ chính xác.',
    );

  return [
    `Mise Starter Kit: ${oneLine(input.recipeName)}`,
    `Created / Tạo lúc: ${input.created}`,
    '',
    ...en,
    '',
    ...vi,
    '',
  ].join('\n');
}
