import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { GATE_CRITERIA, evaluateProvider, meetsPhase0Exit } from '../../packages/provider-sdk/src/selection-gate.mjs';
import { computeCostModel } from '../../infrastructure/scripts/phase0/cost-model.mjs';
import { DEFAULT_MAPPING } from '../../infrastructure/scripts/phase0/analyze-capture.mjs';

const read = (p) => JSON.parse(fs.readFileSync(new URL(`../../docs/phase-0/data/${p}`, import.meta.url), 'utf8'));

test('provider results template lists every gate criterion and evaluates as incomplete', () => {
  const template = read('provider-results.template.json');
  assert.ok(template.providers.length >= 3);
  for (const p of template.providers) {
    assert.deepEqual(Object.keys(p.criteria).sort(), GATE_CRITERIA.map((c) => c.id).sort());
  }
  const evaluations = template.providers.map(evaluateProvider);
  assert.ok(evaluations.every((e) => e.verdict === 'incomplete'));
  assert.equal(meetsPhase0Exit(evaluations, template.exitThresholds), false);
});

test('cost scenario example runs through the model', () => {
  const input = read('cost-scenario.example.json');
  for (const provider of input.providers) {
    const result = computeCostModel({ scenario: input.scenario, provider });
    assert.ok(result.dailyCost > 0);
    assert.ok(result.recommendedConcurrencyLimit >= 1);
  }
});

test('capture mapping example uses the same keys as the analyzer defaults', () => {
  assert.deepEqual(Object.keys(read('capture-mapping.example.json')).sort(), Object.keys(DEFAULT_MAPPING).sort());
});

test('evidence log template carries the documented columns', () => {
  const header = fs.readFileSync(new URL('../../docs/phase-0/evidence/evidence-log.template.csv', import.meta.url), 'utf8').trim();
  assert.equal(
    header,
    'test_id,date_time_utc,provider,operator,handset_id,network_condition,provider_call_id,expected,observed,result,listener_rating_1_to_5,notes',
  );
});
