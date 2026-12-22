import test from 'node:test';
import assert from 'node:assert/strict';
import { setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';
import { DAY, HOUR, MIN, seedBatch } from '../helpers/insight-fixtures.mjs';

const base = (v) => `/businesses/${v.businessId}/insights`;
const scan = (v, environment = 'test') => v.owner.client.post(`${base(v)}/anomalies/scan`, { environment });
const list = async (v, status) => (await v.owner.client.get(`${base(v)}/anomalies?environment=test${status ? `&status=${status}` : ''}`)).json;

/**
 * The same six hours on each of the previous 14 days, each with `n` attempts of which `failed` fail and the rest are answered, at a given cost.
 * The scan compares the last six hours with exactly these windows.
 */
async function seedBaseline(t, v, { n = 20, failed = 2, cost = 100, days = 14, from = 1 } = {}) {
  const now = t.clock.nowMs(); const specs = [];
  for (let k = from; k < from + days; k += 1) {
    for (let i = 0; i < n; i += 1) {
      const bad = i < failed; const start = now - k * DAY - 5 * HOUR + i * 4 * MIN;
      specs.push({ createdMs: start, outcome: bad ? 'unreached' : 'confirmed', attempts: [{ startMs: start, result: bad ? 'failed' : 'answered', costMinor: bad ? 0 : cost, ledger: true }] });
    }
  }
  await seedBatch(t, v, specs);
}
async function seedWindow(t, v, { n = 30, failed = 15, cost = 100, endedAgoMs = HOUR } = {}) {
  const now = t.clock.nowMs(); const specs = [];
  for (let i = 0; i < n; i += 1) {
    const bad = i < failed; const start = now - endedAgoMs - i * 3 * MIN;
    specs.push({ createdMs: start, outcome: bad ? 'unreached' : 'confirmed', attempts: [{ startMs: start, result: bad ? 'failed' : 'answered', costMinor: bad ? 0 : cost, ledger: true }] });
  }
  await seedBatch(t, v, specs);
}

test('a jump in network failures is flagged once, noticed by the team, kept as one record while it lasts and closed after two clean scans', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await seedBaseline(t, v); await seedWindow(t, v);
    const first = await scan(v); assert.equal(first.status, 200, first.text);
    assert.ok(first.json.opened.length >= 1);
    const open = (await list(v, 'open')).items;
    const failure = open.find((a) => a.metric === 'provider_failure_rate');
    assert.ok(failure, JSON.stringify(open.map((a) => a.metric)));
    assert.equal(failure.severity, 'critical'); assert.equal(failure.scopeType, 'provider_account'); assert.equal(failure.scopeLabel, 'Sandbox line');
    assert.equal(failure.measure.observed, 0.5); assert.ok(failure.measure.expected > 0.08 && failure.measure.expected < 0.12);
    assert.equal(failure.sampleSize, 30); assert.equal(failure.direction, 'up_is_bad');
    const notices = t.app.core.db.table('notifications').find((n) => n.business_id === v.businessId && n.source_type === 'anomaly');
    assert.ok(notices.length >= 1); assert.match(notices.find((n) => n.source_ref === failure.id).title, /network failure rate/i);

    const again = await scan(v); assert.equal(again.status, 200, again.text);
    assert.deepEqual(again.json.opened, [], 'the same problem is not opened twice'); assert.ok(again.json.updated.includes(failure.id));
    const afterTwo = (await list(v)).items.find((a) => a.id === failure.id); assert.equal(afterTwo.detections, 2);
    assert.equal(t.app.core.db.table('notifications').find((n) => n.source_ref === failure.id).length, 1, 'one notice for one problem');

    const ack = await v.owner.client.post(`${base(v)}/anomalies/${failure.id}/acknowledge`, { note: 'Provider told' }); assert.equal(ack.status, 200);
    assert.equal(ack.json.anomaly.status, 'acknowledged');
    assert.equal((await v.owner.client.post(`${base(v)}/anomalies/${failure.id}/acknowledge`, {})).status, 409);

    // A day later the network is healthy again.
    t.clock.advance(DAY); await seedWindow(t, v, { n: 30, failed: 3 });
    const c1 = await scan(v); assert.ok(!c1.json.closed.includes(failure.id), 'one clean scan is not enough');
    const c2 = await scan(v); assert.ok(c2.json.closed.includes(failure.id));
    const closed = (await list(v, 'resolved')).items.find((a) => a.id === failure.id);
    assert.equal(closed.resolution, 'auto'); assert.ok(closed.resolvedAt);
  } finally { await t.close(); }
});

test('too little data never raises an alarm, however bad it looks', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await seedBaseline(t, v); await seedWindow(t, v, { n: 6, failed: 6 });
    assert.deepEqual((await scan(v)).json.opened, [], 'six calls in six hours say nothing');
  } finally { await t.close(); }
});

