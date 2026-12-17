import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (rel) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const plan = read('docs/plan/voice-automation-platform-advanced-plan.md');
const doc = read('docs/phase-4/launch-acceptance.md');

const criteria = plan.slice(plan.indexOf('## 17.4 Launch Acceptance')).split('\n---')[0].split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2).trim());
const rows = doc.split('\n').filter((l) => /^\| LA-\d+/.test(l)).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));

test('the plan lists eleven launch criteria and the file has a row for each, in order', () => {
  assert.equal(criteria.length, 11);
  assert.equal(rows.length, criteria.length);
  rows.forEach((cells, i) => {
    assert.equal(cells[0], `LA-${String(i + 1).padStart(2, '0')}`);
    assert.equal(cells[1], criteria[i], `row ${cells[0]} must carry the plan wording`);
  });
});

test('every piece of evidence names a test file that exists and a test title that is in it', () => {
  for (const cells of rows) {
    const evidence = cells[2].split(' ; ').map((e) => e.trim()).filter(Boolean);
    assert.ok(evidence.length >= 1, `${cells[0]} has no evidence`);
    for (const e of evidence) {
      const [file, fragment] = e.split(' :: ').map((x) => x.trim());
      assert.ok(file && fragment, `${cells[0]}: "${e}" must look like path :: title`);
      assert.ok(fs.existsSync(new URL(`../../${file}`, import.meta.url)), `${cells[0]}: ${file} does not exist`);
      assert.ok(read(file).includes(fragment), `${cells[0]}: "${fragment}" is not in ${file}`);
    }
  }
});

test('every row has an allowed status, and a row that is not fully proven says what is missing', () => {
  for (const cells of rows) {
    assert.ok(['Automated, sandbox', 'Automated, sandbox (file store)', 'Owner action'].includes(cells[3]), `${cells[0]} status "${cells[3]}"`);
    assert.ok(cells[4].length > 10, `${cells[0]} must say what is still missing`);
  }
});

test('every real-environment item referenced in a row exists in the checklist, and none is marked done without evidence', () => {
  const items = [...doc.matchAll(/^\| (RN-\d+) \|/gm)].map((m) => m[1]);
  assert.ok(items.length >= 10);
  for (const ref of new Set([...doc.slice(0, doc.indexOf('## Needs the real environment')).matchAll(/RN-\d+/g)].map((m) => m[0]))) assert.ok(items.includes(ref), `${ref} is referenced but not defined`);
  for (const line of doc.split('\n').filter((l) => /^\| RN-\d+/.test(l))) assert.match(line, /\| (No|Yes, see [^|]+) \|$/, `${line.slice(0, 40)}: Done must be No, or Yes with a pointer to the evidence`);
});

test('the file says plainly whether the platform is ready', () => {
  assert.match(doc, /\*\*Result today: (NOT READY|READY)/);
  if (doc.includes('NOT READY')) assert.ok(/\| No \|$/m.test(doc), 'NOT READY needs at least one open item');
});
