// Load and resilience scenarios (plan section 17.3). Each scenario starts its own application on the sandbox provider with a manual clock, runs one kind of
// stress, and returns what it measured. The tests in this folder assert on the numbers; `node tests/load/run.mjs` runs bigger sizes and writes a report.
//
// What this measures: the platform's own logic (scheduling, limits, idempotency, recovery) in one process, on the in-memory store, with a simulated
// provider and a simulated clock. What it cannot measure: the real network, PostgreSQL connection pools, Redis, or a real provider's limits. Those
// need the staging stack (docs/phase-4/launch-acceptance.md, "Needs the real environment").
import { startCluster, setupClusterWorkspace } from '../helpers/cluster-fixtures.mjs';
import { performance } from 'node:perf_hooks';
import { setupVoice, startVoiceApp, sampleEvent, sampleOrder, settle } from '../helpers/voice-fixtures.mjs';
import { startTestApp } from '../helpers/test-app.mjs';
import { fastWebhooks, setupIntegration } from '../helpers/integration-fixtures.mjs';
import { createReceiver } from '../../infrastructure/scripts/phase2/webhook-receiver.mjs';

/** A valid Bangladesh mobile number per customer. The last digit picks the sandbox scenario (1 confirms, 4 never answers). */
export const phone = (i, last = 1) => `+88017${String(i * 10 + last).padStart(8, '0')}`;
const ACTIVE = new Set(['QUEUED', 'SUBMITTING', 'RINGING', 'ANSWERED', 'IN_PROGRESS', 'TRANSFER_PENDING']);
const table = (t, name) => t.app.core.db.table(name);
const rows = (t, name, pred = () => true) => table(t, name).find(pred);
const ms = (from) => Math.round(performance.now() - from);

/** Place `n` orders for `n` different customers, `batch` at a time, the way a busy website would. Returns real milliseconds taken. */
async function placeMany(v, n, { batch = 20, last = 1 } = {}) {
  const from = performance.now();
  for (let start = 0; start < n; start += batch) {
    await Promise.all(Array.from({ length: Math.min(batch, n - start) }, (_, k) => v.place(1, { customer: { name: `Customer ${start + k}`, phone: phone(start + k, last), language: 'bn' } })));
  }
  return ms(from);
}

/** Keep running the platform until every call has a final outcome (or `maxMinutes` of simulated time pass). */
async function runToCompletion(t, v, { stepMinutes = 1, maxMinutes = 240 } = {}) {
  const from = performance.now(); let minutes = 0;
  const open = () => rows(t, 'calls', (c) => !c.final_outcome && c.status !== 'CANCELLED').length;
  while (open() > 0 && minutes < maxMinutes) { await v.advance(stepMinutes); minutes += stepMinutes; }
  return { simulatedMinutes: minutes, realMs: ms(from), openCalls: open() };
}

const counts = (t, v) => ({
  calls: rows(t, 'calls').length, attempts: rows(t, 'call_attempts').length, attemptsCounted: rows(t, 'calls').reduce((sum, c) => sum + c.attempt_count, 0), rejectedSubmissions: rows(t, 'call_attempts', (a) => a.submit_state === 'rejected').length, dialedAtProvider: v.sandbox().calls().length,
  callsDialedOnce: new Set(rows(t, 'call_attempts').map((a) => a.call_id)).size,
  confirmed: rows(t, 'calls', (c) => c.final_outcome === 'confirmed').length,
  duplicateDials: v.sandbox().calls().length - new Set(v.sandbox().calls().map((c) => c.clientReference)).size,
});

/** One workspace, `n` orders arrive almost at once, all due at the same moment. Nobody may be called twice and nobody may be forgotten. */
export async function queueBurst({ orders = 60, duplicates = 6 } = {}) {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.owner.client.patch(`/businesses/${v.businessId}/contact-policy`, { maxConcurrentCalls: 200 });
    await v.owner.client.patch(`/businesses/${v.businessId}/provider-accounts/${v.account.id}`, { concurrencyLimit: 1000, rateLimitPerMinute: 100_000 });
    const ingestMs = await placeMany(v, orders);
    // the website retries: the same order event is sent three times at once, for several different orders
    const sent = await Promise.all(Array.from({ length: duplicates * 3 }, (_, i) => {
      const k = i % duplicates;
      return v.api.post('/events', sampleEvent('order.created', sampleOrder({ order_id: `ORD-DUP-${k}`, customer: { name: 'Repeat', phone: phone(orders + k), language: 'bn' } }), { event_id: `evt_dup_${k}`, occurred_at: new Date(t.clock.nowMs() - 30_000).toISOString() }));
    }));
    const again = sent;
    const run = await runToCompletion(t, v, { stepMinutes: 61 });
    const c = counts(t, v);
    return { scenario: 'queue burst', orders, ingestMs, ordersPerSecond: Math.round((orders * 1000) / Math.max(ingestMs, 1)), distinctOrders: orders + duplicates, duplicateEventsSent: duplicates * 3, duplicateStatuses: [...new Set(again.map((r) => r.status))].sort(), ...run, ...c, ordersStored: rows(t, 'orders').length, jobsLeft: rows(t, 'call_jobs', (j) => ['pending', 'claimed'].includes(j.status)).length };
  } finally { await t.close(); }
}

