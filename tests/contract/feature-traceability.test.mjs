import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (rel) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const plan = read('docs/plan/voice-automation-platform-advanced-plan.md');
const matrix = read('docs/feature-traceability.md');

const sectionNumbers = [...plan.matchAll(/^#{1,2}\s+(\d+(?:\.\d+)?)\.?\s/gm)].map((m) => m[1]);
const leaves = sectionNumbers.filter((n) => !sectionNumbers.some((other) => other.startsWith(`${n}.`)));
const rows = matrix.split('\n').filter((line) => line.startsWith('| FT-')).map((line) => line.split('|').slice(1, -1).map((c) => c.trim()));

test('the plan exposes its numbered sections', () => {
  assert.ok(sectionNumbers.length >= 60, `found only ${sectionNumbers.length}`);
  assert.ok(sectionNumbers.includes('4.1') && sectionNumbers.includes('23'));
});

test('every leaf plan section is referenced in the traceability matrix', () => {
  const missing = leaves.filter((n) => !new RegExp(`§${n.replace('.', '\\.')}(?!\\d)`).test(matrix));
  assert.deepEqual(missing, [], `plan sections missing from docs/feature-traceability.md: ${missing.join(', ')}`);
});

test('every row has a unique sequential id, a valid plan section, valid phases and a valid status', () => {
  assert.ok(rows.length >= 80);
  const known = new Set(sectionNumbers);
  rows.forEach((cells, index) => {
    const [id, plan_ref, capability, phase, status] = cells;
    assert.equal(id, `FT-${String(index + 1).padStart(3, '0')}`, `row ${index + 1} id`);
    assert.match(plan_ref, /^§\d+(\.\d+)?$/, `${id} plan ref`);
    assert.ok(known.has(plan_ref.slice(1)), `${id} references unknown section ${plan_ref}`);
    assert.ok(capability.length > 10, `${id} capability text`);
    assert.match(phase, /^P[0-8](, P[0-8])*$/, `${id} phase`);
    assert.ok(['Planned', 'P0 partial', 'P0 done', 'P1 partial', 'P1 done', 'P2 partial', 'P2 done', 'P3 partial', 'P3 done', 'P4 partial', 'P4 done', 'P5 partial', 'P5 done', 'P6 partial', 'P6 done', 'P7 partial', 'P7 done', 'P8 partial', 'P8 done', 'Guardrail'].includes(status), `${id} status "${status}"`);
  });
});

test('every roadmap phase from P0 to P8 has at least one capability assigned', () => {
  for (let p = 0; p <= 8; p += 1) {
    assert.ok(rows.some((cells) => cells[3].split(', ').includes(`P${p}`)), `no capability for P${p}`);
  }
});