test('without enough history nothing is flagged either', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await seedBaseline(t, v, { days: 2 }); await seedWindow(t, v);
    assert.deepEqual((await scan(v)).json.opened, []);
  } finally { await t.close(); }
});

test('sensitivity decides whether a moderate change is worth a notice, and a manual close is recorded', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await seedBaseline(t, v); await seedWindow(t, v, { n: 30, failed: 9 }); // 30 percent against about 10 percent
    assert.ok(!(await scan(v)).json.opened.length || !(await list(v, 'open')).items.some((a) => a.metric === 'provider_failure_rate' && a.severity === 'critical'));
    const low = await v.owner.client.put(`${base(v)}/settings`, { sensitivity: 'low' }); assert.equal(low.status, 200);
    for (const a of (await list(v, 'open')).items) await v.owner.client.post(`${base(v)}/anomalies/${a.id}/resolve`, { note: 'reset' });
    const lowScan = await scan(v);
    assert.ok(!(await list(v, 'open')).items.some((a) => a.metric === 'provider_failure_rate'), `low sensitivity ignores a 20 point change: ${JSON.stringify(lowScan.json)}`);
    await v.owner.client.put(`${base(v)}/settings`, { sensitivity: 'high' });
    await scan(v);
    const high = (await list(v, 'open')).items.find((a) => a.metric === 'provider_failure_rate');
    assert.ok(high, 'high sensitivity notices it'); assert.equal(high.severity, 'warning');
    const done = await v.owner.client.post(`${base(v)}/anomalies/${high.id}/resolve`, { note: 'Known maintenance' });
    assert.equal(done.json.anomaly.resolution, 'manual'); assert.equal(done.json.anomaly.note, 'Known maintenance');
    assert.equal((await v.owner.client.post(`${base(v)}/anomalies/${high.id}/resolve`, {})).status, 409);
    const audit = (await v.owner.client.get(`/businesses/${v.businessId}/audit-logs?action=anomaly.resolved`)).json.items;
    assert.ok(audit.length >= 1);
  } finally { await t.close(); }
});

test('an unusual cost per call and an unusual spend are caught even when every call works', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await seedBaseline(t, v, { failed: 0, cost: 100 }); await seedWindow(t, v, { n: 30, failed: 0, cost: 450 });
    await scan(v);
    const metrics = (await list(v, 'open')).items.map((a) => a.metric);
    assert.ok(metrics.includes('cost_per_answered_call'), metrics.join(','));
    assert.ok(metrics.includes('spend_in_window'), metrics.join(','));
    assert.ok(!metrics.includes('provider_failure_rate'));
    const c = (await list(v, 'open')).items.find((a) => a.metric === 'cost_per_answered_call');
    assert.equal(c.measure.observed, 450); assert.equal(c.measure.expected, 100); assert.equal(c.direction, 'up_is_bad');
  } finally { await t.close(); }
});

test('a drop in the answer rate is flagged, a rise is not, and a scan can be switched off', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await seedBaseline(t, v, { failed: 0 });
    // Everyone stops answering: attempts end as no answer, which is not a network failure.
    const now = t.clock.nowMs();
    await seedBatch(t, v, Array.from({ length: 30 }, (_, i) => { const start = now - HOUR - i * 3 * MIN; return { createdMs: start, outcome: 'unreached', attempts: [{ startMs: start, result: 'no_answer', ledger: true }] }; }));
    await scan(v);
    const open = (await list(v, 'open')).items; const drop = open.find((a) => a.metric === 'answer_rate');
    assert.ok(drop, JSON.stringify(open.map((a) => a.metric))); assert.equal(drop.direction, 'down_is_bad'); assert.equal(drop.measure.observed, 0);
    assert.ok(!open.some((a) => a.metric === 'provider_failure_rate'));
    const off = await v.owner.client.put(`${base(v)}/settings`, { anomalyScanEnabled: false }); assert.equal(off.status, 200);
    assert.equal((await t.services.insights.scanAll()).scanned, 0);
  } finally { await t.close(); }
});

test('reading anomalies needs analytics.read and acting on them needs insights.manage', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await seedBaseline(t, v); await seedWindow(t, v); await scan(v);
    const id = (await list(v, 'open')).items[0].id;
    const analyst = t.client(); await analyst.register('analyst3@example.com', 'analyst');
    await v.owner.client.post(`/businesses/${v.businessId}/members`, { email: 'analyst3@example.com', role: 'analyst' });
    await analyst.refresh(); await analyst.post('/session/switch-business', { businessId: v.businessId });
    assert.equal((await analyst.get(`${base(v)}/anomalies?environment=test`)).status, 200);
    assert.equal((await analyst.post(`${base(v)}/anomalies/${id}/acknowledge`, {})).status, 403);
    assert.equal((await analyst.post(`${base(v)}/anomalies/scan`, {})).status, 403);
    assert.equal((await v.owner.client.post(`${base(v)}/anomalies/${crypto.randomUUID()}/resolve`, {})).status, 404);
  } finally { await t.close(); }
});
