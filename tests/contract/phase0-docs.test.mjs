import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (rel) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const pack = read('docs/phase-0/bangla-prompt-pack.md');
const BANGLA = /[\u0980-\u09FF]/;

const sections = pack.split(/^### (?=P\d{2} )/m).slice(1).map((s) => ({ id: s.slice(0, 3), body: s }));

test('Bangla prompt pack contains prompts P01 to P12, each with Bangla text in a quote block', () => {
  assert.deepEqual(sections.map((s) => s.id), Array.from({ length: 12 }, (_, i) => `P${String(i + 1).padStart(2, '0')}`));
  for (const { id, body } of sections) {
    const quote = body.split('\n').filter((line) => line.startsWith('> '));
    assert.ok(quote.length >= 1, `${id} has no quote block`);
    assert.ok(quote.some((line) => BANGLA.test(line)), `${id} has no Bangla text`);
  }
});

test('the menu prompt offers exactly keys one, two and three', () => {
  const p03 = sections.find((s) => s.id === 'P03').body;
  for (const word of ['এক', 'দুই', 'তিন']) assert.ok(p03.includes(word), `P03 missing ${word}`);
});

test('the introduction states that the call is automated', () => {
  assert.ok(sections.find((s) => s.id === 'P01').body.includes('স্বয়ংক্রিয়'));
});

test('prompt ids referenced by the use case and rules documents exist in the pack', () => {
  const ids = new Set(sections.map((s) => s.id));
  for (const doc of ['docs/phase-0/01-first-use-case.md', 'docs/phase-0/03-confirmation-cancellation-rules.md']) {
    for (const [ref] of read(doc).matchAll(/\bP\d{2}\b/g)) assert.ok(ids.has(ref), `${doc} references unknown prompt ${ref}`);
  }
});

test('order lifecycle document table matches the machine-readable specification', () => {
  const spec = JSON.parse(read('docs/phase-0/specs/order-lifecycle.json'));
  const fromSpec = new Set(spec.transitions.map((t) => `${t.from}|${t.to}|${t.actor}|${t.trigger}`));
  const fromDoc = new Set(
    read('docs/phase-0/02-order-lifecycle.md')
      .split('\n')
      .map((line) => /^\| ([A-Z_]+) \| ([A-Z_]+) \| ([a-z_]+) \| ([A-Za-z0-9_.]+) \|$/.exec(line))
      .filter(Boolean)
      .map((m) => `${m[1]}|${m[2]}|${m[3]}|${m[4]}`),
  );
  assert.deepEqual([...fromDoc].sort(), [...fromSpec].sort());
});

test('rules document defines the ten eligibility checks and thirteen business rules', () => {
  const rules = read('docs/phase-0/03-confirmation-cancellation-rules.md');
  for (let i = 1; i <= 10; i += 1) assert.ok(rules.includes(`E-${String(i).padStart(2, '0')}`), `missing E-${i}`);
  for (let i = 1; i <= 13; i += 1) assert.ok(rules.includes(`R-${String(i).padStart(2, '0')}`), `missing R-${i}`);
});

test('test plan covers every gate criterion that needs real-network evidence', () => {
  const plan = read('docs/phase-0/05-provider-test-plan.md');
  for (const id of ['outbound_coverage', 'caller_id', 'bangla_audio', 'dtmf_reliability', 'status_webhooks', 'transfer_bridge', 'concurrency']) {
    assert.ok(plan.includes(id), `test plan has no test feeding ${id}`);
  }
});
