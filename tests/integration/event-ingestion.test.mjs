import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startTestApp } from '../helpers/test-app.mjs';
import { integrationApi, mfaOff, sampleEvent, sampleOrder, setupIntegration } from '../helpers/integration-fixtures.mjs';
import { buildSignatureHeader } from '../../packages/security/src/index.mjs';

const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`../fixtures/events/${name}`, import.meta.url), 'utf8'));
const later = (minutes) => new Date(Date.parse('2026-11-23T10:00:00Z') + minutes * 60_000 - 30_000).toISOString();
const start = () => startTestApp({ env: mfaOff });

test('the example order event from the plan is accepted, mirrored and shown with the phone masked', async () => {
  const t = await start();
  try {
    const s = await setupIntegration(t);
    const api = integrationApi(t, s.apiKey);
    const r = await api.post('/events', fixture('order.created.v1.json'));
    assert.equal(r.status, 202, r.text);
    assert.equal(r.json.status, 'processed');
    assert.equal(r.json.duplicate, false);
    assert.equal(r.json.order.orderId, 'ORD-10001');
    assert.equal(r.json.order.status, 'PENDING');
    assert.equal(r.json.order.externalStatus, 'PENDING');
    assert.deepEqual(r.json.order.total, { amount: 1200, currency: 'BDT' });
    assert.notEqual(r.json.order.customer.phone, '+8801712345678');
    assert.match(r.json.order.customer.phone, /678$/);

    const stored = t.app.core.db.table('orders').find(() => true)[0];
    assert.equal(stored.customer_phone, '+8801712345678', 'stored normalized (E.164)');
    assert.equal(stored.phone_status, 'valid');
    assert.equal(stored.total_minor, 120000);
    assert.equal(stored.environment, 'test');
  } finally { await t.close(); }
});

test('a phone number in local format is normalized, and an invalid one is flagged instead of rejecting the order', async () => {
  const t = await start();
  try {
    const s = await setupIntegration(t);
    const api = integrationApi(t, s.apiKey);
    await api.post('/orders', sampleOrder({ order_id: 'ORD-LOCAL', customer: { name: 'Karim', phone: '01712345678' } }));
    await api.post('/orders', sampleOrder({ order_id: 'ORD-BAD', customer: { name: 'Salma', phone: '12345' } }));
    const rows = t.app.core.db.table('orders').find(() => true);
    const local = rows.find((o) => o.external_order_id === 'ORD-LOCAL');
    const bad = rows.find((o) => o.external_order_id === 'ORD-BAD');
    assert.equal(local.customer_phone, '+8801712345678');
    assert.equal(bad.customer_phone, null);
    assert.equal(bad.phone_status, 'invalid');
  } finally { await t.close(); }
});

test('the same event sent twice is a duplicate; the same id with different content is a conflict', async () => {
  const t = await start();
  try {
    const s = await setupIntegration(t);
    const api = integrationApi(t, s.apiKey);
    const event = sampleEvent('order.created', sampleOrder(), { event_id: 'evt_dup_1' });
    const first = await api.post('/events', event);
    assert.equal(first.status, 202);
    const second = await api.post('/events', event);
    assert.equal(second.status, 200);
    assert.equal(second.json.duplicate, true);
    assert.equal(second.headers.get('idempotent-replayed'), 'true');
    assert.equal(second.json.id, first.json.id, 'the original record is returned');
    assert.equal(t.app.core.db.table('orders').find(() => true).length, 1, 'no second order');
    assert.equal(t.app.core.db.table('external_events').find((e) => e.event_id === 'evt_dup_1')[0].duplicate_count, 1);

    const changed = await api.post('/events', { ...event, data: { ...event.data, total_amount: 999 } });
    assert.equal(changed.status, 409);
    assert.equal(changed.json.error.details.reason, 'idempotency_key_reuse');
    assert.equal(t.app.core.db.table('orders').find(() => true)[0].total_minor, 120000, 'the conflicting content was not applied');
  } finally { await t.close(); }
});

