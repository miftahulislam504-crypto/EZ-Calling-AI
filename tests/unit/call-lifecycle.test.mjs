import test from 'node:test';
import assert from 'node:assert/strict';
import { CALL_STATES, CALL_TERMINAL_STATES, CALL_TRANSITIONS, CALL_INITIAL_STATE, findCallTransition, isTerminalCallState } from '../../packages/contracts/src/index.mjs';

test('every transition uses known states and a known actor', () => {
  for (const t of CALL_TRANSITIONS) {
    assert.ok(CALL_STATES.includes(t.from), `from ${t.from}`);
    assert.ok(CALL_STATES.includes(t.to), `to ${t.to}`);
    assert.ok(['platform', 'provider', 'customer'].includes(t.actor), `${t.from}->${t.to} actor`);
  }
});

test('a state and trigger pair has exactly one outcome, so a callback can never be ambiguous', () => {
  const seen = new Set();
  for (const t of CALL_TRANSITIONS) { const key = `${t.from}|${t.trigger}`; assert.ok(!seen.has(key), `duplicate ${key}`); seen.add(key); }
});

test('finished calls never change state again', () => {
  for (const state of CALL_TERMINAL_STATES) {
    assert.equal(CALL_TRANSITIONS.filter((t) => t.from === state).length, 0, `${state} has outgoing transitions`);
    assert.ok(isTerminalCallState(state));
  }
});

test('every state can be reached from SCHEDULED and every waiting state can finish', () => {
  const reach = new Set([CALL_INITIAL_STATE]);
  for (let i = 0; i < CALL_STATES.length; i += 1) for (const t of CALL_TRANSITIONS) if (reach.has(t.from)) reach.add(t.to);
  assert.deepEqual([...reach].sort(), [...CALL_STATES].sort());
  for (const state of CALL_STATES.filter((s) => !CALL_TERMINAL_STATES.includes(s))) {
    const can = new Set([state]);
    for (let i = 0; i < CALL_STATES.length; i += 1) for (const t of CALL_TRANSITIONS) if (can.has(t.from)) can.add(t.to);
    assert.ok(CALL_TERMINAL_STATES.some((s) => can.has(s)), `${state} cannot finish`);
  }
});

test('the happy path and the failure paths are all allowed, and shortcuts are not', () => {
  const walk = (start, triggers) => triggers.reduce((s, trig) => { const t = findCallTransition(s, trig); assert.ok(t, `${s} + ${trig}`); return t.to; }, start);
  assert.equal(walk('SCHEDULED', ['claimed', 'submitting', 'provider_accepted', 'call_answered', 'ivr_started', 'response_recorded']), 'COMPLETED');
  assert.equal(walk('SCHEDULED', ['claimed', 'submitting', 'provider_accepted', 'call_answered', 'ivr_started', 'transfer_requested', 'transfer_connected']), 'TRANSFERRED');
  assert.equal(walk('SCHEDULED', ['claimed', 'submitting', 'provider_accepted', 'no_answer', 'retry_scheduled']), 'SCHEDULED');
  assert.equal(walk('SCHEDULED', ['claimed', 'submitting', 'provider_accepted', 'busy', 'retries_exhausted']), 'FAILED');
  assert.equal(findCallTransition('SCHEDULED', 'response_recorded'), null, 'a waiting call cannot be completed');
  assert.equal(findCallTransition('COMPLETED', 'cancelled'), null);
  assert.equal(findCallTransition('RINGING', 'response_recorded'), null, 'a ringing call has no customer response yet');
  assert.equal(findCallTransition('ANSWERED', 'transfer_connected'), null);
});
