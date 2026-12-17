import test from 'node:test';
import assert from 'node:assert/strict';
import { nextPlan, startPlan } from '../../apps/api/src/modules/calls/ivr.mjs';

const press = (digits, state = { repeats: 0 }, canTransfer = true) => nextPlan({ state, event: { type: 'dtmf.collected', digits }, canTransfer });
const slots = (plan) => plan.map((p) => p.say ?? p.collect ?? (p.transfer ? 'transfer' : 'hangup'));

test('the call opens with the introduction, the order summary and the menu', () => {
  assert.deepEqual(slots(startPlan({ hasOrderNumber: true, playTestNotice: false }).plan), ['intro', 'order_summary', 'menu']);
  assert.deepEqual(slots(startPlan({ hasOrderNumber: false, playTestNotice: false }).plan), ['intro_plain', 'order_summary', 'menu']);
  assert.deepEqual(slots(startPlan({ hasOrderNumber: true, playTestNotice: true }).plan), ['test_notice', 'intro', 'order_summary', 'menu']);
});

test('key 1 confirms, key 2 transfers, key 3 asks for cancellation', () => {
  const one = press('1'); assert.equal(one.response, 'confirm'); assert.deepEqual(slots(one.plan), ['confirmed', 'goodbye', 'hangup']); assert.equal(one.done, true);
  const two = press('2'); assert.equal(two.response, 'agent'); assert.equal(two.action, 'transfer'); assert.deepEqual(slots(two.plan), ['transfer', 'transfer']);
  const three = press('3'); assert.equal(three.response, 'cancel_request'); assert.deepEqual(slots(three.plan), ['cancellation_received', 'goodbye', 'hangup']);
});

test('key 2 without a customer care number goes straight to the apology and the callback route', () => {
  const r = press('2', { repeats: 0 }, false);
  assert.equal(r.response, 'agent'); assert.equal(r.action, 'hangup'); assert.deepEqual(slots(r.plan), ['transfer_failed', 'goodbye', 'hangup']);
});

test('an invalid key repeats the menu once and then ends the call', () => {
  const first = press('7');
  assert.equal(first.done, false); assert.equal(first.response, null); assert.deepEqual(slots(first.plan), ['invalid_input', 'menu']); assert.equal(first.state.repeats, 1);
  const second = press('9', first.state);
  assert.equal(second.done, true); assert.equal(second.response, 'invalid_input'); assert.deepEqual(slots(second.plan), ['invalid_input', 'goodbye', 'hangup']);
});

test('no key repeats once with the no-input prompt, then ends', () => {
  const first = nextPlan({ state: { repeats: 0 }, event: { type: 'dtmf.timeout' }, canTransfer: true });
  assert.deepEqual(slots(first.plan), ['no_input', 'menu']);
  const second = nextPlan({ state: first.state, event: { type: 'dtmf.timeout' }, canTransfer: true });
  assert.equal(second.response, 'no_input'); assert.equal(second.done, true);
});

test('only the first digit counts and digits other than 1, 2 and 3 are invalid', () => {
  assert.equal(press('12').response, 'confirm');
  for (const d of ['0', '4', '5', '6', '7', '8', '9', '*', '#', '']) assert.equal(press(d).response === 'confirm' || press(d).response === 'agent' || press(d).response === 'cancel_request', false, d);
});
