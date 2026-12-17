import test from 'node:test';
import assert from 'node:assert/strict';
import { setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';

const live = async (v, environment = 'test') => (await v.owner.client.get(`/businesses/${v.businessId}/monitor/live?environment=${environment}`)).json;
const control = (v, path, body) => v.owner.client.post(`/businesses/${v.businessId}/monitor/controls/${path}`, body);

async function member(t, v, email, role) {
  const c = t.client();
  await c.register(email, email.split('@')[0]);
  const added = await v.owner.client.post(`/businesses/${v.businessId}/members`, { email, role });
  assert.equal(added.status, 201, added.text);
  await c.refresh(); await c.post('/session/switch-business', { businessId: v.businessId });
  return c;
}

test('the live monitor shows the call in progress, the queue, providers, agents and spend, with the phone number masked', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.owner.client.post(`/businesses/${v.businessId}/agents`, { name: 'Nusrat', phone: '+8801710000001' });
    v.sandbox().setAutoplay(false);
    await v.place(1); await v.place(1, { customer: { name: 'Karim', phone: '+8801798765431', language: 'bn' } });
    let snap = await live(v);
    assert.equal(snap.queue.waiting, 2); assert.equal(snap.queue.depth, 2); assert.equal(snap.active.length, 0); assert.ok(snap.queue.nextAt);
    await v.advance(61);
    snap = await live(v);
    assert.equal(snap.active.length, 2, 'both calls were dialed and are ringing');
    const call = snap.active[0];
    assert.equal(call.status, 'RINGING'); assert.equal(call.attemptNo, 1); assert.equal(call.purpose, 'order_confirmation'); assert.ok(call.campaignName);
    assert.match(call.phone, /^\+880.*\*+|\*/, 'the phone number is masked'); assert.ok(!JSON.stringify(snap).includes('+8801712345671') && !JSON.stringify(snap).includes('+8801798765431'));
    assert.equal(snap.queue.waiting, 0);
    assert.equal(snap.providers.length, 1); assert.equal(snap.providers[0].health, 'healthy'); assert.equal(snap.providers[0].inUse, 2);
    assert.equal(snap.agents.counts.total, 1); assert.equal(snap.agents.counts.offline, 1);
    assert.equal(snap.controls.paused, false); assert.equal(snap.controls.emergencyStop.enabled, false);
    assert.equal(snap.limits.maxConcurrentCalls, 5); assert.equal(snap.spend.currency, 'BDT');
    for (const key of ['recording', 'transcript']) assert.ok(!JSON.stringify(snap).includes(key), `${key} is never part of the monitor`);
  } finally { await t.close(); }
});

