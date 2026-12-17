import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const spec = JSON.parse(fs.readFileSync(new URL('../../docs/phase-0/specs/order-lifecycle.json', import.meta.url), 'utf8'));
const PLAN_ORDER_STATES = [
  'PENDING', 'CONFIRMATION_PENDING', 'CONFIRMED', 'CANCELLATION_REQUESTED', 'CANCELLED', 'PROCESSING', 'SHIPPED', 'DELIVERED',
];

test('states equal the plan section 8.1 order states', () => {
  assert.deepEqual([...spec.states].sort(), [...PLAN_ORDER_STATES].sort());
});

test('every transition references known states and actors, with no duplicates', () => {
  const seen = new Set();
  for (const t of spec.transitions) {
    assert.ok(spec.states.includes(t.from), `unknown from ${t.from}`);
    assert.ok(spec.states.includes(t.to), `unknown to ${t.to}`);
    assert.ok(spec.actors.includes(t.actor), `unknown actor ${t.actor}`);
    assert.ok(t.trigger, 'trigger required');
    const key = `${t.from}>${t.to}>${t.actor}>${t.trigger}`;
    assert.ok(!seen.has(key), `duplicate transition ${key}`);
    seen.add(key);
  }
});

test('terminal states have no outgoing transitions', () => {
  for (const t of spec.transitions) assert.ok(!spec.terminal.includes(t.from), `${t.from} is terminal`);
});

test('every state is reachable from the initial state and every non-terminal state can progress', () => {
  const reachable = new Set([spec.initial]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of spec.transitions) {
      if (reachable.has(t.from) && !reachable.has(t.to)) {
        reachable.add(t.to);
        grew = true;
      }
    }
  }
  assert.deepEqual([...reachable].sort(), [...spec.states].sort());
  for (const state of spec.states.filter((s) => !spec.terminal.includes(s))) {
    assert.ok(spec.transitions.some((t) => t.from === state), `${state} has no outgoing transition`);
  }
});

test('business rule: a customer keypad response never cancels an order directly', () => {
  const direct = spec.transitions.filter((t) => t.actor === 'customer_ivr' && t.to === 'CANCELLED');
  assert.equal(direct.length, 0);
  const viaKey3 = spec.transitions.find((t) => t.actor === 'customer_ivr' && t.trigger === 'dtmf_3');
  assert.equal(viaKey3.to, 'CANCELLATION_REQUESTED');
  const viaKey1 = spec.transitions.find((t) => t.actor === 'customer_ivr' && t.trigger === 'dtmf_1');
  assert.equal(viaKey1.to, 'CONFIRMED');
});

test('business rule: provider callbacks are not an actor that can write order state', () => {
  assert.ok(!spec.actors.includes('provider'));
});
