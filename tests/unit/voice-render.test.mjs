import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPronunciations, checkTemplate, extractVariables, renderTemplate } from '../../apps/api/src/modules/voice-studio/render.mjs';
import { DEFAULT_PROMPT_TEXT, PROMPT_SLOTS } from '../../packages/contracts/src/index.mjs';

test('variables are substituted and a missing value is reported, never spoken as a blank', () => {
  assert.deepEqual(renderTemplate('Hello {name}, order {order_number}.', { name: 'Rahim', order_number: '123' }), { text: 'Hello Rahim, order 123.', missing: [] });
  const r = renderTemplate('Hello {name}, order {order_number}.', { name: 'Rahim' });
  assert.deepEqual(r.missing, ['order_number']);
  assert.deepEqual(extractVariables('{a} and {b} and {a}'), ['a', 'b']);
});

test('the pronunciation dictionary respells terms, longest first, ignoring case', () => {
  const entries = [{ term: 'acme', spoken: 'অ্যাকমি' }, { term: 'acme store', spoken: 'অ্যাকমি স্টোর' }];
  assert.equal(applyPronunciations('Welcome to ACME Store and Acme', entries), 'Welcome to অ্যাকমি স্টোর and অ্যাকমি');
  assert.equal(applyPronunciations('a.b (c)', [{ term: 'a.b', spoken: 'x' }]), 'x (c)', 'terms are literal, not patterns');
});

test('a template may only use the variables of its prompt', () => {
  const intro = PROMPT_SLOTS.find((s) => s.key === 'intro');
  assert.deepEqual(checkTemplate(DEFAULT_PROMPT_TEXT.intro, intro), []);
  assert.match(checkTemplate('Hi {total_amount}', intro)[0], /not available/);
  assert.match(checkTemplate('Hi {business_name', intro)[0], /stray brace/);
  const menu = PROMPT_SLOTS.find((s) => s.key === 'menu');
  assert.match(checkTemplate('Press {greeting}', menu)[0], /Allowed: none/);
});

test('every built-in prompt is valid for its own prompt slot and covers every slot', () => {
  for (const slot of PROMPT_SLOTS) {
    assert.ok(DEFAULT_PROMPT_TEXT[slot.key], `${slot.key} has default wording`);
    assert.deepEqual(checkTemplate(DEFAULT_PROMPT_TEXT[slot.key], slot), [], slot.key);
  }
});

test('prompts that carry order details are never allowed to be static recordings', () => {
  for (const slot of PROMPT_SLOTS) if (slot.variables.length > 0) assert.equal(slot.staticAudioAllowed, false, slot.key);
});
