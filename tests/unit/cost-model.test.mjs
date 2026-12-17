import test from 'node:test';
import assert from 'node:assert/strict';
import { billedSeconds, computeCostModel } from '../../infrastructure/scripts/phase0/cost-model.mjs';

test('billedSeconds applies increment and minimum', () => {
  assert.equal(billedSeconds(0, { billingIncrementSeconds: 60 }), 0);
  assert.equal(billedSeconds(45, { billingIncrementSeconds: 60 }), 60);
  assert.equal(billedSeconds(61, { billingIncrementSeconds: 60 }), 120);
  assert.equal(billedSeconds(7, { billingIncrementSeconds: 1, minimumBilledSeconds: 30 }), 30);
  assert.equal(billedSeconds(7, { billingIncrementSeconds: 6 }), 12);
});

const scenario = {
  ordersPerDay: 100, avgAttemptsPerOrder: 2, answerRate: 0.5, confirmRateOfAnswered: 0.8,
  transferRateOfAnswered: 0.1, avgRingSeconds: 20, avgConnectedSeconds: 45, avgTransferLegSeconds: 120,
  peakHourShare: 0.25, safetyFactor: 1.5,
};
const provider = {
  name: 'Test', currency: 'BDT', ratePerMinute: 1, billingIncrementSeconds: 60, minimumBilledSeconds: 0,
  chargeForUnanswered: false, perAttemptFee: 0, ttsCostPerCall: 0, numberMonthlyFee: 100,
  transferLegBilled: true, transferRatePerMinute: 1,
};

test('computes daily and monthly cost, cost per confirmed order and concurrency', () => {
  const r = computeCostModel({ scenario, provider });
  assert.equal(r.attemptsPerDay, 200);
  assert.equal(r.answeredPerDay, 100);
  assert.equal(r.confirmedPerDay, 80);
  assert.equal(r.costPerAnsweredCall, 1); // 45s billed as one 60s increment at rate 1/min
  assert.equal(r.costPerUnansweredAttempt, 0);
  assert.equal(r.costPerTransfer, 2); // 120s -> 2 minutes
  assert.equal(r.dailyCost, 120); // 100 answered * 1 + 10 transfers * 2
  assert.equal(r.monthlyCost, 3700); // 120 * 30 + 100
  assert.equal(r.costPerConfirmedOrder, 1.5);
  // occupancy = 0.5*(20+45) + 0.5*20 = 42.5s; peak attempts/hour = 50; 50*42.5/3600
  assert.equal(r.peakConcurrentCalls, 0.5903);
  assert.equal(r.recommendedConcurrencyLimit, 1);
});

test('charging for unanswered attempts and per-attempt fees raise the cost', () => {
  const base = computeCostModel({ scenario, provider });
  const costly = computeCostModel({
    scenario,
    provider: { ...provider, chargeForUnanswered: true, perAttemptFee: 0.5 },
  });
  assert.ok(costly.dailyCost > base.dailyCost);
  assert.equal(costly.costPerUnansweredAttempt, 1.5); // 20s -> one minute + 0.5 fee
});

test('zero answered calls yields null cost per confirmed order', () => {
  const r = computeCostModel({ scenario: { ...scenario, answerRate: 0 }, provider });
  assert.equal(r.costPerConfirmedOrder, null);
});

test('recommended concurrency scales with volume', () => {
  const r = computeCostModel({ scenario: { ...scenario, ordersPerDay: 5000 }, provider });
  assert.ok(r.recommendedConcurrencyLimit > 10);
});