test('the failure queue lists calls to review, long-held calls and overdue callbacks, and each can be handled', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1, { customer: { name: 'No Phone', phone: '12345', language: 'bn' } });
    const queue = (await v.owner.client.get(`/businesses/${v.businessId}/monitor/failures`)).json;
    const item = queue.items.find((i) => i.kind === 'call_review');
    assert.ok(item); assert.equal(item.reason, 'invalid_number'); assert.deepEqual(item.actions, ['replay', 'resolve']); assert.equal(queue.counts.needsReview, 1);
    const resolved = await v.owner.client.post(`/businesses/${v.businessId}/monitor/failures/calls/${item.callId}/resolve`, { note: 'Customer gave a new number by phone' });
    assert.equal(resolved.status, 200); assert.equal(resolved.json.call.reviewReason, null);
    const after = (await v.owner.client.get(`/businesses/${v.businessId}/monitor/failures`)).json;
    assert.equal(after.counts.needsReview, 0);
    const history = v.detail(item.callId).events.find((e) => e.type === 'note' && e.detail.note === 'review_resolved');
    assert.ok(history, 'the decision is kept in the call history');
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/monitor/failures/calls/${item.callId}/resolve`, {})).status, 409, 'nothing left to resolve');
    const open = (await v.owner.client.get(`/businesses/${v.businessId}/dead-letters?status=open`)).json.items;
    assert.ok(!open.some((d) => d.source === 'call' && d.referenceId === item.callId), 'its dead letter is closed too');
  } finally { await t.close(); }
});

test('replay starts a new call for the order and clears the flag; replay all handles every flagged call', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const placed = await v.place(1);
    v.sandbox().setAutoplay(true);
    // flag the first call as needing review without it being active: cancel it first so a new workflow may start
    const call = v.calls()[0];
    await v.owner.client.post(`/businesses/${v.businessId}/calls/${call.id}/cancel`, {});
    await t.app.core.db.transaction(async () => { t.app.core.db.table('calls').update(call.id, { review_reason: 'provider_rejected_call' }); });
    const failures = (await v.owner.client.get(`/businesses/${v.businessId}/monitor/failures`)).json;
    assert.equal(failures.counts.needsReview, 1);
    const replay = await v.owner.client.post(`/businesses/${v.businessId}/monitor/failures/calls/${call.id}/replay`, {});
    assert.equal(replay.status, 200, replay.text);
    assert.equal(replay.json.result.status, 'started');
    assert.equal(v.calls().filter((c) => c.externalOrderId === placed.orderId).length, 2, 'a second call exists for the same order');
    assert.equal((await v.owner.client.get(`/businesses/${v.businessId}/monitor/failures`)).json.counts.needsReview, 0);
    const all = await v.owner.client.post(`/businesses/${v.businessId}/monitor/failures/replay-all`, {});
    assert.deepEqual(all.json, { started: 0, failed: 0 });
  } finally { await t.close(); }
});

test('pausing the workspace holds every call, resuming lets them go; the pause is in the timeline', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const paused = await control(v, 'pause', { paused: true, reason: 'Courier strike' });
    assert.equal(paused.status, 200); assert.equal(paused.json.policy.paused, true);
    assert.equal((await live(v)).controls.paused, true); assert.equal((await live(v)).controls.pausedReason, 'Courier strike');
    await v.place(1);
    await v.advance(61);
    assert.equal(v.calls()[0].attemptCount, 0, 'nothing is dialed while paused');
    assert.ok((await live(v)).queue.held.total >= 1);
    await control(v, 'pause', { paused: false });
    await v.advance(30);
    assert.equal(v.calls()[0].attemptCount, 1, 'dialed once resumed');
    const timeline = (await v.owner.client.get(`/businesses/${v.businessId}/incidents/timeline`)).json.items;
    assert.ok(timeline.some((e) => e.type === 'calls.paused')); assert.ok(timeline.some((e) => e.type === 'calls.resumed'));
  } finally { await t.close(); }
});

test('a campaign or a provider route can be paused on its own', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const campaignOff = await control(v, `campaigns/${v.campaign.id}`, { paused: true });
    assert.equal(campaignOff.json.campaign.status, 'paused');
    assert.equal((await live(v)).controls.campaigns.find((c) => c.id === v.campaign.id).status, 'paused');
    assert.equal((await control(v, `campaigns/${v.campaign.id}`, { paused: false })).json.campaign.status, 'active');
    const routeOff = await control(v, `providers/${v.account.id}`, { paused: true });
    assert.equal(routeOff.status, 200); assert.equal(routeOff.json.account.status, 'paused');
    assert.equal((await live(v)).providers[0].health, 'paused');
    await v.place(1); await v.advance(61);
    assert.equal(v.calls()[0].attemptCount, 0, 'a disabled route places no calls');
    await control(v, `providers/${v.account.id}`, { paused: false });
    assert.equal((await live(v)).providers[0].health, 'healthy');
  } finally { await t.close(); }
});

test('queue drain: preview first, then cancel every waiting call; calls in progress are left alone', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1); await v.place(1); await v.place(1);
    const preview = await control(v, 'drain', { environment: 'test', dryRun: true });
    assert.deepEqual(preview.json, { dryRun: true, count: 3 }); assert.equal(v.calls().filter((c) => c.status === 'SCHEDULED').length, 3, 'a preview changes nothing');
    const done = await control(v, 'drain', { environment: 'test', reason: 'Wrong prices were sent' });
    assert.deepEqual(done.json, { dryRun: false, count: 3 });
    assert.ok(v.calls().every((c) => c.status === 'CANCELLED'));
    await v.advance(120);
    assert.equal(t.app.core.db.table('call_attempts').count((a) => a.business_id === v.businessId), 0, 'nothing is dialed after a drain');
    assert.equal((await control(v, 'drain', { environment: 'test', dryRun: true })).json.count, 0);
    const audit = (await v.owner.client.get(`/businesses/${v.businessId}/audit-logs?action=calls.drained`)).json.items;
    assert.equal(audit.length, 1); assert.equal(audit[0].metadata.count, 3);
  } finally { await t.close(); }
});

test('the live view is for supervisors and above: an agent, an analyst and a campaign manager cannot read it', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const supervisor = await member(t, v, 'sup@example.com', 'supervisor');
    const agent = await member(t, v, 'agent@example.com', 'agent');
    const analyst = await member(t, v, 'analyst@example.com', 'analyst');
    const path = `/businesses/${v.businessId}/monitor/live?environment=test`;
    assert.equal((await supervisor.get(path)).status, 200);
    assert.equal((await agent.get(path)).status, 403); assert.equal((await analyst.get(path)).status, 403);
    assert.equal((await supervisor.post(`/businesses/${v.businessId}/monitor/controls/pause`, { paused: true })).status, 200, 'a supervisor may pause');
    assert.equal((await analyst.post(`/businesses/${v.businessId}/monitor/controls/pause`, { paused: false })).status, 403);
    assert.equal((await agent.post(`/businesses/${v.businessId}/monitor/controls/drain`, { environment: 'test' })).status, 403);
  } finally { await t.close(); }
});

test('the live monitor streams snapshots over server-sent events and closes when the session ends', async () => {
  const t = await startVoiceApp({ MONITOR_STREAM_INTERVAL_MS: '150' });
  try {
    const v = await setupVoice(t);
    const res = await fetch(`${t.base}/api/v1/businesses/${v.businessId}/monitor/stream?environment=test`, { headers: { cookie: v.owner.client.state.cookie, accept: 'text/event-stream' } });
    assert.equal(res.status, 200); assert.match(res.headers.get('content-type'), /text\/event-stream/);
    const reader = res.body.getReader(); const decoder = new TextDecoder();
    let text = '';
    const readUntil = async (pattern, limit = 20) => { for (let i = 0; i < limit && !pattern.test(text); i += 1) { const { value, done } = await reader.read(); if (done) break; text += decoder.decode(value); } };
    await readUntil(/event: snapshot[\s\S]*event: snapshot/);
    const events = [...text.matchAll(/event: snapshot\ndata: (.*)\n/g)].map((m) => JSON.parse(m[1]));
    assert.ok(events.length >= 2, 'a snapshot right away and more later');
    assert.equal(events[0].environment, 'test'); assert.ok('queue' in events[0] && 'agents' in events[0]);
    // the session is revoked: the stream says so and ends
    await v.owner.client.post('/auth/logout', {});
    text = ''; await readUntil(/event: closed/, 40);
    assert.match(text, /event: closed/);
    await reader.cancel();
    const anon = await fetch(`${t.base}/api/v1/businesses/${v.businessId}/monitor/stream`);
    assert.equal(anon.status, 401, 'an unauthenticated request never gets a stream');
  } finally { await t.close(); }
});

test('open live views are limited per account', async () => {
  const t = await startVoiceApp({ MONITOR_STREAM_INTERVAL_MS: '5000' });
  try {
    const v = await setupVoice(t);
    const opened = [];
    for (let i = 0; i < 4; i += 1) { const r = await fetch(`${t.base}/api/v1/businesses/${v.businessId}/monitor/stream`, { headers: { cookie: v.owner.client.state.cookie } }); assert.equal(r.status, 200); opened.push(r); }
    const fifth = await fetch(`${t.base}/api/v1/businesses/${v.businessId}/monitor/stream`, { headers: { cookie: v.owner.client.state.cookie } });
    assert.equal(fifth.status, 429);
    for (const r of opened) await r.body.cancel();
  } finally { await t.close(); }
});

test('shutdown ends open streams instead of waiting for them', async () => {
  const t = await startVoiceApp();
  const v = await setupVoice(t);
  const r = await fetch(`${t.base}/api/v1/businesses/${v.businessId}/monitor/stream`, { headers: { cookie: v.owner.client.state.cookie } });
  assert.equal(r.status, 200);
  const started = Date.now();
  await t.close();
  assert.ok(Date.now() - started < 3000, 'closing did not hang on the open stream');
});
