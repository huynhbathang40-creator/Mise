// Golden-file (snapshot) testing for Mise's code generators, with Node's built-in test runner.
// Pattern: generator output must match a checked-in golden file byte for byte; regenerate only
// on purpose with UPDATE_GOLDEN=1 and review the diff in the PR/commit.
// Run: node --test knowledge/qa-engineer/examples/03-golden-file.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));

// Tiny deterministic generator under test (the real ones live in the bi-expert examples).
function daxTable(name) { return `'${name.replaceAll("'", "''")}'`; }
function daxCol(name) { return `[${name.replaceAll(']', ']]')}]`; }
function emitMeasures(table, measureCol) {
  const t = daxTable(table), c = daxCol(measureCol);
  return [
    `Total ${measureCol} = SUM(${t}${c})`,
    `Rows = COUNTROWS(${t})`,
    // measure references are bracketed identifiers too: escape ']' or DAX breaks
    `Avg ${measureCol} per Row = DIVIDE(${daxCol(`Total ${measureCol}`)}, [Rows])`,
    '',
  ].join('\n');
}

function golden(name, actual) {
  const file = join(here, 'golden', name);
  if (process.env.UPDATE_GOLDEN === '1' || !existsSync(file)) writeFileSync(file, actual);
  return readFileSync(file, 'utf8');
}

test('DAX measures match the golden file', () => {
  const out = emitMeasures("Sales 'Q1'", 'Revenue [VND]');
  assert.equal(out, golden('measures.dax', out));
});

test('identifiers are escaped (would break DAX otherwise)', () => {
  assert.equal(daxTable("Sales 'Q1'"), "'Sales ''Q1'''");
  assert.equal(daxCol('Revenue [VND]'), '[Revenue [VND]]]');
});

test('measure references are escaped too', () => {
  assert.match(emitMeasures('T', 'a]b'), /DIVIDE\(\[Total a\]\]b\], \[Rows\]\)/);
});

test('generator is deterministic', () => {
  assert.equal(emitMeasures('T', 'x'), emitMeasures('T', 'x'));
});

test('a changed generator fails against the golden file', () => {
  const drifted = emitMeasures("Sales 'Q1'", 'Revenue [VND]').replace('DIVIDE(', '(');
  assert.notEqual(drifted, readFileSync(join(here, 'golden', 'measures.dax'), 'utf8'));
});