/** More orders than lines: the provider and workspace limits hold, and everybody is still called, in waves. */
export async function concurrencyCap({ orders = 24, cap = 4 } = {}) {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.owner.client.patch(`/businesses/${v.businessId}/contact-policy`, { maxConcurrentCalls: cap });
    await v.owner.client.patch(`/businesses/${v.businessId}/provider-accounts/${v.account.id}`, { concurrencyLimit: cap, rateLimitPerMinute: 100_000 });
    v.sandbox().setAutoplay(false); // calls stay open until the test hangs them up
    await placeMany(v, orders);
    const answered = new Set(); let peak = 0; let waves = 0; const wavesSizes = [];
    t.clock.advance(61 * 60_000); await v.drive();
    while (new Set(rows(t, 'call_attempts').map((a) => a.call_id)).size < orders && waves < orders * 2) {
      const active = rows(t, 'calls', (c) => ACTIVE.has(c.status)).length;
      peak = Math.max(peak, active);
      const live = v.sandbox().calls().filter((c) => !answered.has(c.id));
      wavesSizes.push(live.length);
      for (const call of live) { answered.add(call.id); await v.sandbox().emit(call.id, 'call.no_answer'); }
      await v.advance(1); waves += 1;
    }
    peak = Math.max(peak, rows(t, 'calls', (c) => ACTIVE.has(c.status)).length);
    return { scenario: 'concurrency cap', orders, cap, peakActiveCalls: peak, waves, largestWave: Math.max(0, ...wavesSizes), callsDialedOnce: new Set(rows(t, 'call_attempts').map((a) => a.call_id)).size, duplicateDials: v.sandbox().calls().length - new Set(v.sandbox().calls().map((c) => c.clientReference)).size };
  } finally { await t.close(); }
}

/** The provider allows N new calls a minute. Calls beyond that wait for the next minute; none are lost. */
export async function providerRateLimit({ orders = 30, perMinute = 10 } = {}) {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.owner.client.patch(`/businesses/${v.businessId}/contact-policy`, { maxConcurrentCalls: 200 });
    await v.owner.client.patch(`/businesses/${v.businessId}/provider-accounts/${v.account.id}`, { concurrencyLimit: 1000, rateLimitPerMinute: perMinute });
    await placeMany(v, orders);
    t.clock.advance(61 * 60_000); await v.drive();
    const run = await runToCompletion(t, v, { stepMinutes: 1, maxMinutes: Math.ceil(orders / perMinute) * 3 + 5 });
    const starts = rows(t, 'call_attempts').map((a) => Date.parse(a.started_at)).filter(Number.isFinite).sort((a, b) => a - b);
    const busiestMinute = Math.max(0, ...starts.map((s) => starts.filter((o) => o <= s && o > s - 60_000).length));
    return { scenario: 'provider rate limit', orders, perMinute, busiestMinute, ...run, ...counts(t, v) };
  } finally { await t.close(); }
}

/** The provider is down while calls are due. Nothing is dialed into the void, no attempt is used up, and everything goes through after recovery. */
export async function providerOutage({ orders = 20 } = {}) {
  const t = await startVoiceApp({ PROVIDER_CIRCUIT_THRESHOLD: '3', PROVIDER_CIRCUIT_OPEN_MS: '300000' });
  try {
    const v = await setupVoice(t);
    await v.owner.client.patch(`/businesses/${v.businessId}/contact-policy`, { maxConcurrentCalls: 200 });
    await v.owner.client.patch(`/businesses/${v.businessId}/provider-accounts/${v.account.id}`, { concurrencyLimit: 1000, rateLimitPerMinute: 100_000 });
    for (let i = 0; i < 12; i += 1) v.sandbox().failNext('unavailable');
    await placeMany(v, orders);
    t.clock.advance(61 * 60_000); await v.drive();
    await t.services.alerts.evaluate(v.businessId);
    const during = {
      circuitOpen: Boolean(rows(t, 'provider_accounts')[0].circuit_open_until), attemptsUsed: rows(t, 'calls').reduce((s, c) => s + c.attempt_count, 0), dialedAtProvider: v.sandbox().calls().length,
      outageIncident: rows(t, 'incidents', (i) => i.rule_id === 'provider_outage' && i.status !== 'resolved').length,
    };
    const run = await runToCompletion(t, v, { stepMinutes: 1, maxMinutes: 60 });
    await t.services.alerts.evaluate(v.businessId);
    return { scenario: 'provider outage', orders, during, recoveryMinutes: run.simulatedMinutes, recoveryRealMs: run.realMs, openCalls: run.openCalls, outageIncidentAfter: rows(t, 'incidents', (i) => i.rule_id === 'provider_outage' && i.status !== 'resolved').length, ...counts(t, v) };
  } finally { await t.close(); }
}