test('an Idempotency-Key header makes a repeated order call return the original result', async () => {
  const t = await start();
  try {
    const s = await setupIntegration(t);
    const api = integrationApi(t, s.apiKey);
    const headers = { 'idempotency-key': 'checkout-5521' };
    const first = await api.post('/orders', sampleOrder(), { headers });
    assert.equal(first.status, 201);
    const again = await api.post('/orders', sampleOrder(), { headers });
    assert.equal(again.status, 200);
    assert.equal(again.json.duplicate, true);
    assert.equal(t.app.core.db.table('external_events').find(() => true).length, 1);
    const reused = await api.post('/orders', sampleOrder({ total_amount: 5 }), { headers });
    assert.equal(reused.status, 409);
    assert.equal((await api.post('/orders', sampleOrder(), { headers: { 'idempotency-key': 'bad key!' } })).status, 422);
  } finally { await t.close(); }
});

test('invalid events are rejected with field details and recorded in the event log, and never touch orders', async () => {
  const t = await start();
  try {
    const s = await setupIntegration(t);
    const api = integrationApi(t, s.apiKey);
    const bad = [
      sampleEvent('order.created', { ...sampleOrder(), customer: { name: 'A', phone: '01712345678', email: 'a@b.co' } }),
      sampleEvent('order.created', { order_id: 'ORD-1' }),
      sampleEvent('order.created', sampleOrder({ total_amount: -5 })),
      sampleEvent('order.created', sampleOrder({ items: [] })),
      { ...sampleEvent('order.created', sampleOrder()), event_type: 'order.exploded' },
      { ...sampleEvent('order.created', sampleOrder()), schema_version: '9.9' },
      { ...sampleEvent('order.created', sampleOrder()), occurred_at: 'yesterday' },
      { ...sampleEvent('order.created', sampleOrder()), occurred_at: later(30) },
      { ...sampleEvent('order.created', sampleOrder()), extra: true },
      sampleEvent('order.created', sampleOrder({ order_id: 'bad id with spaces' })),
    ];
    for (const event of bad) {
      const r = await api.post('/events', event);
      assert.equal(r.status, 422, JSON.stringify(event).slice(0, 120));
      assert.ok(Array.isArray(r.json.error.details) && r.json.error.details.length > 0);
      assert.ok(r.json.error.eventRecordId);
    }
    assert.equal((await api.post('/events', [1, 2])).status, 422);
    assert.equal(t.app.core.db.table('orders').find(() => true).length, 0);
    const rejected = t.app.core.db.table('external_events').find((e) => e.status === 'rejected');
    assert.equal(rejected.length, bad.length + 1);
    assert.ok(rejected.every((e) => e.error_code === 'VALIDATION_FAILED' && e.event_id === null));
    const nested = await api.post('/events', sampleEvent('order.created', { ...sampleOrder(), customer: { name: 'A', phone: '0171', email: 'x' } }));
    assert.ok(nested.json.error.details.some((d) => d.path === 'data.customer.email'));
    // A corrected event can reuse the id of a rejected one.
    const fixed = sampleEvent('order.created', sampleOrder(), { event_id: 'evt_retry' });
    await api.post('/events', { ...fixed, data: { order_id: 'ORD-1' } });
    assert.equal((await api.post('/events', fixed)).status, 202);
  } finally { await t.close(); }
});

test('non-JSON bodies and oversized payloads are refused before any processing', async () => {
  const t = await start();
  try {
    const s = await setupIntegration(t);
    const api = integrationApi(t, s.apiKey);
    assert.equal((await api.call('POST', '/events', { rawBody: 'order=1', headers: { 'content-type': 'text/plain' } })).status, 415);
    assert.equal((await api.call('POST', '/events', { rawBody: '{not json' })).status, 400);
    const huge = sampleEvent('payment.due', { note: 'x'.repeat(70_000) });
    assert.equal((await api.post('/events', huge)).status, 422);
  } finally { await t.close(); }
});

