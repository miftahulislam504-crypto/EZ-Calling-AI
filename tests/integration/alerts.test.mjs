import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';

const CARE = '+8801999000111';
const incidents = async (v, query = '') => (await v.owner.client.get(`/businesses/${v.businessId}/incidents${query}`)).json.items;
const evaluate = (t, v) => t.services.alerts.evaluate(v.businessId);
const ruleIds = async (v, query = '?status=active') => (await incidents(v, query)).map((i) => i.ruleId).sort();

/** Write ledger rows directly: a way to make "yesterday" and "a lot of spending today" without waiting. */
function seedUsage(t, v, { daysAgo = 0, attempts = 1, costEach = 1000 }) {
  const at = new Date(t.clock.nowMs() - daysAgo * 86_400_000).toISOString();
  return t.app.core.db.transaction(async () => {
    for (let i = 0; i < attempts; i += 1) t.app.core.db.table('usage_records').insert({ id: randomUUID(), business_id: v.businessId, environment: 'test', call_id: null, attempt_id: null, provider_account_id: v.account.id, kind: 'call_attempt', quantity: 1, cost_minor: costEach, currency: 'BDT', cost_source: 'estimated', occurred_at: at, created_at: at });
  });
}

test('the alert rules are all listed, with the ones the application cannot evaluate named', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const { rules } = (await v.owner.client.get(`/businesses/${v.businessId}/alerts/rules`)).json;
    assert.equal(rules.length, 12);
    assert.deepEqual(rules.filter((r) => !r.evaluated).map((r) => r.id).sort(), ['database_or_cache_outage'], 'since Phase 6 only the monitoring-stack rule is not evaluated by the application');
    assert.equal(rules.find((r) => r.id === 'budget_threshold').settings.warnShare, 0.8);
  } finally { await t.close(); }
});

test('a provider outage opens one incident, does not open a second, and resolves itself when the provider recovers', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    assert.deepEqual(await evaluate(t, v), { opened: 0, updated: 0, resolved: 0 });
    const until = new Date(t.clock.nowMs() + 5 * 60_000).toISOString();
    await t.app.core.db.transaction(async () => t.app.core.db.table('provider_accounts').update(v.account.id, { circuit_open_until: until, consecutive_failures: 5, last_error: 'timeout' }));
    assert.equal((await evaluate(t, v)).opened, 1);
    assert.equal((await evaluate(t, v)).opened, 0, 'the same problem does not open a second incident');
    const [incident] = await incidents(v, '?status=active');
    assert.equal(incident.ruleId, 'provider_outage'); assert.equal(incident.severity, 'critical'); assert.equal(incident.source, 'alert'); assert.match(incident.summary, /5 times/);
    await t.app.core.db.transaction(async () => t.app.core.db.table('provider_accounts').update(v.account.id, { circuit_open_until: null, consecutive_failures: 0 }));
    assert.equal((await evaluate(t, v)).resolved, 1);
    const detail = (await v.owner.client.get(`/businesses/${v.businessId}/incidents/${incident.id}`)).json;
    assert.equal(detail.incident.status, 'resolved'); assert.equal(detail.incident.resolution, 'auto');
    assert.deepEqual(detail.events.map((e) => e.type), ['opened', 'resolved']);
  } finally { await t.close(); }
});

test('a spike of failed calls opens an incident', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    for (let i = 0; i < 6; i += 1) await v.place(9, { customer: { name: `Failing ${i}`, phone: `+880172${String(i).padStart(6, '0')}9`, language: 'bn' } });
    await v.advance(61);
    await evaluate(t, v);
    const found = (await incidents(v, '?status=active')).find((i) => i.ruleId === 'call_failure_spike');
    assert.ok(found, 'failures were detected'); assert.equal(found.subject, 'test'); assert.match(found.summary, /failed/);
  } finally { await t.close(); }
});

test('due calls that nobody dials open a backlog incident, which resolves once the worker catches up', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1);
    t.clock.advance(75 * 60_000); // the call is due, but no scheduler pass ran: the worker is "stopped"
    await evaluate(t, v);
    const backlog = (await incidents(v, '?status=active')).find((i) => i.ruleId === 'queue_backlog');
    assert.ok(backlog); assert.match(backlog.summary, /call worker/);
    await v.drive(); // the worker dials the call; the scheduled alert job (it runs on the same manual clock) then closes the incident by itself
    await evaluate(t, v);
    assert.ok(!(await ruleIds(v)).includes('queue_backlog'));
    const closed = (await incidents(v, '?status=resolved')).find((i) => i.ruleId === 'queue_backlog');
    assert.equal(closed.resolution, 'auto');
  } finally { await t.close(); }
});