/** The queue is emptied (as after a Redis restart) and some workers died holding calls. The database holds the truth, so nothing is lost and nothing is dialed twice. */
export async function queueAndWorkerLoss({ orders = 20, deadWorkers = 5 } = {}) {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.owner.client.patch(`/businesses/${v.businessId}/contact-policy`, { maxConcurrentCalls: 200 });
    await v.owner.client.patch(`/businesses/${v.businessId}/provider-accounts/${v.account.id}`, { concurrencyLimit: 1000, rateLimitPerMinute: 100_000 });
    await placeMany(v, orders);
    t.app.core.queue.clear?.();
    t.clock.advance(61 * 60_000);
    await t.app.core.db.transaction(async () => {
      for (const job of rows(t, 'call_jobs').slice(0, deadWorkers)) {
        table(t, 'call_jobs').update(job.id, { status: 'claimed', claimed_by: 'worker-dead', claimed_at: new Date(t.clock.nowMs()).toISOString(), locked_until: new Date(t.clock.nowMs() + 120_000).toISOString() });
        table(t, 'calls').update(job.call_id, { status: 'QUEUED' });
      }
    });
    await v.drive();
    const dialedBeforeLeaseExpiry = v.sandbox().calls().length;
    const run = await runToCompletion(t, v, { stepMinutes: 1, maxMinutes: 30 });
    return { scenario: 'queue and worker loss', orders, deadWorkers, dialedBeforeLeaseExpiry, recoveryMinutes: run.simulatedMinutes, recoveryRealMs: run.realMs, openCalls: run.openCalls, ...counts(t, v) };
  } finally { await t.close(); }
}

/** A cost spike: the provider charges far more than expected. The daily budget must stop the dialing, the alert must say so, and the next day must resume. */
export async function costSpike({ orders = 20, budgetMinor = 5_000, maxConcurrent = 2 } = {}) {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.owner.client.patch(`/businesses/${v.businessId}/provider-accounts/${v.account.id}`, { concurrencyLimit: 1000, rateLimitPerMinute: 100_000, attemptFeeMinor: 2_000, ratePerMinuteMinor: 2_000 });
    await v.owner.client.patch(`/businesses/${v.businessId}/contact-policy`, { dailyBudgetMinor: budgetMinor, maxConcurrentCalls: maxConcurrent });
    await placeMany(v, orders);
    t.clock.advance(61 * 60_000); await v.drive();
    for (let i = 0; i < 20; i += 1) await v.advance(1);
    const spent = t.services.usage.spentSince(v.businessId, 'test', 0);
    const held = rows(t, 'calls', (c) => c.hold_reason === 'daily_budget_reached').length;
    const dialedToday = new Set(rows(t, 'call_attempts').map((a) => a.call_id)).size;
    const costs = rows(t, 'call_attempts').map((a) => Number(a.cost_minor ?? 0));
    await t.services.alerts.evaluate(v.businessId);
    const incident = rows(t, 'incidents', (i) => i.rule_id === 'budget_threshold' && i.status !== 'resolved')[0] ?? null;
    // next local day: the held calls start again
    t.clock.advance(24 * 3_600_000); await v.drive(); for (let i = 0; i < 10; i += 1) await v.advance(1);
    const dialedNextDay = new Set(rows(t, 'call_attempts').map((a) => a.call_id)).size;
    return { scenario: 'cost spike', orders, budgetMinor, maxConcurrent, spentMinor: spent, mostExpensiveCallMinor: Math.max(0, ...costs), heldForBudget: held, dialedToday, incidentSeverity: incident?.severity ?? null, dialedAfterNextDay: dialedNextDay };
  } finally { await t.close(); }
}