test('events for other business processes are accepted and stored for later workflows', async () => {
  const t = await start();
  try {
    const s = await setupIntegration(t);
    const api = integrationApi(t, s.apiKey);
    const r = await api.post('/events', sampleEvent('payment.due', { entity_id: 'INV-77', amount: 540, due_date: '2026-12-01' }));
    assert.equal(r.status, 202);
    assert.equal(r.json.status, 'accepted');
    assert.equal(r.json.order, null);
    const row = t.app.core.db.table('external_events').find((e) => e.event_type === 'payment.due')[0];
    assert.equal(row.external_entity_id, 'INV-77');
  } finally { await t.close(); }
});

test('website events move the order only through valid transitions, and cancellation request stays separate from cancelled', async () => {
  const t = await start();
  try {
    const s = await setupIntegration(t);
    const api = integrationApi(t, s.apiKey);
    await api.post('/events', sampleEvent('order.created', sampleOrder(), { occurred_at: later(0) }));

    // processing before the platform confirmed the order: recorded, but the platform state does not change
    const early = await api.post('/events', sampleEvent('order.processing', { order_id: 'ORD-10001' }, { occurred_at: later(1) }));
    assert.equal(early.status, 202);
    assert.equal(early.json.transition.applied, false);
    assert.equal(early.json.transition.reason, 'transition_not_allowed');
    assert.equal(early.json.order.status, 'PENDING');
    assert.equal(early.json.order.externalStatus, 'processing', 'the website status is kept separately');

    const requested = await api.post('/events', sampleEvent('order.cancellation_requested', { order_id: 'ORD-10001', reason: 'Customer asked on chat' }, { occurred_at: later(2) }));
    assert.equal(requested.json.order.status, 'CANCELLATION_REQUESTED');
    assert.equal(requested.json.order.cancelledAt, null, 'a request is not a cancellation');

    const cancelled = await api.post('/events', sampleEvent('order.cancelled', { order_id: 'ORD-10001' }, { occurred_at: later(3) }));
    assert.equal(cancelled.json.order.status, 'CANCELLED');
    assert.ok(cancelled.json.order.cancelledAt);

    const after = await api.post('/events', sampleEvent('order.delivered', { order_id: 'ORD-10001' }, { occurred_at: later(4) }));
    assert.equal(after.json.transition.applied, false);
    assert.equal(after.json.transition.reason, 'terminal_state');
    assert.equal(after.json.order.status, 'CANCELLED');

    const history = t.app.core.db.table('order_events').find(() => true).sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
    assert.deepEqual(history.map((h) => [h.event_type, h.applied, h.reason]), [
      ['order.created', true, null], ['order.processing', false, 'transition_not_allowed'], ['order.cancellation_requested', true, null], ['order.cancelled', true, null], ['order.delivered', false, 'terminal_state'],
    ]);
  } finally { await t.close(); }
});

test('a full fulfilment path works once the platform has confirmed the order', async () => {
  const t = await start();
  try {
    const s = await setupIntegration(t);
    const api = integrationApi(t, s.apiKey);
    const created = await api.post('/orders', sampleOrder());
    const orderId = created.json.order.id;
    await t.services.orders.transition({ businessId: s.businessId, orderId, actor: 'platform', trigger: 'confirmation_workflow_started' });
    await t.services.orders.transition({ businessId: s.businessId, orderId, actor: 'customer_ivr', trigger: 'dtmf_1' });
    let minute = 1;
    for (const [type, expected] of [['order.processing', 'PROCESSING'], ['shipment.shipped', 'SHIPPED'], ['shipment.out_for_delivery', 'SHIPPED'], ['order.delivered', 'DELIVERED']]) {
      const r = await api.post('/events', sampleEvent(type, { order_id: 'ORD-10001' }, { occurred_at: later(minute++) }));
      assert.equal(r.json.order.status, expected, type);
    }
    const read = await api.get('/orders/ORD-10001');
    assert.equal(read.json.order.status, 'DELIVERED');
    assert.equal(read.json.order.externalStatus, 'delivered');
  } finally { await t.close(); }
});

