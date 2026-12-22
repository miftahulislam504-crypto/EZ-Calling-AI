import test from 'node:test';
import assert from 'node:assert/strict';
import { setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';

const DAY = 86_400_000;
/** A jump of months on the manual clock outlives every session, so keep the test sessions valid. */
const keepSessions = (t) => t.app.core.db.transaction(async () => { for (const s of t.app.core.db.table('sessions').find(() => true)) t.app.core.db.table('sessions').update(s.id, { expires_at: '2100-01-01T00:00:00.000Z', idle_expires_at: '2100-01-01T00:00:00.000Z' }); });
const policy = (v) => v.owner.client.get(`/businesses/${v.businessId}/privacy/retention`);
const customers = async (v) => (await v.owner.client.get(`/businesses/${v.businessId}/customers`)).json.items;
async function member(t, v, email, role) {
  const c = t.client();
  await c.register(email, email.split('@')[0]);
  assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/members`, { email, role })).status, 201);
  await c.refresh(); await c.post('/session/switch-business', { businessId: v.businessId });
  return c;
}

test('the retention policy ships with proposed periods and automatic purging off; changes are validated and audited', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const initial = (await policy(v)).json.policy;
    assert.equal(initial.enabled, false); assert.equal(initial.eventPayloadDays, 90); assert.equal(initial.orderPersonalDataDays, 365); assert.equal(initial.customerInactiveDays, 730);
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/privacy/retention/run`)).status, 409, 'nothing is purged while the policy is off');
    assert.equal((await v.owner.client.patch(`/businesses/${v.businessId}/privacy/retention`, { eventPayloadDays: 2 })).status, 422, 'shorter than a week is refused');
    const on = await v.owner.client.patch(`/businesses/${v.businessId}/privacy/retention`, { enabled: true, orderPersonalDataDays: 200 });
    assert.equal(on.status, 200); assert.equal(on.json.policy.enabled, true); assert.equal(on.json.policy.orderPersonalDataDays, 200);
    const audit = (await v.owner.client.get(`/businesses/${v.businessId}/audit-logs?action=retention_policy.updated`)).json.items;
    assert.equal(audit.length, 1);
  } finally { await t.close(); }
});

test('the purge redacts old personal data and keeps the history, usage and recent records', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1, { customer: { name: 'Old Customer', phone: '+8801712345671', language: 'bn' } });
    await v.advance(61);
    // The scheduled purge becomes due with the clock jump below and the queue's own timer could run it between the preview and the manual
    // run, leaving nothing to preview. It is switched off here; the scheduled path is checked at the end of this test through runDue().
    t.app.core.queue.process('ops.retention', async () => {});
    const attemptsBefore = t.app.core.db.table('call_attempts').count((a) => a.business_id === v.businessId);
    const ledgerBefore = t.app.core.db.table('usage_records').count((r) => r.business_id === v.businessId);
    t.clock.advance(400 * DAY); await keepSessions(t);
    await v.owner.client.patch(`/businesses/${v.businessId}/privacy/retention`, { enabled: true, customerInactiveDays: 365 });
    const preview = (await policy(v)).json.preview;
    assert.ok(preview.eventPayloads >= 1); assert.equal(preview.orderPersonalData, 1); assert.equal(preview.inactiveCustomers, 1);
    await v.place(1, { customer: { name: 'New Customer', phone: '+8801798765431', language: 'bn' } }); // recent: must stay
    const run = await v.owner.client.post(`/businesses/${v.businessId}/privacy/retention/run`);
    assert.equal(run.status, 200, run.text);
    assert.equal(run.json.summary.orders, 1); assert.equal(run.json.summary.customers, 1); assert.ok(run.json.summary.eventPayloads >= 1);
    const db = t.app.core.db;
    const oldOrder = db.table('orders').find((o) => o.business_id === v.businessId && o.customer_name === 'Erased customer');
    assert.equal(oldOrder.length, 1); assert.equal(oldOrder[0].customer_phone, null);
    assert.equal(db.table('orders').find((o) => o.customer_name === 'New Customer').length, 1, 'recent data is untouched');
    assert.ok(db.table('external_events').find((e) => e.business_id === v.businessId && e.payload?.redacted === true).length >= 1);
    assert.equal(db.table('calls').find((c) => c.business_id === v.businessId && c.phone === null).length, 1, 'the old call lost its number');
    assert.equal(db.table('call_attempts').count((a) => a.business_id === v.businessId && a.created_at < new Date(t.clock.nowMs() - 300 * DAY).toISOString()), attemptsBefore, 'attempt history is kept');
    assert.equal(db.table('usage_records').count((r) => r.business_id === v.businessId && r.occurred_at < new Date(t.clock.nowMs() - 300 * DAY).toISOString()), ledgerBefore, 'the usage ledger is kept');
    assert.equal(v.calls().length >= 1, true);
    assert.equal((await policy(v)).json.policy.lastRunSummary.orders, 1);
    assert.equal((await policy(v)).json.preview.orderPersonalData, 0, 'nothing left to redact');
    assert.equal(await t.services.retention.runDue(), 1, 'the scheduled job runs for workspaces whose policy is on');
  } finally { await t.close(); }
});