test('the daily budget warns at the share you set and turns critical when it is used up', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    assert.equal((await v.owner.client.patch(`/businesses/${v.businessId}/contact-policy`, { dailyBudgetMinor: 10_000 })).status, 200);
    await seedUsage(t, v, { attempts: 1, costEach: 8_500 });
    await evaluate(t, v);
    let inc = (await incidents(v, '?status=active')).find((i) => i.ruleId === 'budget_threshold');
    assert.equal(inc.severity, 'warning'); assert.match(inc.title, /almost used/);
    await seedUsage(t, v, { attempts: 1, costEach: 2_000 });
    const second = await evaluate(t, v);
    assert.equal(second.opened, 0); assert.equal(second.updated, 1, 'the same incident is raised in severity, not duplicated');
    inc = (await incidents(v, '?status=active')).find((i) => i.ruleId === 'budget_threshold');
    assert.equal(inc.severity, 'critical'); assert.match(inc.title, /used up/);
  } finally { await t.close(); }
});

test('spending far above the recent daily average is flagged, ordinary days are not', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    for (const daysAgo of [1, 2, 3]) await seedUsage(t, v, { daysAgo, attempts: 10, costEach: 100 });
    await seedUsage(t, v, { attempts: 12, costEach: 120 });
    await evaluate(t, v);
    assert.ok(!(await ruleIds(v)).includes('abnormal_spend'), 'about the same as usual');
    await seedUsage(t, v, { attempts: 12, costEach: 1_500 });
    await evaluate(t, v);
    const inc = (await incidents(v, '?status=active')).find((i) => i.ruleId === 'abnormal_spend');
    assert.ok(inc); assert.match(inc.summary, /times the recent daily average/);
  } finally { await t.close(); }
});

test('a low prepaid balance is flagged when the provider reports one', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await evaluate(t, v); assert.ok(!(await ruleIds(v)).includes('low_provider_balance'), 'no balance reported, nothing to judge');
    v.sandbox().setBalance(20_000);
    await evaluate(t, v); assert.ok((await ruleIds(v)).includes('low_provider_balance'));
    v.sandbox().setBalance(900_000);
    await evaluate(t, v); assert.ok(!(await ruleIds(v)).includes('low_provider_balance'));
  } finally { await t.close(); }
});

test('webhook failures, call volume, rejected API requests and overdue callbacks each open their own incident', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await t.services.alerts.updateRules({ businessId: v.businessId, actorUser: { id: v.owner.userId }, rules: { call_volume_limit: { maxAttemptsPerHour: 1 } } });
    v.sandbox().refuseTransferTo(CARE);
    await v.place(2); await v.advance(61); // nobody takes the transfer: a callback is due 60 minutes later
    t.clock.advance(100 * 60_000); // ... and it is now well overdue
    await v.place(1, { customer: { name: 'Second', phone: '+8801798765431', language: 'bn' } }); await v.advance(61); // one more attempt inside the last hour
    const db = t.app.core.db; const stamp = new Date(t.clock.nowMs()).toISOString();
    await db.transaction(async () => {
      for (let i = 0; i < 3; i += 1) db.table('webhook_deliveries').insert({ id: randomUUID(), business_id: v.businessId, endpoint_id: randomUUID(), outbox_event_id: null, event_id: randomUUID(), event_type: 'call.completed', environment: 'test', status: 'dead', attempt_count: 6, max_attempts: 6, next_attempt_at: null, last_attempt_at: stamp, last_status_code: 500, last_error: 'HTTP 500', delivered_at: null, payload: { x: 1 }, replay_of: null, dedupe_key: randomUUID(), is_test: false, created_at: stamp, updated_at: stamp });
      db.table('api_usage_hourly').insert({ id: randomUUID(), business_id: v.businessId, api_key_id: null, environment: 'test', hour_start: stamp.slice(0, 13) + ':00:00.000Z', requests: 60, accepted: 5, rejected: 55, rate_limited: 0, errors: 0 });
    });
    await evaluate(t, v);
    const ids = await ruleIds(v);
    for (const id of ['webhook_failures', 'unauthorized_api_activity', 'callbacks_overdue', 'call_volume_limit']) assert.ok(ids.includes(id), `${id} should be open, got ${ids.join(',')}`);
  } finally { await t.close(); }
});