/** The website's endpoint is down while many events are due. The circuit breaker must limit the pressure, then everything must still arrive. */
export async function webhookEndpointDown({ events = 40, threshold = 3 } = {}) {
  const t = await startTestApp({ env: { ...fastWebhooks, WEBHOOK_CIRCUIT_THRESHOLD: String(threshold), WEBHOOK_CIRCUIT_OPEN_MS: '60000', WEBHOOK_MAX_ATTEMPTS: '10' } });
  const s = await setupIntegration(t, { environment: 'test' });
  const receiver = createReceiver({ nowMs: () => t.clock.nowMs() });
  try {
    const { url } = await receiver.start();
    const created = await s.owner.client.post(`/businesses/${s.businessId}/webhook-endpoints`, { websiteId: s.websiteId, environment: 'test', url });
    receiver.setSecrets([created.json.signingSecret]);
    receiver.setBehavior({ status: 503 });
    for (let i = 0; i < events; i += 1) await t.services.integrations.publish({ businessId: s.businessId, environment: 'test', type: 'call.completed', data: { order_id: `ORD-${i}`, call_id: `call_${i}`, provider_outcome: 'answered', customer_response: 'confirm' } });
    await settle(t);
    for (let i = 0; i < 4; i += 1) { t.clock.advance(5_000); await settle(t); }
    const requestsWhileDown = receiver.received.length;
    receiver.setBehavior({ status: 200 });
    let minutes = 0;
    const delivered = () => rows(t, 'webhook_deliveries', (d) => d.status === 'delivered').length;
    while (delivered() < events && minutes < 90) { t.clock.advance(30_000); await settle(t); minutes += 0.5; }
    return { scenario: 'webhook endpoint down', events, threshold, requestsWhileDown, delivered: delivered(), failed: rows(t, 'webhook_deliveries', (d) => d.status === 'failed').length, recoveryMinutes: minutes };
  } finally { await receiver.close(); await t.close(); }
}

/** Many writers at the same moment. The memory store serialises transactions, so this shows no event is lost or applied twice under contention. It does not model a PostgreSQL pool. */
export async function writeContention({ requests = 120 } = {}) {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const from = performance.now();
    const results = await Promise.all(Array.from({ length: requests }, (_, i) => v.api.post('/events', sampleEvent('order.created', sampleOrder({ order_id: `ORD-C-${i % (requests / 2)}`, customer: { name: `C ${i}`, phone: phone(i % (requests / 2)), language: 'bn' } }), { event_id: `evt_contention_${i % (requests / 2)}` }))));
    const byStatus = {}; for (const r of results) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
    return { scenario: 'write contention', requests, distinctOrders: requests / 2, byStatus, serverErrors: results.filter((r) => r.status >= 500).length, ordersStored: rows(t, 'orders').length, callsCreated: rows(t, 'calls').length, realMs: ms(from) };
  } finally { await t.close(); }
}

/** Phase 8 part 5: several instances share the work; one of them is stopped half way (a deployment or a crash after draining). */
export async function clusterInstanceStop({ orders = 120, instances = 3 } = {}) {
  const cluster = await startCluster({ instances });
  try {
    const s = await setupClusterWorkspace(cluster);
    const startedAt = Date.now();
    for (let at = 0; at < orders; at += 12) {
      await Promise.all(Array.from({ length: Math.min(12, orders - at) }, (_, k) => s.place(s.apis[(at + k) % instances], at + k + 1)));
    }
    const acceptMs = Date.now() - startedAt;
    await s.advance(61);
    const openCalls = () => s.rows('calls', (c) => !c.final_outcome).length;
    const openBeforeStop = openCalls();
    await cluster.nodes[0].close();
    const left = cluster.nodes.slice(1);
    let minutes = 0;
    while (openCalls() > 0 && minutes < 90) {
      cluster.clock.advance(60_000); minutes += 1;
      for (const n of left) await n.services.calls.tick();
      await cluster.queue.base.idle();
      for (const n of left) { await s.sandbox(n).idle(); await settle(n); }
    }
    const calls = s.rows('calls'); const attempts = s.rows('call_attempts');
    return {
      instances, orders, acceptMs, openBeforeStop, openCalls: openCalls(), recoveryMinutes: minutes,
      callsDialedOnce: new Set(attempts.map((a) => a.call_id)).size, duplicateDials: attempts.length - new Set(attempts.map((a) => a.call_id)).size,
      confirmed: calls.filter((c) => c.final_outcome === 'confirmed').length, jobsByInstance: { ...cluster.queue.handled },
    };
  } finally { await cluster.close(); }
}
