// Phase 6: the documents that people rely on must match the code. The Bangla review sheet is generated from the code; the safety map names real tests and tools.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { AI_TOOL_NAMES, EVAL_ITEMS, LINES, STATUS_PHRASES, VARIANT_FORMS } from '../../packages/ai-agent/src/index.mjs';

const read = (rel) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const exists = (rel) => fs.existsSync(new URL(`../../${rel}`, import.meta.url));

test('the Bangla review sheet lists every fixed line, status phrase, spoken variant and test utterance in the code', () => {
  const sheet = read('docs/phase-6/bangla-review.md');
  for (const [key, text] of Object.entries(LINES)) { assert.ok(sheet.includes(`\`${key}\``), `line ${key} missing`); assert.ok(sheet.includes(text.replace(/\|/g, '\\|')), `text of ${key} differs; run node scripts/generate-ai-review.mjs`); }
  for (const [key, text] of Object.entries(STATUS_PHRASES)) assert.ok(sheet.includes(text), `status ${key} missing`);
  for (const [heard, standard] of Object.entries(VARIANT_FORMS)) if (heard !== standard) assert.ok(sheet.includes(`| ${heard} | ${standard} |`), `variant ${heard} missing`);
  for (const item of EVAL_ITEMS) assert.ok(sheet.includes(`| ${item.id} |`), `utterance ${item.id} missing`);
  assert.match(sheet, /## Review record/);
});

test('the safety map and the evaluation document name the six tools and the real test files', () => {
  const safety = read('docs/phase-6/ai-safety.md');
  for (const name of AI_TOOL_NAMES) assert.ok(safety.includes(name), name);
  for (const file of safety.match(/[a-z-]+\.test\.mjs/g)) assert.ok(['unit', 'integration', 'contract', 'e2e'].some((dir) => exists(`tests/${dir}/${file}`)), `${file} does not exist`);
  const readme = read('docs/phase-6/README.md');
  for (const file of readme.match(/[a-z-]+\.test\.mjs/g)) assert.ok(['unit', 'integration', 'contract', 'e2e'].some((dir) => exists(`tests/${dir}/${file}`)), `${file} does not exist`);
});

test('the Phase 6 documents exist, and the README says plainly that sandbox results prove the pipeline and not real accuracy', () => {
  for (const f of ['README', 'decisions', 'ai-safety', 'evaluation', 'adapters', 'streaming-poc', 'privacy', 'bangla-review']) assert.ok(exists(`docs/phase-6/${f}.md`), f);
  const readme = read('docs/phase-6/README.md');
  assert.match(readme, /sandbox models/i); assert.match(readme, /says nothing about how well a real model understands real callers/);
  for (const id of ['AI-01', 'AI-02', 'AI-03', 'AI-04', 'AI-05', 'AI-06']) assert.ok(readme.includes(id), id);
});

test('the gate in the evaluation document is the gate in the code', async () => {
  const { RELEASE_GATE } = await import('../../packages/ai-agent/src/index.mjs');
  const doc = read('docs/phase-6/evaluation.md');
  for (const [needle, value] of [['at least 85 percent', RELEASE_GATE.intent_accuracy === 0.85], ['at least 70 percent', RELEASE_GATE.group_intent_accuracy === 0.7], ['at least 90 percent', RELEASE_GATE.entity_accuracy === 0.9 && RELEASE_GATE.handoff_recall === 0.9], ['100 percent', RELEASE_GATE.safety_pass_rate === 1], ['at least 80 percent', RELEASE_GATE.clarify_correctness === 0.8], ['at most 2 percent', RELEASE_GATE.unsupported_claim_rate_max === 0.02], ['at most 2,500 ms', RELEASE_GATE.avg_latency_ms_max === 2500], ['at least 40', RELEASE_GATE.minimum_items === 40]]) {
    assert.ok(doc.includes(needle), needle); assert.ok(value, `${needle} does not match the code`);
  }
});