test('thresholds can be changed and rules switched off; a switched-off rule closes its incident', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const bad = await v.owner.client.patch(`/businesses/${v.businessId}/alerts/rules`, { rules: { nonsense: { enabled: true } } });
    assert.equal(bad.status, 422);
    assert.equal((await v.owner.client.patch(`/businesses/${v.businessId}/alerts/rules`, { rules: { budget_threshold: { warnShare: 5 } } })).status, 422, 'a share above 1 is refused');
    assert.equal((await v.owner.client.patch(`/businesses/${v.businessId}/alerts/rules`, { rules: { queue_backlog: { nonsenseKey: 1 } } })).status, 422);
    await v.owner.client.patch(`/businesses/${v.businessId}/contact-policy`, { dailyBudgetMinor: 1_000 });
    await seedUsage(t, v, { attempts: 1, costEach: 2_000 });
    await evaluate(t, v); assert.ok((await ruleIds(v)).includes('budget_threshold'));
    const off = await v.owner.client.patch(`/businesses/${v.businessId}/alerts/rules`, { rules: { budget_threshold: { enabled: false } } });
    assert.equal(off.status, 200); assert.equal(off.json.rules.find((r) => r.id === 'budget_threshold').settings.enabled, false);
    const run = await evaluate(t, v); assert.equal(run.resolved, 1);
    assert.ok(!(await ruleIds(v)).includes('budget_threshold'));
  } finally { await t.close(); }
});

test('an incident can be opened by hand, acknowledged, noted, resolved and reopened, with a timeline', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const base = `/businesses/${v.businessId}/incidents`;
    const opened = await v.owner.client.post(base, { title: 'Courier delays in Chattogram', severity: 'info', summary: 'Customers may not be home' });
    assert.equal(opened.status, 201); const id = opened.json.incident.id;
    assert.equal(opened.json.incident.source, 'manual');
    assert.equal((await v.owner.client.post(`${base}/${id}/acknowledge`)).json.incident.status, 'acknowledged');
    assert.equal((await v.owner.client.post(`${base}/${id}/acknowledge`)).status, 409);
    assert.equal((await v.owner.client.post(`${base}/${id}/notes`, { message: 'Called the courier, back tomorrow' })).status, 200);
    assert.equal((await v.owner.client.post(`${base}/${id}/resolve`, { message: 'Deliveries are back to normal' })).json.incident.status, 'resolved');
    assert.equal((await v.owner.client.post(`${base}/${id}/resolve`, {})).status, 409);
    assert.equal((await v.owner.client.post(`${base}/${id}/reopen`)).json.incident.status, 'open');
    const detail = (await v.owner.client.get(`${base}/${id}`)).json;
    assert.deepEqual(detail.events.map((e) => e.type), ['opened', 'acknowledged', 'note', 'resolved', 'reopened']);
    const timeline = (await v.owner.client.get(`${base}/timeline`)).json.items;
    assert.ok(timeline.some((e) => e.kind === 'incident' && e.type === 'note'));
    assert.equal((await v.owner.client.get(`${base}?status=active`)).json.open, 1);
    assert.equal((await v.owner.client.get(`${base}/${randomUUID()}`)).status, 404);
  } finally { await t.close(); }
});

test('the incident history is append-only', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.owner.client.post(`/businesses/${v.businessId}/incidents`, { title: 'Test incident', severity: 'info' });
    const table = t.app.core.db.table('incident_events');
    const row = table.find((e) => e.business_id === v.businessId)[0];
    await assert.rejects(async () => t.app.core.db.transaction(async () => table.update(row.id, { message: 'edited' })), /append-only|cannot/i);
    await assert.rejects(async () => t.app.core.db.transaction(async () => table.delete(row.id)), /append-only|cannot/i);
  } finally { await t.close(); }
});

test('evaluating every workspace runs without error and counts open incidents', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    v.sandbox().setBalance(1);
    const result = await t.services.alerts.evaluateAll();
    assert.ok(result.opened >= 1);
    const metrics = t.app.core.metrics.render();
    assert.match(metrics, /ops_incidents_open\{severity="critical"\} 1/);
  } finally { await t.close(); }
});