test('an order that still waits for a decision is never redacted, however old', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.owner.client.patch(`/businesses/${v.businessId}/privacy/retention`, { enabled: true, orderPersonalDataDays: 7 });
    await v.place(1, { customer: { name: 'Waiting', phone: '+8801712345671', language: 'bn' } });
    const db = t.app.core.db;
    t.clock.advance(60 * DAY); await keepSessions(t); // no scheduler pass: the order is still waiting for its call
    assert.equal(db.table('orders').find((o) => o.customer_name === 'Waiting')[0].status, 'CONFIRMATION_PENDING');
    assert.equal((await policy(v)).json.preview.orderPersonalData, 0);
  } finally { await t.close(); }
});

test('export gives everything held about one customer, is audited and logged, and needs the privacy permission', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1, { customer: { name: 'Rahim Uddin', phone: '+8801712345671', language: 'bn' } });
    await v.advance(61);
    const [c] = await customers(v);
    const res = await v.owner.client.get(`/businesses/${v.businessId}/customers/${c.id}/export`);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.customer.name, 'Rahim Uddin'); assert.equal(res.json.customer.phone, '+8801712345671');
    assert.equal(res.json.orders.length, 1); assert.equal(res.json.orders[0].items.length >= 1, true); assert.equal(res.json.calls.length, 1); assert.equal(res.json.calls[0].outcome, 'confirmed');
    const audit = (await v.owner.client.get(`/businesses/${v.businessId}/audit-logs?action=pii.accessed`)).json.items;
    assert.ok(audit.some((e) => e.metadata.purpose === 'data_export'));
    const log = (await v.owner.client.get(`/businesses/${v.businessId}/privacy/requests`)).json.items;
    assert.equal(log.length, 1); assert.equal(log[0].kind, 'export'); assert.ok(!JSON.stringify(log).includes('Rahim') && !JSON.stringify(log).includes('+88017'), 'the request log holds no personal data');
    const supervisor = await member(t, v, 'sup@example.com', 'supervisor');
    assert.equal((await supervisor.get(`/businesses/${v.businessId}/customers/${c.id}/export`)).status, 403);
    assert.equal((await supervisor.post(`/businesses/${v.businessId}/customers/${c.id}/erase`, { confirm: 'ERASE' })).status, 403);
  } finally { await t.close(); }
});

test('erasure removes the personal data, cancels waiting calls, keeps the opt-out and the call history, and cannot be repeated', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const phone = '+8801712345671';
    await v.place(1, { customer: { name: 'Rahim Uddin', phone, language: 'bn' } });
    await v.advance(61);
    const second = await v.place(1, { customer: { name: 'Rahim Uddin', phone, language: 'bn' } });
    assert.ok(second.orderId);
    const [c] = await customers(v);
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/customers/${c.id}/erase`, {})).status, 422, 'the word ERASE must be sent');
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/customers/${c.id}/erase`, { confirm: 'yes' })).status, 422);
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/suppression`, { phone, reason: 'opt_out', scope: 'all' })).status, 201);
    const done = await v.owner.client.post(`/businesses/${v.businessId}/customers/${c.id}/erase`, { confirm: 'ERASE' });
    assert.equal(done.status, 200, done.text);
    assert.equal(done.json.erased, true); assert.equal(done.json.customers, 1); assert.ok(done.json.orders >= 1); assert.equal(done.json.suppressionKept, 1);
    const db = t.app.core.db;
    assert.ok(!JSON.stringify(db.table('customers').get(c.id)).includes('Rahim') && !JSON.stringify(db.table('customers').get(c.id)).includes('1712345671'));
    assert.equal(db.table('orders').find((o) => o.business_id === v.businessId && (o.customer_name === 'Rahim Uddin' || o.customer_phone === phone)).length, 0);
    assert.equal(db.table('calls').find((x) => x.business_id === v.businessId && x.phone === phone).length, 0);
    assert.ok(v.calls().length >= 2, 'the call history stays');
    assert.ok(v.calls().some((x) => x.status === 'CANCELLED'), 'the waiting call was cancelled');
    assert.equal(db.table('suppression_entries').find((s) => s.business_id === v.businessId && s.phone === phone && s.status === 'active').length, 1, 'the opt-out is still honoured');
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/customers/${c.id}/erase`, { confirm: 'ERASE' })).status, 409);
    const requests = (await v.owner.client.get(`/businesses/${v.businessId}/privacy/requests`)).json.items;
    assert.equal(requests[0].kind, 'erasure'); assert.ok(!JSON.stringify(requests).includes('Rahim'));
  } finally { await t.close(); }
});

test('a customer cannot be erased while a call to them is in progress', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    v.sandbox().setAutoplay(false);
    await v.place(1, { customer: { name: 'On The Line', phone: '+8801712345671', language: 'bn' } });
    await v.advance(61);
    const [c] = await customers(v);
    assert.equal(v.calls()[0].status, 'RINGING');
    const r = await v.owner.client.post(`/businesses/${v.businessId}/customers/${c.id}/erase`, { confirm: 'ERASE' });
    assert.equal(r.status, 409); assert.match(r.json.error.message, /in progress/);
  } finally { await t.close(); }
});