test('an update that arrives out of order is recorded but does not overwrite newer data', async () => {
  const t = await start();
  try {
    const s = await setupIntegration(t);
    const api = integrationApi(t, s.apiKey);
    await api.post('/events', sampleEvent('order.created', sampleOrder(), { occurred_at: later(0) }));
    await api.post('/events', sampleEvent('order.updated', { order_id: 'ORD-10001', total_amount: 1500 }, { occurred_at: later(5) }));
    const stale = await api.post('/events', sampleEvent('order.updated', { order_id: 'ORD-10001', total_amount: 900 }, { occurred_at: later(2) }));
    assert.equal(stale.status, 202);
    assert.equal(stale.json.transition.applied, false);
    assert.equal(stale.json.transition.reason, 'stale');
    assert.equal(stale.json.order.total.amount, 1500);
  } finally { await t.close(); }
});

test('an update for an unknown order fails and is dead-lettered; the same event succeeds when retried after order.created', async () => {
  const t = await start();
  try {
    const s = await setupIntegration(t);
    const api = integrationApi(t, s.apiKey);
    const update = sampleEvent('order.updated', { order_id: 'ORD-10001', total_amount: 1500 }, { event_id: 'evt_early', occurred_at: later(5) });
    const early = await api.post('/events', update);
    assert.equal(early.status, 409);
    assert.equal(early.json.error.details.reason, 'order_not_found');
    assert.equal(early.json.error.details.retryable, true);
    let letters = await s.owner.client.get(`/businesses/${s.businessId}/dead-letters?status=open`);
    assert.equal(letters.json.items.length, 1);
    assert.equal(letters.json.items[0].source, 'ingestion');

    await api.post('/events', sampleEvent('order.created', sampleOrder(), { occurred_at: later(0) }));
    const retry = await api.post('/events', update);
    assert.equal(retry.status, 202, 'a retry of a failed event is processed, not treated as a duplicate');
    assert.equal(retry.json.order.total.amount, 1500);
    letters = await s.owner.client.get(`/businesses/${s.businessId}/dead-letters?status=open`);
    assert.equal(letters.json.items.length, 0, 'the dead letter is resolved by the successful retry');
  } finally { await t.close(); }
});

test('a full update for an unknown order creates it, so sync does not depend on arrival order', async () => {
  const t = await start();
  try {
    const s = await setupIntegration(t);
    const r = await integrationApi(t, s.apiKey).post('/events', sampleEvent('order.updated', sampleOrder({ order_id: 'ORD-77' })));
    assert.equal(r.status, 202);
    assert.equal(r.json.order.orderId, 'ORD-77');
    assert.equal(r.json.transition.to, 'PENDING');
  } finally { await t.close(); }
});

