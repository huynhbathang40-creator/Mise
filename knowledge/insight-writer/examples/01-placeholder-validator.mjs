// The model may phrase, never count. Validate a phrased insight before it reaches the user.
// Run: node knowledge/insight-writer/examples/01-placeholder-validator.mjs
import assert from 'node:assert/strict';

const SPELLED = /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million|billion|half|third|quarter|double|twice|triple|dozen|percent)\b|(?<![\p{L}\p{M}])(hai|bốn|sáu|bảy|tám|chín|mười|trăm|nghìn|ngàn|triệu|tỷ|tỉ|nửa|gấp đôi|gấp ba|phần trăm)(?![\p{L}\p{M}])/iu;
// Not listed on purpose (found by testing): "không" (= not), "một" (= a), "năm" (= year), "ba" (= father)
// are everyday Vietnamese words; listing them rejects good sentences. JS \b is ASCII-only, so Vietnamese
// words use Unicode-letter lookarounds instead.

export function validate(sentence, placeholders) {
  const errors = [];
  // Strip placeholders first: their names ({p1}) contain digits (gotcha found by running this).
  const bare = sentence.replace(/\{[a-z0-9_]+\}/g, ' ');
  if (/\p{Nd}/u.test(bare)) errors.push('contains a digit');
  const m = bare.normalize('NFC').match(SPELLED);
  if (m) errors.push(`spelled-out number "${m[0]}"`);
  for (const p of placeholders) {
    const n = sentence.split(`{${p}}`).length - 1;
    if (n !== 1) errors.push(`{${p}} appears ${n} times`);
  }
  const extra = [...sentence.matchAll(/\{([a-z0-9_]+)\}/g)].map((x) => x[1]).filter((x) => !placeholders.includes(x));
  if (extra.length) errors.push(`unknown placeholders ${extra.join(',')}`);
  return errors;
}

export function render(insight, values, phrased) {
  const pick = (lang) => {
    const s = phrased?.[lang];
    const errs = s ? validate(s, Object.keys(values)) : ['no model output'];
    const chosen = errs.length ? insight.template[lang] : s;
    return { text: chosen.replace(/\{([a-z0-9_]+)\}/g, (_, k) => values[k][lang]), fellBack: errs.length > 0, errs };
  };
  return { en: pick('en'), vi: pick('vi') };
}

// Values are formatted by code (see 02); the SQL behind them is in 03.
const values = {
  r1: { en: 'North', vi: 'Miền Bắc' },
  p1: { en: '42.5%', vi: '42,5%' },
};
const insight = { id: 'top_region', template: { en: '{r1} brings in {p1} of revenue.', vi: '{r1} đóng góp {p1} doanh thu.' } };

// Good model output: rephrased, placeholders intact, no numbers.
const good = render(insight, values, { en: 'The largest share of revenue, {p1}, comes from {r1}.', vi: '{r1} dẫn đầu với {p1} tổng doanh thu.' });
assert.equal(good.en.text, 'The largest share of revenue, 42.5%, comes from North.');
assert.equal(good.vi.text, 'Miền Bắc dẫn đầu với 42,5% tổng doanh thu.');
assert.equal(good.en.fellBack || good.vi.fellBack, false);

// Bad outputs each fall back to the template.
const cases = [
  ['North brings in 42.5% of revenue.', 'contains a digit'],           // model wrote the number
  ['{r1} brings in almost half of revenue.', 'spelled-out number'],   // "half" is a number claim
  ['{r1} leads.', '{p1} appears 0 times'],                             // dropped a fact
  ['{r1} brings in {p1}, ahead of {r2}.', 'unknown placeholders'],      // invented a fact
  ['{r1} chiếm {p1}, gấp đôi miền Nam.', 'spelled-out number'],        // Vietnamese "double"
  ['{r1} brings in {p1} of revenue (٤٢%).', 'contains a digit'],       // non-ASCII digits
];
for (const [s, why] of cases) {
  const errs = validate(s, ['r1', 'p1']);
  assert.ok(errs.some((e) => e.includes(why)), `${s} -> ${errs}`);
}
const fb = render(insight, values, { en: cases[0][0], vi: cases[4][0] });
assert.equal(fb.en.text, 'North brings in 42.5% of revenue.');
assert.equal(fb.vi.text, 'Miền Bắc đóng góp 42,5% doanh thu.');
assert.ok(fb.en.fellBack && fb.vi.fellBack);
// Everyday Vietnamese words that are not numbers must pass.
assert.deepEqual(validate('{r1} không đổi so với năm trước, vẫn chiếm {p1}.', ['r1', 'p1']), []);
assert.deepEqual(validate('{r1} có một khách hàng lớn chiếm {p1}.', ['r1', 'p1']), []);
// Templates themselves must pass the same check.
assert.deepEqual(validate(insight.template.en, ['r1', 'p1']), []);
assert.deepEqual(validate(insight.template.vi, ['r1', 'p1']), []);
console.log(`PASS: good phrasing kept; ${cases.length} bad phrasings caught and replaced by templates`);
