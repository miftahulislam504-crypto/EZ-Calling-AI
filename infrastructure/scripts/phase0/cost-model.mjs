#!/usr/bin/env node
// Phase 0 cost and concurrency model (see docs/phase-0/07-cost-concurrency-model.md).
// Usage: node cost-model.mjs [scenario.json]
// All inputs in the example file are PLACEHOLDERS; replace them with measured provider values.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function billedSeconds(seconds, { billingIncrementSeconds = 1, minimumBilledSeconds = 0 } = {}) {
  if (!(seconds > 0)) return 0;
  const base = Math.max(seconds, minimumBilledSeconds);
  return Math.ceil(base / billingIncrementSeconds) * billingIncrementSeconds;
}

const money = (value) => Number(value.toFixed(4));

export function computeCostModel({ scenario, provider }) {
  const s = scenario;
  const p = provider;
  const rate = p.ratePerMinute;

  const attemptsPerDay = s.ordersPerDay * s.avgAttemptsPerOrder;
  const answeredPerDay = attemptsPerDay * s.answerRate;
  const unansweredPerDay = attemptsPerDay - answeredPerDay;
  const confirmedPerDay = answeredPerDay * s.confirmRateOfAnswered;
  const transfersPerDay = answeredPerDay * s.transferRateOfAnswered;

  const answeredCallCost = (billedSeconds(s.avgConnectedSeconds, p) / 60) * rate + (p.ttsCostPerCall ?? 0) + (p.perAttemptFee ?? 0);
  const unansweredCallCost = (p.chargeForUnanswered ? (billedSeconds(s.avgRingSeconds, p) / 60) * rate : 0) + (p.perAttemptFee ?? 0);
  const transferCost = p.transferLegBilled ? (billedSeconds(s.avgTransferLegSeconds, p) / 60) * (p.transferRatePerMinute ?? rate) : 0;

  const dailyCost = answeredPerDay * answeredCallCost + unansweredPerDay * unansweredCallCost + transfersPerDay * transferCost;
  const monthlyCost = dailyCost * 30 + (p.numberMonthlyFee ?? 0);

  const avgOccupancySeconds = s.answerRate * (s.avgRingSeconds + s.avgConnectedSeconds) + (1 - s.answerRate) * s.avgRingSeconds;
  const peakAttemptsPerHour = attemptsPerDay * s.peakHourShare;
  const peakConcurrentCalls = (peakAttemptsPerHour * avgOccupancySeconds) / 3600;

  return {
    provider: p.name,
    currency: p.currency,
    attemptsPerDay: money(attemptsPerDay),
    answeredPerDay: money(answeredPerDay),
    confirmedPerDay: money(confirmedPerDay),
    costPerAnsweredCall: money(answeredCallCost),
    costPerUnansweredAttempt: money(unansweredCallCost),
    costPerTransfer: money(transferCost),
    dailyCost: money(dailyCost),
    monthlyCost: money(monthlyCost),
    costPerConfirmedOrder: confirmedPerDay > 0 ? money(dailyCost / confirmedPerDay) : null,
    peakConcurrentCalls: money(peakConcurrentCalls),
    recommendedConcurrencyLimit: Math.max(1, Math.ceil(peakConcurrentCalls * (s.safetyFactor ?? 1.5))),
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const file = process.argv[2] ?? path.join(root, 'docs/phase-0/data/cost-scenario.example.json');
  const input = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const provider of input.providers) {
    console.log(JSON.stringify(computeCostModel({ scenario: input.scenario, provider }), null, 2));
  }
}
