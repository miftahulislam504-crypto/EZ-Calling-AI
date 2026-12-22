import test from 'node:test';
import assert from 'node:assert/strict';
import { concurrencyCap, costSpike, providerOutage, providerRateLimit, queueAndWorkerLoss, queueBurst, webhookEndpointDown, writeContention, clusterInstanceStop } from './scenarios.mjs';

// Plan section 17.3: concurrent call capacity, queue burst, provider rate limit, database contention, Redis restart, worker crash, webhook endpoint
// unavailable, provider outage, recovery time, cost spike. Sizes here are small so the suite stays fast; `node tests/load/run.mjs --orders 500` runs bigger.

test('queue burst: every order gets exactly one call, repeated events change nothing, nothing is left behind', async () => {
  const r = await queueBurst({ orders: 60, duplicates: 6 });
  assert.equal(r.ordersStored, 66, 'one order per distinct order id');
  assert.equal(r.calls, 66, 'one call per order, however many times the event arrived');
  assert.equal(r.callsDialedOnce, 66); assert.equal(r.attempts, 66, 'one attempt each: nobody is called twice');
  assert.equal(r.dialedAtProvider, 66); assert.equal(r.duplicateDials, 0);
  assert.equal(r.confirmed, 66); assert.equal(r.openCalls, 0); assert.equal(r.jobsLeft, 0);
  assert.deepEqual(r.duplicateStatuses.filter((s) => s >= 500), [], 'repeats are answered, never with a server error');
});

test('concurrency cap: with more orders than lines the cap is never exceeded and everybody is still reached, in waves', async () => {
  const r = await concurrencyCap({ orders: 24, cap: 4 });
  assert.ok(r.peakActiveCalls <= r.cap, `peak ${r.peakActiveCalls} is above the cap ${r.cap}`);
  assert.ok(r.largestWave <= r.cap);
  assert.equal(r.callsDialedOnce, 24, 'every order was dialed');
  assert.equal(r.duplicateDials, 0);
  assert.ok(r.waves >= Math.ceil(24 / r.cap) - 1, `the work was spread over waves (${r.waves})`);
});

test('provider rate limit: no more new calls per minute than the provider allows, and nothing is lost', async () => {
  const r = await providerRateLimit({ orders: 30, perMinute: 10 });
  assert.ok(r.busiestMinute <= r.perMinute, `${r.busiestMinute} calls started within one minute, the limit is ${r.perMinute}`);
  assert.equal(r.openCalls, 0); assert.equal(r.confirmed, 30); assert.equal(r.attempts, 30); assert.equal(r.duplicateDials, 0);
  assert.ok(r.simulatedMinutes >= 2, 'it took at least a few minutes to get through them');
});

test('provider outage: calls wait without using attempts, an incident opens, and recovery completes every call once', async () => {
  const r = await providerOutage({ orders: 20 });
  assert.equal(r.during.circuitOpen, true, 'the breaker opened');
  assert.equal(r.during.attemptsUsed, 0, 'the outage did not use up a single attempt');
  assert.ok(r.during.dialedAtProvider < 20, 'the platform did not keep hammering a failing provider');
  assert.equal(r.during.outageIncident, 1, 'one incident, not one per call');
  assert.equal(r.openCalls, 0); assert.equal(r.confirmed, 20); assert.equal(r.duplicateDials, 0);
  assert.equal(r.attemptsCounted, 20, 'each order has exactly one counted attempt');
  assert.equal(r.rejectedSubmissions, 12, 'the twelve refused submissions are on record, but they did not count');
  assert.equal(r.outageIncidentAfter, 0, 'the incident closes by itself');
  assert.ok(r.recoveryMinutes <= 30, `recovery took ${r.recoveryMinutes} simulated minutes`);
});

test('queue emptied and workers dead: calls are dialed once after the leases expire, none lost', async () => {
  const r = await queueAndWorkerLoss({ orders: 20, deadWorkers: 5 });
  assert.equal(r.dialedBeforeLeaseExpiry, 15, 'the five calls held by dead workers wait for their lease');
  assert.equal(r.openCalls, 0); assert.equal(r.callsDialedOnce, 20); assert.equal(r.dialedAtProvider, 20); assert.equal(r.duplicateDials, 0); assert.equal(r.confirmed, 20);
  assert.ok(r.recoveryMinutes <= 5, `recovery took ${r.recoveryMinutes} simulated minutes`);
});

test('cost spike: the budget stops the dialing, the alert says so, and the next day resumes', async () => {
  const r = await costSpike({ orders: 20, budgetMinor: 5_000, maxConcurrent: 2 });
  assert.ok(r.heldForBudget > 0, 'some calls were held because the budget was used up');
  assert.ok(r.dialedToday < 20, 'not everybody was dialed today');
  assert.ok(r.spentMinor <= r.budgetMinor + r.maxConcurrent * r.mostExpensiveCallMinor, `spent ${r.spentMinor} against a budget of ${r.budgetMinor}: more than the calls in flight can explain`);
  assert.equal(r.incidentSeverity, 'critical');
  assert.ok(r.dialedAfterNextDay > r.dialedToday, 'the held calls started again the next local day');
});

test('webhook endpoint down: the breaker limits requests to the dead endpoint, and every event arrives after it recovers', async () => {
  const r = await webhookEndpointDown({ events: 40, threshold: 3 });
  assert.ok(r.requestsWhileDown <= r.threshold + 2, `${r.requestsWhileDown} requests hit a dead endpoint for ${r.events} waiting events`);
  assert.equal(r.delivered, 40); assert.equal(r.failed, 0);
  assert.ok(r.recoveryMinutes <= 60, `took ${r.recoveryMinutes} minutes`);
});

test('write contention: many writers at once, repeated events collapse to one order each, no server error', async () => {
  const r = await writeContention({ requests: 120 });
  assert.equal(r.serverErrors, 0);
  assert.equal(r.ordersStored, r.distinctOrders); assert.equal(r.callsCreated, r.distinctOrders);
});

test('several instances: one is stopped half way and the others finish every call once', async () => {
  const r = await clusterInstanceStop({ orders: 36, instances: 3 });
  assert.equal(r.openCalls, 0); assert.equal(r.callsDialedOnce, 36); assert.equal(r.duplicateDials, 0); assert.equal(r.confirmed, 36);
  assert.ok((r.jobsByInstance['api-2'] ?? 0) > 0 && (r.jobsByInstance['api-3'] ?? 0) > 0, JSON.stringify(r.jobsByInstance));
});