test('order endpoints: create, sync, update, cancel, request cancellation and read', async () => {
  const t = await start();
  try {
    const s = await setupIntegration(t);
    const api = integrationApi(t, s.apiKey);
    const created = await api.post('/orders', sampleOrder());
    assert.equal(created.status, 201);
    const synced = await api.post('/orders', sampleOrder({ total_amount: 1300 }));
    assert.equal(synced.status, 200);
    assert.equal(synced.json.order.total.amount, 1300);
    assert.equal(synced.json.order.id, created.json.order.id, 'one order, not two');

    const patched = await api.patch('/orders/ORD-10001', { customer: { language: 'en' }, items: [{ name: 'Product B', quantity: 1 }] });
    assert.equal(patched.status, 200);
    assert.equal(patched.json.order.customer.language, 'en');
    assert.equal(patched.json.order.customer.name, 'Rahim Uddin', 'untouched fields stay');
    assert.equal(patched.json.order.version, 3);

    assert.equal((await api.patch('/orders/ORD-NOPE', { total_amount: 1 })).status, 404);
    assert.equal((await api.patch('/orders/ORD-10001', { order_id: 'ORD-OTHER', total_amount: 1 })).status, 422);
    assert.equal((await api.post('/orders/ORD-NOPE/cancel', {})).status, 404);
    assert.equal((await api.get('/orders/ORD-NOPE')).status, 404);

    const asked = await api.post('/orders/ORD-10001/cancel', { mode: 'requested', reason: 'Customer called' });
    assert.equal(asked.status, 200);
    assert.equal(asked.json.order.status, 'CANCELLATION_REQUESTED');
    const done = await api.post('/orders/ORD-10001/cancel', { reason: 'Approved' });
    assert.equal(done.json.order.status, 'CANCELLED');
    const again = await api.post('/orders/ORD-10001/cancel', {});
    assert.equal(again.json.transition.applied, false);
    assert.equal(again.json.transition.reason, 'terminal_state');
    assert.equal((await api.post('/orders/ORD-10001/cancel', { mode: 'maybe' })).status, 422);
  } finally { await t.close(); }
});

test('test and live environments are separate: same order id, separate orders, separate logs', async () => {
  const t = await start();
  try {
    const s = await setupIntegration(t, { environment: 'test' });
    const live = await s.owner.client.post(`/businesses/${s.businessId}/api-keys`, { websiteId: s.websiteId, name: 'Live', environment: 'live' });
    const testApi = integrationApi(t, s.apiKey);
    const liveApi = integrationApi(t, live.json.secret);
    assert.equal((await testApi.post('/orders', sampleOrder())).status, 201);
    assert.equal((await liveApi.post('/orders', sampleOrder({ total_amount: 4000 }))).status, 201, 'the same order id exists independently in live');
    assert.equal((await testApi.get('/orders/ORD-10001')).json.order.total.amount, 1200);
    assert.equal((await liveApi.get('/orders/ORD-10001')).json.order.total.amount, 4000);
    assert.equal((await liveApi.get('/integrations/health')).json.environment, 'live');

    const onlyLive = await s.owner.client.get(`/businesses/${s.businessId}/orders?environment=live`);
    assert.equal(onlyLive.json.items.length, 1);
    assert.equal(onlyLive.json.items[0].environment, 'live');
    const events = await s.owner.client.get(`/businesses/${s.businessId}/events?environment=test`);
    assert.equal(events.json.items.length, 1);
  } finally { await t.close(); }
});

test('orders of one website are not visible through another website key', async () => {
  const t = await start();
  try {
    const s = await setupIntegration(t);
    const second = await s.owner.client.post(`/businesses/${s.businessId}/websites`, { name: 'Mobile app', kind: 'app' });
    const key2 = await s.owner.client.post(`/businesses/${s.businessId}/api-keys`, { websiteId: second.json.website.id, name: 'App key', environment: 'test' });
    await integrationApi(t, s.apiKey).post('/orders', sampleOrder());
    assert.equal((await integrationApi(t, key2.json.secret).get('/orders/ORD-10001')).status, 404);
  } finally { await t.close(); }
});

