import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ORDER_INITIAL_STATE, ORDER_STATES, ORDER_TERMINAL_STATES, ORDER_TRANSITIONS, evaluateWebsiteEvent, findTransition } from '../../packages/contracts/src/index.mjs';

const spec = JSON.parse(fs.readFileSync('docs/phase-0/specs/order-lifecycle.json', 'utf8'));
const key = (t) => `${t.from}|${t.to}|${t.actor}|${t.trigger}`;

test('the transition table in code is the one in the Phase 0 specification', () => {
  assert.deepEqual([...ORDER_TRANSITIONS.map(key)].sort(), [...spec.transitions.map(key)].sort());
  assert.deepEqual([...ORDER_STATES].sort(), [...spec.states].sort());
  assert.equal(ORDER_INITIAL_STATE, spec.initial_state ?? 'PENDING');
});

test('every state is reachable from PENDING and terminal states have no way out', () => {
  const reach = new Set([ORDER_INITIAL_STATE]);
  for (let i = 0; i < ORDER_STATES.length; i += 1) for (const t of ORDER_TRANSITIONS) if (reach.has(t.from)) reach.add(t.to);
  assert.deepEqual([...reach].sort(), [...ORDER_STATES].sort());
  for (const state of ORDER_TERMINAL_STATES) assert.equal(ORDER_TRANSITIONS.filter((t) => t.from === state).length, 0, state);
});

test('a cancellation request never reaches CANCELLED on its own; only the website or business policy completes it', () => {
  const toCancelled = ORDER_TRANSITIONS.filter((t) => t.to === 'CANCELLED');
  assert.ok(toCancelled.every((t) => ['website', 'business_policy'].includes(t.actor)));
  assert.ok(!ORDER_TRANSITIONS.some((t) => ['customer_ivr', 'agent'].includes(t.actor) && t.to === 'CANCELLED'));
  assert.equal(findTransition('CONFIRMATION_PENDING', 'customer_ivr', 'dtmf_3').to, 'CANCELLATION_REQUESTED');
});

test('website events are evaluated against the current state', () => {
  const cases = [
    ['PENDING', 'order.cancelled', true, 'CANCELLED', null],
    ['PENDING', 'order.processing', false, 'PENDING', 'transition_not_allowed'],
    ['CONFIRMED', 'order.processing', true, 'PROCESSING', null],
    ['SHIPPED', 'order.delivered', true, 'DELIVERED', null],
    ['DELIVERED', 'order.cancelled', false, 'DELIVERED', 'terminal_state'],
    ['CANCELLED', 'order.delivered', false, 'CANCELLED', 'terminal_state'],
    ['CANCELLATION_REQUESTED', 'order.cancellation_requested', false, 'CANCELLATION_REQUESTED', 'already_in_state'],
    ['SHIPPED', 'shipment.out_for_delivery', false, 'SHIPPED', 'no_state_change'],
  ];
  for (const [from, trigger, applied, to, reason] of cases) assert.deepEqual(evaluateWebsiteEvent(from, trigger), { applied, to, reason }, `${from} ${trigger}`);
});
