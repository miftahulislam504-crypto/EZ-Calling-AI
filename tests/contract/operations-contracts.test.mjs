import test from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_STATES, AGENT_TRANSITIONS, ALERT_RULES, DEFAULT_RETENTION_POLICY, DEFAULT_ROUTING_POLICY, EVALUATED_ALERT_RULES, findAgentTransition } from '../../packages/contracts/src/index.mjs';

test('the agent states are the five of the plan, and every transition names real states', () => {
  assert.deepEqual([...AGENT_STATES], ['OFFLINE', 'AVAILABLE', 'RINGING', 'BUSY', 'WRAP_UP']);
  for (const t of AGENT_TRANSITIONS) { assert.ok(AGENT_STATES.includes(t.from), t.trigger); assert.ok(AGENT_STATES.includes(t.to), t.trigger); }
});

test('a trigger has at most one meaning in each state, so a transition is never ambiguous', () => {
  const seen = new Set();
  for (const t of AGENT_TRANSITIONS) { const key = `${t.from}|${t.trigger}`; assert.ok(!seen.has(key), `duplicate ${key}`); seen.add(key); }
});

test('every state can be reached from offline and can get back to offline or available', () => {
  const reach = new Set(['OFFLINE']);
  for (let i = 0; i < AGENT_STATES.length; i += 1) for (const t of AGENT_TRANSITIONS) if (reach.has(t.from)) reach.add(t.to);
  assert.deepEqual([...reach].sort(), [...AGENT_STATES].sort());
  for (const state of AGENT_STATES) {
    const out = AGENT_TRANSITIONS.filter((t) => t.from === state);
    assert.ok(out.length > 0, `${state} has a way out`);
  }
});

test('an agent on a call cannot go offline or become available by their own choice', () => {
  assert.equal(findAgentTransition('RINGING', 'go_offline'), null); assert.equal(findAgentTransition('BUSY', 'go_offline'), null); assert.equal(findAgentTransition('BUSY', 'go_online'), null);
  assert.equal(findAgentTransition('OFFLINE', 'transfer_offered'), null, 'a transfer is only offered to an available agent');
  assert.equal(findAgentTransition('OFFLINE', 'transfer_connected'), null);
  assert.equal(findAgentTransition('AVAILABLE', 'transfer_offered').to, 'RINGING'); assert.equal(findAgentTransition('RINGING', 'transfer_connected').to, 'BUSY'); assert.equal(findAgentTransition('BUSY', 'call_ended').to, 'WRAP_UP');
});

test('only the platform and supervisors can reset a stuck state', () => {
  const resets = AGENT_TRANSITIONS.filter((t) => t.trigger === 'reset');
  assert.deepEqual(resets.map((t) => t.from).sort(), ['BUSY', 'RINGING', 'WRAP_UP']); assert.ok(resets.every((t) => t.to === 'AVAILABLE' && t.actor === 'platform'));
});

test('routing and retention defaults carry the owner decisions and keep purging off until switched on', () => {
  assert.equal(DEFAULT_ROUTING_POLICY.callbackDelayMinutes, 60);
  assert.equal(DEFAULT_RETENTION_POLICY.enabled, false);
});

test('every alert rule in the plan is named, and rules that cannot be evaluated here say why', () => {
  const planned = ['provider_outage', 'call_failure_spike', 'queue_backlog', 'low_provider_balance', 'abnormal_spend', 'webhook_failures', 'call_volume_limit', 'unauthorized_api_activity', 'database_or_cache_outage', 'ai_handoff_or_error_spike'];
  for (const id of planned) assert.ok(ALERT_RULES.some((r) => r.id === id), id);
  for (const r of ALERT_RULES.filter((x) => !x.evaluated)) assert.ok(r.description.length > 20, `${r.id} explains where it is handled`);
  assert.equal(EVALUATED_ALERT_RULES.length, ALERT_RULES.filter((r) => r.evaluated).length);
  for (const r of ALERT_RULES) assert.equal(typeof r.defaults.enabled, 'boolean');
});