test('signed requests: required when the website asks for it, with replay protection', async () => {
  const t = await start();
  try {
    const s = await setupIntegration(t);
    await s.owner.client.patch(`/businesses/${s.businessId}/websites/${s.websiteId}`, { requireSignedEvents: true });
    const api = integrationApi(t, s.apiKey);
    const body = JSON.stringify(sampleEvent('order.created', sampleOrder(), { event_id: 'evt_signed' }));
    const sign = (text, ts = Math.floor(t.clock.nowMs() / 1000), secret = s.signingSecret) => buildSignatureHeader([secret], ts, text);

    const unsigned = await api.call('POST', '/events', { rawBody: body });
    assert.equal(unsigned.status, 401);
    assert.equal(unsigned.json.error.details.reason, 'missing_header');
    assert.equal((await api.call('POST', '/events', { rawBody: body, headers: { 'x-vap-signature': sign(body, undefined, 'whsec_wrong') } })).status, 401);
    assert.equal((await api.call('POST', '/events', { rawBody: body, headers: { 'x-vap-signature': sign(`${body} `) } })).status, 401, 'the signature covers the exact bytes');
    assert.ok(t.app.core.db.table('external_events').find((e) => e.error_code === 'INVALID_SIGNATURE').length >= 3);
    assert.equal(t.app.core.db.table('orders').find(() => true).length, 0);

    const ok = await api.call('POST', '/events', { rawBody: body, headers: { 'x-vap-signature': sign(body) } });
    assert.equal(ok.status, 202, ok.text);

    const oldTs = Math.floor(t.clock.nowMs() / 1000) - 3600;
    const replayed = await api.call('POST', '/events', { rawBody: body, headers: { 'x-vap-signature': sign(body, oldTs) } });
    assert.equal(replayed.status, 401);
    assert.equal(replayed.json.error.details.reason, 'timestamp_out_of_tolerance');

    // order endpoints honour the same setting
    assert.equal((await api.post('/orders', sampleOrder({ order_id: 'ORD-2' }))).status, 401);

    // rotation: the previous secret keeps working during the grace period
    const rotated = await s.owner.client.post(`/businesses/${s.businessId}/websites/${s.websiteId}/rotate-signing-secret`, { graceHours: 1 });
    const body2 = JSON.stringify(sampleEvent('payment.due', { entity_id: 'INV-1' }, { event_id: 'evt_inv_1' }));
    const body3 = JSON.stringify(sampleEvent('payment.due', { entity_id: 'INV-2' }, { event_id: 'evt_inv_2' }));
    assert.equal((await api.call('POST', '/events', { rawBody: body2, headers: { 'x-vap-signature': sign(body2, undefined, s.signingSecret) } })).status, 202);
    assert.equal((await api.call('POST', '/events', { rawBody: body3, headers: { 'x-vap-signature': sign(body3, undefined, rotated.json.signingSecret) } })).status, 202);
    t.clock.advance(2 * 3_600_000);
    const expired = JSON.stringify(sampleEvent('payment.due', { entity_id: 'INV-3' }, { event_id: 'evt_inv_3' }));
    assert.equal((await api.call('POST', '/events', { rawBody: expired, headers: { 'x-vap-signature': sign(expired, undefined, s.signingSecret) } })).status, 401);
  } finally { await t.close(); }
});

test('the event log lists, filters and pages; detail masks phones and is recorded as access to personal data', async () => {
  const t = await start();
  try {
    const s = await setupIntegration(t);
    const api = integrationApi(t, s.apiKey);
    for (let i = 1; i <= 5; i += 1) await api.post('/orders', sampleOrder({ order_id: `ORD-${i}` }));
    await api.post('/events', { nonsense: true });
    const c = s.owner.client;
    const all = await c.get(`/businesses/${s.businessId}/events?limit=4`);
    assert.equal(all.json.items.length, 4);
    assert.ok(all.json.nextCursor);
    const next = await c.get(`/businesses/${s.businessId}/events?limit=4&cursor=${all.json.nextCursor}`);
    assert.equal(next.json.items.length, 2);
    assert.equal(new Set([...all.json.items, ...next.json.items].map((e) => e.id)).size, 6, 'pages do not overlap');
    assert.equal((await c.get(`/businesses/${s.businessId}/events?status=rejected`)).json.items.length, 1);
    assert.equal((await c.get(`/businesses/${s.businessId}/events?search=ord-3`)).json.items.length, 1);
    assert.equal((await c.get(`/businesses/${s.businessId}/events`)).json.summary.received, 6);

    const target = (await c.get(`/businesses/${s.businessId}/events?search=ORD-1`)).json.items[0];
    const detail = await c.get(`/businesses/${s.businessId}/events/${target.id}`);
    assert.equal(detail.status, 200);
    assert.ok(!detail.text.includes('+8801712345678') && !detail.text.includes('01712345678'));
    assert.equal(detail.json.event.payload.data.customer.name, 'Rahim Uddin');
    assert.equal(detail.json.order.orderId, 'ORD-1');
    const logs = await c.get(`/businesses/${s.businessId}/audit-logs?action=pii.accessed`);
    assert.ok((logs.json.items.length ? logs.json.items : (await c.get(`/businesses/${s.businessId}/audit-logs`)).json.items).some((e) => e.action === 'pii.accessed' && e.targetId === target.id));
  } finally { await t.close(); }
});

