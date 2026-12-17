import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GATE_CRITERIA, evaluateProvider, rankProviders, meetsPhase0Exit, blankProviderEntry,
} from '../../packages/provider-sdk/src/selection-gate.mjs';

function allPass(evidenceType = 'real_network') {
  const entry = blankProviderEntry('p1', 'Provider One');
  for (const c of GATE_CRITERIA) entry.criteria[c.id] = { status: 'pass', evidenceType, evidence: 'test' };
  return entry;
}

test('criteria list matches the plan: 15 criteria, weights sum to 100', () => {
  assert.equal(GATE_CRITERIA.length, 15);
  assert.equal(GATE_CRITERIA.reduce((s, c) => s + c.weight, 0), 100);
  assert.equal(new Set(GATE_CRITERIA.map((c) => c.id)).size, 15);
});

test('blank provider is incomplete with score 0', () => {
  const result = evaluateProvider(blankProviderEntry('blank'));
  assert.equal(result.verdict, 'incomplete');
  assert.equal(result.score, 0);
  assert.ok(result.hardGates.every((g) => g.gate === 'unverified'));
});

test('all criteria passed with real-network evidence is eligible with score 100', () => {
  const result = evaluateProvider(allPass());
  assert.equal(result.verdict, 'eligible');
  assert.equal(result.score, 100);
});

test('documentation-only evidence cannot pass real-network hard gates', () => {
  const result = evaluateProvider(allPass('documentation'));
  assert.equal(result.verdict, 'incomplete');
  assert.ok(result.score < 100);
  const dtmf = result.hardGates.find((g) => g.id === 'dtmf_reliability');
  assert.equal(dtmf.gate, 'unverified');
});

test('a failed hard gate rejects the provider', () => {
  const entry = allPass();
  entry.criteria.caller_id = { status: 'fail', evidenceType: 'real_network', evidence: 'caller id blocked' };
  assert.equal(evaluateProvider(entry).verdict, 'rejected');
});

test('a failed soft criterion does not reject the provider', () => {
  const entry = allPass();
  entry.criteria.portability = { status: 'fail', evidenceType: 'documentation', evidence: 'no export' };
  assert.equal(evaluateProvider(entry).verdict, 'eligible');
});

test('security and regulatory hard gates do not need real-network evidence', () => {
  const entry = allPass();
  entry.criteria.webhook_security = { status: 'pass', evidenceType: 'documentation', evidence: 'HMAC documented' };
  entry.criteria.regulatory = { status: 'pass', evidenceType: 'documentation', evidence: 'license reviewed' };
  assert.equal(evaluateProvider(entry).verdict, 'eligible');
});

test('unknown criteria and invalid values are rejected', () => {
  const entry = blankProviderEntry('bad');
  entry.criteria.made_up = { status: 'pass' };
  assert.throws(() => evaluateProvider(entry), /unknown criterion/);
  const entry2 = blankProviderEntry('bad2');
  entry2.criteria.caller_id = { status: 'maybe' };
  assert.throws(() => evaluateProvider(entry2), /invalid status/);
  assert.throws(() => evaluateProvider({}), /providerId/);
});

test('ranking puts eligible before incomplete before rejected', () => {
  const rejected = allPass();
  rejected.providerId = 'r';
  rejected.criteria.caller_id.status = 'fail';
  const eligible = allPass();
  eligible.providerId = 'e';
  const incomplete = blankProviderEntry('i');
  const ranked = rankProviders([rejected, incomplete, eligible].map(evaluateProvider));
  assert.deepEqual(ranked.map((r) => r.providerId), ['e', 'i', 'r']);
});

test('Phase 0 exit needs an eligible provider with enough successful real-network calls', () => {
  const entry = allPass();
  entry.reliability = { totalCalls: 60, successfulCalls: 59 };
  assert.equal(meetsPhase0Exit([evaluateProvider(entry)]), true);

  entry.reliability = { totalCalls: 20, successfulCalls: 20 };
  assert.equal(meetsPhase0Exit([evaluateProvider(entry)]), false, 'too few calls');

  entry.reliability = { totalCalls: 60, successfulCalls: 50 };
  assert.equal(meetsPhase0Exit([evaluateProvider(entry)]), false, 'success rate too low');

  const noRun = allPass();
  noRun.reliability = null;
  assert.equal(meetsPhase0Exit([evaluateProvider(noRun)]), false, 'no run recorded');
});

test('invalid reliability counts are rejected', () => {
  const entry = allPass();
  entry.reliability = { totalCalls: 5, successfulCalls: 9 };
  assert.throws(() => evaluateProvider(entry), /reliability/);
});
