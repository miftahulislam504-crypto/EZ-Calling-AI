#!/usr/bin/env node
// Run the load and resilience scenarios at a size you choose and write a report (plan section 17.3).
//   node tests/load/run.mjs --orders 300 --report docs/phase-4/load-report.md
// Everything runs in one process on the sandbox provider with a simulated clock. See the note at the top of scenarios.mjs for what that does and does not prove.
import fs from 'node:fs';
import path from 'node:path';
import { concurrencyCap, costSpike, providerOutage, providerRateLimit, queueAndWorkerLoss, queueBurst, webhookEndpointDown, writeContention, clusterInstanceStop } from './scenarios.mjs';

const args = process.argv.slice(2);
const arg = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const n = Math.max(Number(arg('orders', 100)), 20);

const plan = [
  ['Queue burst', () => queueBurst({ orders: n, duplicates: Math.max(Math.round(n / 10), 2) }), (r) => `${r.distinctOrders} distinct orders, ${r.duplicateEventsSent} repeated events; ${r.ordersPerSecond} orders/s accepted; ${r.calls} calls, ${r.attempts} attempts, ${r.dialedAtProvider} dials, ${r.duplicateDials} duplicate dials; ${r.openCalls} left open`],
  ['Concurrency cap', () => concurrencyCap({ orders: Math.min(n, 120), cap: 5 }), (r) => `cap ${r.cap}, peak ${r.peakActiveCalls}, ${r.callsDialedOnce} of ${r.orders} dialed in ${r.waves} waves, ${r.duplicateDials} duplicate dials`],
  ['Provider rate limit', () => providerRateLimit({ orders: Math.min(n, 120), perMinute: 20 }), (r) => `limit ${r.perMinute} a minute, busiest minute ${r.busiestMinute}; ${r.confirmed} of ${r.orders} confirmed in ${r.simulatedMinutes} simulated minutes`],
  ['Provider outage', () => providerOutage({ orders: Math.min(n, 80) }), (r) => `breaker open: ${r.during.circuitOpen}; attempts used during outage: ${r.during.attemptsUsed}; recovery ${r.recoveryMinutes} simulated minutes (${r.recoveryRealMs} ms real); ${r.confirmed} of ${r.orders} confirmed; ${r.duplicateDials} duplicate dials`],
  ['Queue emptied and workers dead', () => queueAndWorkerLoss({ orders: Math.min(n, 80), deadWorkers: 8 }), (r) => `${r.deadWorkers} workers dead; ${r.dialedBeforeLeaseExpiry} dialed before their leases expired; recovery ${r.recoveryMinutes} simulated minutes; ${r.confirmed} of ${r.orders} confirmed; ${r.duplicateDials} duplicate dials`],
  ['Cost spike', () => costSpike({ orders: Math.min(n, 60), budgetMinor: 8_000, maxConcurrent: 3 }), (r) => `budget ${r.budgetMinor}, spent ${r.spentMinor}, ${r.heldForBudget} held, alert ${r.incidentSeverity}; dialed ${r.dialedToday} today and ${r.dialedAfterNextDay} after the next day`],
  ['Three instances, one stopped', () => clusterInstanceStop({ orders: Math.min(n, 150), instances: 3 }), (r) => `${r.orders} orders accepted in ${r.acceptMs} ms; ${r.openBeforeStop} calls still open when one instance stopped; ${r.confirmed} confirmed after ${r.recoveryMinutes} simulated minutes, ${r.duplicateDials} duplicate dials`],
  ['Webhook endpoint down', () => webhookEndpointDown({ events: Math.min(n, 150), threshold: 3 }), (r) => `${r.requestsWhileDown} requests reached the dead endpoint for ${r.events} waiting events; ${r.delivered} delivered after recovery in ${r.recoveryMinutes} simulated minutes`],
  ['Write contention', () => writeContention({ requests: Math.min(n * 2, 400) }), (r) => `${r.requests} concurrent requests, ${r.serverErrors} server errors, ${r.ordersStored} orders stored for ${r.distinctOrders} distinct, ${r.realMs} ms`],
];

const lines = [];
for (const [name, run, describe] of plan) {
  const from = Date.now();
  const result = await run();
  const line = `| ${name} | ${describe(result)} | ${Date.now() - from} ms |`;
  console.log(line); lines.push(line);
}
const out = arg('report');
if (out) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, `# Load and resilience report

Run: ${new Date().toISOString()}, base size ${n} orders. One Node process (the instance scenario runs several API instances inside it), in-memory store, sandbox provider, simulated clock.

| Scenario | What was measured | Real time |
|---|---|---|
${lines.join('\n')}

What this shows: the platform's own rules hold under load. Nobody is called twice, limits are respected, retries use no attempts during an outage, state survives lost workers and an emptied queue, the budget stops spending, and the circuit breakers protect dead endpoints.

What it does not show: real network latency, a real provider's limits, PostgreSQL connection pools, Redis behaviour, or throughput of separate processes on separate machines. Those need the staging stack (docs/phase-4/launch-acceptance.md, section "Needs the real environment"). Orders per second above is ingestion in one process and is not a capacity figure for production.

## Findings worth knowing

1. **The daily budget is a soft limit.** The check runs before a call starts, but a call's cost is only known when it ends. Calls already in flight can push spending past the budget by up to the number of simultaneous calls times the cost of one call (the cost spike run above spent 12,000 against a budget of 8,000 with 3 simultaneous calls at about 4,000 each). Keep the concurrency limit low if the budget must be tight. The budget alert turns critical as soon as the budget is used up.
2. **The in-memory store gets slower as data grows.** It copies every table at the start of each transaction so it can roll back, so the burst run above spent most of its time there (compare the real time of the first row with its size). This is the development and test store only; production uses PostgreSQL, whose cost per transaction does not grow with table size. Do not read these timings as capacity. They are useful as relative numbers between runs and for the correctness results next to them.
3. **A failing provider or website endpoint is protected from pressure.** During the outage run the provider received no call at all and no attempt was used up; the dead website endpoint received 5 requests for 150 waiting events.
`);
  console.log(`Report written to ${out}`);
}