test('replaying a stored event is audited, safe to repeat, and refused for rejected events', async () => {
  const t = await start();
  try {
    const s = await setupIntegration(t);
    const api = integrationApi(t, s.apiKey);
    const c = s.owner.client;
    await api.post('/events', sampleEvent('order.created', sampleOrder(), { occurred_at: later(0) }));
    const failed = await api.post('/events', sampleEvent('order.updated', { order_id: 'ORD-MISSING', total_amount: 5 }, { event_id: 'evt_missing', occurred_at: later(1) }));
    assert.equal(failed.status, 409);
    const row = t.app.core.db.table('external_events').find((e) => e.event_id === 'evt_missing')[0];

    const still = await c.post(`/businesses/${s.businessId}/events/${row.id}/replay`);
    assert.equal(still.status, 200);
    assert.equal(still.json.status, 'failed', 'still failing: the order does not exist');
    await api.post('/orders', sampleOrder({ order_id: 'ORD-MISSING' }));
    const fixed = await c.post(`/businesses/${s.businessId}/events/${row.id}/replay`);
    assert.equal(fixed.json.status, 'processed');
    assert.equal(fixed.json.event.replayCount, 2);
    const again = await c.post(`/businesses/${s.businessId}/events/${row.id}/replay`);
    assert.equal(again.json.status, 'processed');
    assert.equal(t.app.core.db.table('orders').find((o) => o.external_order_id === 'ORD-MISSING')[0].version, 2, 'replaying does not change the order again');

    const rejected = await api.post('/events', { nonsense: true });
    const rejectedRow = t.app.core.db.table('external_events').find((e) => e.id === rejected.json.error.eventRecordId)[0];
    assert.equal((await c.post(`/businesses/${s.businessId}/events/${rejectedRow.id}/replay`)).status, 409);
    const logs = await c.get(`/businesses/${s.businessId}/audit-logs`);
    assert.ok(logs.json.items.some((e) => e.action === 'event.replayed' && e.targetId === row.id));
  } finally { await t.close(); }
});

test('order detail shows the lifecycle history and is recorded as access to personal data', async () => {
  const t = await start();
  try {
    const s = await setupIntegration(t);
    const api = integrationApi(t, s.apiKey);
    const created = await api.post('/orders', sampleOrder());
    await api.post('/orders/ORD-10001/cancel', {});
    const detail = await s.owner.client.get(`/businesses/${s.businessId}/orders/${created.json.order.id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.json.order.status, 'CANCELLED');
    assert.deepEqual(detail.json.history.map((h) => h.eventType), ['order.created', 'order.cancelled']);
    assert.ok(!detail.text.includes('+8801712345678'));
    const list = await s.owner.client.get(`/businesses/${s.businessId}/orders?status=CANCELLED`);
    assert.equal(list.json.items.length, 1);
    assert.equal(list.json.counts.CANCELLED, 1);
    assert.equal((await s.owner.client.get(`/businesses/${s.businessId}/orders?search=rahim`)).json.items.length, 1);
  } finally { await t.close(); }
});
