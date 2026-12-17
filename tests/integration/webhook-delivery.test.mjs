import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from '../helpers/test-app.mjs';
import { fastWebhooks, integrationApi, sampleOrder, setupIntegration, settle } from '../helpers/integration-fixtures.mjs';
import { createReceiver } from '../../infrastructure/scripts/phase2/webhook-receiver.mjs';
import { SIGNATURE_SPEC } from '../../packages/contracts/src/index.mjs';
import { parseSignatureHeader, verifySignatureHeader } from '../../packages/security/src/index.mjs';

/** App + workspace + a local "website" that receives webhooks. */
async function setup({ env = {}, environment = 'test', endpoint = {} } = {}) {
  const t = await startTestApp({ env: { ...fastWebhooks, ...env } });
  const s = await setupIntegration(t, { environment });
  const receiver = createReceiver({ nowMs: () => t.clock.nowMs() });
  const { url } = await receiver.start();
  const created = await s.owner.client.post(`/businesses/${s.businessId}/webhook-endpoints`, { websiteId: s.websiteId, environment, url, ...endpoint });
  assert.equal(created.status, 201, created.text);
  receiver.setSecrets([created.json.signingSecret]);
  const done = async () => { await receiver.close(); await t.close(); };
  const publish = async (type = 'call.completed', data = { order_id: 'ORD-10001', call_id: 'call_1', provider_outcome: 'answered', customer_response: 'confirm' }, env2 = environment) => {
    const row = await t.services.integrations.publish({ businessId: s.businessId, environment: env2, type, data });
    await settle(t);
    return row;
  };
  const step = async (ms) => { t.clock.advance(ms); await settle(t); };
  const deliveries = () => t.app.core.db.table('webhook_deliveries').find(() => true).sort((a, b) => a.created_at.localeCompare(b.created_at));
  return { t, s, receiver, endpoint: created.json.endpoint, signingSecret: created.json.signingSecret, done, publish, step, deliveries };
}

test('an event is delivered signed, with the documented headers and envelope, and the attempt is logged', async () => {
  const x = await setup();
  try {
    await x.publish();
    assert.equal(x.receiver.received.length, 1);
    const r = x.receiver.received[0];
    assert.equal(r.signatureValid, true);
    const h = SIGNATURE_SPEC.headers;
    assert.equal(r.headers[h.eventType], 'call.completed');
    assert.equal(r.headers[h.attempt], '1');
    assert.equal(r.headers[h.environment], 'test');
    assert.equal(r.headers[h.eventId], r.json.id);
    assert.ok(r.headers[h.deliveryId]);
    assert.match(r.headers['x-vap-signature'], /^t=\d+,v1=[0-9a-f]{64}$/);
    assert.equal(r.json.type, 'call.completed');
    assert.equal(r.json.schema_version, '1.0');
    assert.equal(r.json.environment, 'test');
    assert.equal(r.json.test, false);
    assert.equal(r.json.data.customer_response, 'confirm');
    assert.equal(r.json.business_id, x.s.businessId);

    const [d] = x.deliveries();
    assert.equal(d.status, 'delivered');
    assert.equal(d.attempt_count, 1);
    const detail = await x.s.owner.client.get(`/businesses/${x.s.businessId}/webhook-deliveries/${d.id}`);
    assert.equal(detail.json.attempts.length, 1);
    assert.equal(detail.json.attempts[0].outcome, 'success');
    assert.equal(detail.json.attempts[0].statusCode, 200);
    assert.equal(detail.json.payload.id, r.json.id);
    const ep = (await x.s.owner.client.get(`/businesses/${x.s.businessId}/webhook-endpoints`)).json.items[0];
    assert.ok(ep.lastSuccessAt);
    assert.equal(ep.consecutiveFailures, 0);
  } finally { await x.done(); }
});

test('a tampered body or a wrong secret does not verify, and an old timestamp is refused', async () => {
  const x = await setup();
  try {
    await x.publish();
    const r = x.receiver.received[0];
    const header = r.headers['x-vap-signature'];
    const now = x.t.clock.nowMs();
    assert.equal(verifySignatureHeader({ header, secrets: [x.signingSecret], body: r.body, nowMs: now }).valid, true);
    assert.equal(verifySignatureHeader({ header, secrets: [x.signingSecret], body: r.body.replace('confirm', 'cancel'), nowMs: now }).valid, false);
    assert.equal(verifySignatureHeader({ header, secrets: ['whsec_other'], body: r.body, nowMs: now }).valid, false);
    assert.equal(verifySignatureHeader({ header, secrets: [x.signingSecret], body: r.body, nowMs: now + 10 * 60_000 }).reason, 'timestamp_out_of_tolerance');
  } finally { await x.done(); }
});

test('endpoints only receive the event types they subscribed to, and only from their own environment', async () => {
  const x = await setup({ endpoint: { eventTypes: ['order.confirmed'] } });
  try {
    await x.publish('call.completed');
    assert.equal(x.receiver.received.length, 0, 'not subscribed to call.completed');
    await x.publish('order.confirmed', { order_id: 'ORD-10001', confirmed_by: 'customer_keypad', confirmed_at: '2026-11-23T10:00:00Z' });
    assert.equal(x.receiver.received.length, 1);
    await x.publish('order.confirmed', { order_id: 'ORD-LIVE' }, 'live');
    assert.equal(x.receiver.received.length, 1, 'a live event never reaches a test endpoint');
    assert.equal(x.deliveries().length, 1);
  } finally { await x.done(); }
});

test('failed deliveries retry with exponential backoff and stop when they succeed', async () => {
  const x = await setup();
  try {
    x.receiver.setBehavior((call) => ({ status: call < 3 ? 500 : 200 }));
    await x.publish();
    assert.equal(x.receiver.received.length, 1);
    let [d] = x.deliveries();
    assert.equal(d.status, 'retrying');
    assert.equal(Date.parse(d.next_attempt_at) - x.t.clock.nowMs(), 1000, 'first retry after the base delay');
    await x.step(999);
    assert.equal(x.receiver.received.length, 1, 'not before the scheduled time');
    await x.step(1);
    assert.equal(x.receiver.received.length, 2);
    [d] = x.deliveries();
    assert.equal(Date.parse(d.next_attempt_at) - x.t.clock.nowMs(), 2000, 'the delay doubles');
    await x.step(1999);
    assert.equal(x.receiver.received.length, 2);
    await x.step(1);
    assert.equal(x.receiver.received.length, 3);
    [d] = x.deliveries();
    assert.equal(d.status, 'delivered');
    assert.equal(d.attempt_count, 3);
    assert.deepEqual(x.receiver.received.map((r) => r.headers['x-vap-attempt']), ['1', '2', '3']);
    assert.equal(new Set(x.receiver.received.map((r) => r.json.id)).size, 1, 'every attempt carries the same event id');
    assert.deepEqual(x.receiver.received.map((r) => r.duplicate), [false, false, false], 'failed attempts do not mark the event as handled');
    const detail = await x.s.owner.client.get(`/businesses/${x.s.businessId}/webhook-deliveries/${d.id}`);
    assert.deepEqual(detail.json.attempts.map((a) => a.outcome), ['http_error', 'http_error', 'success']);
    assert.deepEqual(detail.json.attempts.map((a) => a.statusCode), [500, 500, 200]);
    await x.step(60_000);
    assert.equal(x.receiver.received.length, 3, 'nothing more is sent');
  } finally { await x.done(); }
});

test('after the last attempt the delivery is dead-lettered, and replaying it delivers the same event again', async () => {
  const x = await setup();
  try {
    x.receiver.setBehavior({ status: 503 });
    await x.publish();
    for (const ms of [1000, 2000, 4000]) await x.step(ms);
    assert.equal(x.receiver.received.length, 4, 'max attempts is 4');
    const [dead] = x.deliveries();
    assert.equal(dead.status, 'dead');
    assert.match(dead.last_error, /503/);
    await x.step(60_000);
    assert.equal(x.receiver.received.length, 4);

    const c = x.s.owner.client;
    const letters = await c.get(`/businesses/${x.s.businessId}/dead-letters?status=open`);
    assert.equal(letters.json.items.length, 1);
    assert.equal(letters.json.items[0].source, 'webhook_delivery');
    assert.equal(letters.json.items[0].referenceId, dead.id);

    x.receiver.setBehavior({ status: 200 });
    const replay = await c.post(`/businesses/${x.s.businessId}/dead-letters/${letters.json.items[0].id}/replay`);
    assert.equal(replay.status, 200, replay.text);
    await settle(x.t);
    assert.equal(x.receiver.received.length, 5);
    assert.equal(x.receiver.received[4].json.id, x.receiver.received[0].json.id, 'the replay keeps the original event id');
    assert.equal(x.receiver.received[4].duplicate, false, 'earlier attempts failed, so the receiver had not seen it');
    const rows = x.deliveries();
    assert.equal(rows.length, 2);
    assert.equal(rows[1].replay_of, dead.id);
    assert.equal(rows[1].status, 'delivered');
    const after = await c.get(`/businesses/${x.s.businessId}/dead-letters?status=open`);
    assert.equal(after.json.items.length, 0);
    const logs = await c.get(`/businesses/${x.s.businessId}/audit-logs`);
    assert.ok(logs.json.items.some((e) => e.action === 'webhook.delivery_replayed' && e.targetId === dead.id));
    assert.ok(logs.json.items.some((e) => e.action === 'deadletter.replayed'));
  } finally { await x.done(); }
});

test('replay is limited to finished deliveries on enabled endpoints, and works for delivered ones too', async () => {
  const x = await setup();
  try {
    const c = x.s.owner.client;
    await x.publish();
    const [first] = x.deliveries();
    x.receiver.setBehavior({ status: 500 });
    await x.publish('call.started', { order_id: 'ORD-10001', call_id: 'call_1', attempt: 1 });
    const inProgress = x.deliveries().find((d) => d.event_type === 'call.started');
    assert.equal(inProgress.status, 'retrying');
    assert.equal((await c.post(`/businesses/${x.s.businessId}/webhook-deliveries/${inProgress.id}/replay`)).status, 409);

    x.receiver.setBehavior({ status: 200 });
    const again = await c.post(`/businesses/${x.s.businessId}/webhook-deliveries/${first.id}/replay`);
    assert.equal(again.status, 201);
    await settle(x.t);
    assert.equal(x.receiver.received.filter((r) => r.json.id === first.event_id).length, 2);
    assert.equal(x.receiver.received.at(-1).duplicate, true, 'a receiver that de-duplicates by event id can see this is a repeat');

    await c.patch(`/businesses/${x.s.businessId}/webhook-endpoints/${x.endpoint.id}`, { status: 'disabled' });
    assert.equal((await c.post(`/businesses/${x.s.businessId}/webhook-deliveries/${first.id}/replay`)).status, 409);
    assert.equal((await c.post(`/businesses/${x.s.businessId}/webhook-deliveries/00000000-0000-4000-8000-000000000000/replay`)).status, 404);
  } finally { await x.done(); }
});

test('an endpoint that answers 410 Gone is disabled and its delivery is dead-lettered', async () => {
  const x = await setup();
  try {
    x.receiver.setBehavior({ status: 410 });
    await x.publish();
    const [d] = x.deliveries();
    assert.equal(d.status, 'dead');
    const ep = x.t.app.core.db.table('webhook_endpoints').find(() => true)[0];
    assert.equal(ep.status, 'disabled');
    assert.equal(ep.paused_reason, 'endpoint_gone');
    await x.publish('call.started', { order_id: 'ORD-1', call_id: 'c', attempt: 1 });
    assert.equal(x.receiver.received.length, 1, 'a disabled endpoint receives nothing more');
  } finally { await x.done(); }
});

test('a slow endpoint times out, the timeout is recorded, and the retry succeeds', async () => {
  const x = await setup({ env: { WEBHOOK_TIMEOUT_MS: '300' } });
  try {
    x.receiver.setBehavior((call) => (call === 1 ? { status: 200, delayMs: 900 } : { status: 200 }));
    await x.publish();
    let [d] = x.deliveries();
    assert.equal(d.status, 'retrying');
    await x.step(1000);
    [d] = x.deliveries();
    assert.equal(d.status, 'delivered');
    const detail = await x.s.owner.client.get(`/businesses/${x.s.businessId}/webhook-deliveries/${d.id}`);
    assert.deepEqual(detail.json.attempts.map((a) => a.outcome), ['timeout', 'success']);
  } finally { await x.done(); }
});

test('a connection error is recorded without leaking internals and retried', async () => {
  const x = await setup();
  try {
    await x.receiver.close();
    await x.publish();
    const [d] = x.deliveries();
    assert.equal(d.status, 'retrying');
    const detail = await x.s.owner.client.get(`/businesses/${x.s.businessId}/webhook-deliveries/${d.id}`);
    assert.equal(detail.json.attempts[0].outcome, 'network_error');
    assert.match(detail.json.attempts[0].error, /ECONNREFUSED/);
  } finally { await x.t.close(); }
});

test('rotating the signing secret signs with both secrets during the grace period, then only the new one', async () => {
  const x = await setup();
  try {
    const c = x.s.owner.client;
    const rotated = await c.post(`/businesses/${x.s.businessId}/webhook-endpoints/${x.endpoint.id}/rotate-secret`, { graceHours: 1 });
    assert.equal(rotated.status, 201);
    assert.notEqual(rotated.json.signingSecret, x.signingSecret);
    await x.publish();
    const both = parseSignatureHeader(x.receiver.received[0].headers['x-vap-signature']);
    assert.equal(both.signatures.length, 2);
    for (const secret of [x.signingSecret, rotated.json.signingSecret]) {
      assert.equal(verifySignatureHeader({ header: x.receiver.received[0].headers['x-vap-signature'], secrets: [secret], body: x.receiver.received[0].body, nowMs: x.t.clock.nowMs() }).valid, true);
    }
    x.t.clock.advance(61 * 60_000);
    await x.publish('call.started', { order_id: 'ORD-1', call_id: 'c', attempt: 1 });
    const only = parseSignatureHeader(x.receiver.received[1].headers['x-vap-signature']);
    assert.equal(only.signatures.length, 1);
    assert.equal(verifySignatureHeader({ header: x.receiver.received[1].headers['x-vap-signature'], secrets: [x.signingSecret], body: x.receiver.received[1].body, nowMs: x.t.clock.nowMs() }).valid, false);
    assert.equal(verifySignatureHeader({ header: x.receiver.received[1].headers['x-vap-signature'], secrets: [rotated.json.signingSecret], body: x.receiver.received[1].body, nowMs: x.t.clock.nowMs() }).valid, true);
  } finally { await x.done(); }
});

test('the signing secret is stored sealed and is never returned after creation', async () => {
  const x = await setup();
  try {
    const stored = JSON.stringify(x.t.app.core.db.table('webhook_endpoints').find(() => true));
    assert.ok(!stored.includes(x.signingSecret));
    const list = await x.s.owner.client.get(`/businesses/${x.s.businessId}/webhook-endpoints`);
    assert.ok(!list.text.includes(x.signingSecret));
    assert.equal(list.json.items[0].signingHint, `...${x.signingSecret.slice(-4)}`);
    const logs = await x.s.owner.client.get(`/businesses/${x.s.businessId}/audit-logs`);
    assert.ok(!logs.text.includes(x.signingSecret));
  } finally { await x.done(); }
});

test('deliveries never connect to private addresses when local targets are not allowed (SSRF guard at connect time)', async () => {
  const t = await startTestApp({ env: { ...fastWebhooks, ALLOW_INSECURE_WEBHOOK_URLS: 'false', ALLOW_PRIVATE_WEBHOOK_TARGETS: 'false' } });
  try {
    const s = await setupIntegration(t);
    let lookups = 0;
    // A public-looking name that resolves to a private address (DNS rebinding).
    t.app.core.webhookLookup = (host, options, cb) => { lookups += 1; return options?.all ? cb(null, [{ address: '10.0.0.5', family: 4 }]) : cb(null, '10.0.0.5', 4); };
    const ep = await s.owner.client.post(`/businesses/${s.businessId}/webhook-endpoints`, { websiteId: s.websiteId, environment: 'test', url: 'https://hook.shop.example/vap' });
    assert.equal(ep.status, 201);
    await t.services.integrations.publish({ businessId: s.businessId, environment: 'test', type: 'call.started', data: { order_id: 'ORD-1', call_id: 'c', attempt: 1 } });
    await settle(t);
    assert.ok(lookups >= 1);
    const d = t.app.core.db.table('webhook_deliveries').find(() => true)[0];
    assert.equal(d.status, 'retrying');
    const detail = await s.owner.client.get(`/businesses/${s.businessId}/webhook-deliveries/${d.id}`);
    assert.equal(detail.json.attempts[0].outcome, 'blocked');
  } finally { await t.close(); }
});

test('a failing endpoint opens a circuit breaker; attempts wait without using up retries, then resume', async () => {
  const x = await setup({ env: { WEBHOOK_CIRCUIT_THRESHOLD: '2', WEBHOOK_CIRCUIT_OPEN_MS: '60000', WEBHOOK_MAX_ATTEMPTS: '6' } });
  try {
    x.receiver.setBehavior({ status: 500 });
    await x.publish();
    await x.step(1000);
    assert.equal(x.receiver.received.length, 2);
    const ep = (await x.s.owner.client.get(`/businesses/${x.s.businessId}/webhook-endpoints`)).json.items[0];
    assert.ok(ep.circuitOpenUntil, 'the breaker is open after two failures');
    await x.step(2000);
    await x.step(10_000);
    assert.equal(x.receiver.received.length, 2, 'no request while the breaker is open');
    assert.equal(x.deliveries()[0].attempt_count, 2, 'waiting did not consume attempts');

    x.receiver.setBehavior({ status: 200 });
    await x.step(61_000);
    assert.equal(x.receiver.received.length, 3);
    assert.equal(x.deliveries()[0].status, 'delivered');
    const after = (await x.s.owner.client.get(`/businesses/${x.s.businessId}/webhook-endpoints`)).json.items[0];
    assert.equal(after.circuitOpenUntil, null);
    assert.equal(after.consecutiveFailures, 0);
  } finally { await x.done(); }
});

test('a paused endpoint holds its deliveries until it is resumed', async () => {
  const x = await setup();
  try {
    const c = x.s.owner.client;
    await c.patch(`/businesses/${x.s.businessId}/webhook-endpoints/${x.endpoint.id}`, { status: 'paused' });
    await x.publish();
    await x.step(120_000);
    assert.equal(x.receiver.received.length, 0);
    assert.equal(x.deliveries()[0].status, 'pending');
    await c.patch(`/businesses/${x.s.businessId}/webhook-endpoints/${x.endpoint.id}`, { status: 'active' });
    await x.step(61_000);
    assert.equal(x.receiver.received.length, 1);
    assert.equal(x.deliveries()[0].status, 'delivered');
  } finally { await x.done(); }
});

test('disabling an endpoint cancels its waiting deliveries', async () => {
  const x = await setup();
  try {
    x.receiver.setBehavior({ status: 500 });
    await x.publish();
    assert.equal(x.deliveries()[0].status, 'retrying');
    await x.s.owner.client.patch(`/businesses/${x.s.businessId}/webhook-endpoints/${x.endpoint.id}`, { status: 'disabled' });
    assert.equal(x.deliveries()[0].status, 'cancelled');
    await x.step(60_000);
    assert.equal(x.receiver.received.length, 1);
  } finally { await x.done(); }
});

test('the test sender returns the result at once, never retries, and does not affect endpoint health or dead letters', async () => {
  const x = await setup();
  try {
    const c = x.s.owner.client;
    const ok = await c.post(`/businesses/${x.s.businessId}/webhook-endpoints/${x.endpoint.id}/test`, {});
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.delivery.status, 'delivered');
    assert.equal(ok.json.delivery.isTest, true);
    assert.equal(ok.json.attempts[0].statusCode, 200);
    assert.equal(x.receiver.received[0].json.type, 'integration.test');
    assert.equal(x.receiver.received[0].json.test, true);
    assert.equal(x.receiver.received[0].signatureValid, true);

    const sample = await c.post(`/businesses/${x.s.businessId}/webhook-endpoints/${x.endpoint.id}/test`, { eventType: 'call.completed' });
    assert.equal(sample.json.delivery.status, 'delivered');
    assert.equal(x.receiver.received[1].json.data.provider_outcome, 'answered');

    x.receiver.setBehavior({ status: 500 });
    const failed = await c.post(`/businesses/${x.s.businessId}/webhook-endpoints/${x.endpoint.id}/test`, {});
    assert.equal(failed.status, 200);
    assert.equal(failed.json.delivery.status, 'dead');
    assert.equal(failed.json.attempts[0].statusCode, 500);
    await x.step(120_000);
    assert.equal(x.receiver.received.length, 3, 'no retry for a test');
    assert.equal((await c.get(`/businesses/${x.s.businessId}/dead-letters`)).json.items.length, 0);
    assert.equal((await c.get(`/businesses/${x.s.businessId}/webhook-endpoints`)).json.items[0].consecutiveFailures, 0);
    assert.equal((await c.post(`/businesses/${x.s.businessId}/webhook-endpoints/${x.endpoint.id}/test`, { eventType: 'order.exploded' })).status, 422);
  } finally { await x.done(); }
});

test('the platform changes an order and tells the website exactly once, through the outbox', async () => {
  const x = await setup();
  try {
    const api = integrationApi(x.t, x.s.apiKey);
    const created = await api.post('/orders', sampleOrder());
    const orderId = created.json.order.id;
    const b = x.s.businessId;
    await x.t.services.orders.transition({ businessId: b, orderId, actor: 'platform', trigger: 'confirmation_workflow_started', correlationId: 'cor_demo_1234' });
    await settle(x.t);
    assert.equal(x.receiver.received.length, 0, 'moving to confirmation pending is internal');

    await x.t.services.orders.transition({ businessId: b, orderId, actor: 'customer_ivr', trigger: 'dtmf_1', correlationId: 'cor_demo_1234' });
    await settle(x.t);
    assert.equal(x.receiver.received.length, 1);
    assert.equal(x.receiver.received[0].json.type, 'order.confirmed');
    assert.equal(x.receiver.received[0].json.data.order_id, 'ORD-10001');
    assert.equal(x.receiver.received[0].json.data.confirmed_by, 'customer_keypad');
    assert.equal(x.receiver.received[0].json.correlation_id, 'cor_demo_1234');

    // a change that is not allowed produces neither a state change nor an event
    await assert.rejects(() => x.t.services.orders.transition({ businessId: b, orderId, actor: 'customer_ivr', trigger: 'dtmf_1' }), (e) => e.code === 'CONFLICT');
    await settle(x.t);
    assert.equal(x.receiver.received.length, 1);

    // cancellation requested by the customer is reported as a request, and the order is not cancelled
    await x.t.services.orders.transition({ businessId: b, orderId, actor: 'agent', trigger: 'agent_recorded_cancellation_request' });
    await settle(x.t);
    assert.equal(x.receiver.received[1].json.type, 'order.cancellation_requested');
    assert.match(x.receiver.received[1].json.data.note, /not cancelled until you decide/);
    assert.equal((await api.get('/orders/ORD-10001')).json.order.status, 'CANCELLATION_REQUESTED');
    assert.equal(x.deliveries().length, 2);
  } finally { await x.done(); }
});

test('the outbox is atomic: a rolled-back change leaves no event, and relaying twice sends one delivery', async () => {
  const x = await setup();
  try {
    const db = x.t.app.core.db;
    const before = db.table('outbox_events').count(() => true);
    await assert.rejects(() => db.transaction(async () => {
      x.t.services.outbox.enqueue({ businessId: x.s.businessId, environment: 'test', type: 'call.started', data: { order_id: 'ORD-1' } });
      throw new Error('the domain change failed');
    }), /domain change failed/);
    assert.equal(db.table('outbox_events').count(() => true), before, 'nothing was written');

    await x.t.services.integrations.publish({ businessId: x.s.businessId, environment: 'test', type: 'call.started', data: { order_id: 'ORD-1', call_id: 'c', attempt: 1 } });
    await Promise.all([x.t.services.outbox.relay(), x.t.services.outbox.relay(), x.t.services.outbox.relay()]);
    await settle(x.t);
    assert.equal(x.deliveries().length, 1);
    assert.equal(x.receiver.received.length, 1);
    // forcing a published event back to pending (a relay that crashed before marking it) still creates no duplicate
    const row = db.table('outbox_events').find((r) => r.event_type === 'call.started')[0];
    await db.transaction(async () => { db.table('outbox_events').update(row.id, { status: 'pending' }); });
    await settle(x.t);
    assert.equal(x.deliveries().length, 1);
    assert.equal(x.receiver.received.length, 1);
  } finally { await x.done(); }
});

test('the sweeper re-triggers a delivery whose queue job was lost and releases an attempt interrupted mid-flight', async () => {
  const x = await setup();
  try {
    const { webhooks, outbox } = x.t.services;
    const db = x.t.app.core.db;
    // The delivery row is committed but its job is never queued (the process stopped between commit and enqueue).
    await db.transaction(async () => { const row = outbox.enqueue({ businessId: x.s.businessId, environment: 'test', type: 'call.started', data: { order_id: 'ORD-1', call_id: 'c', attempt: 1 } }); webhooks.fanOut(row); });
    await x.t.app.core.queue.idle();
    assert.equal(x.receiver.received.length, 0);
    assert.equal(x.deliveries()[0].status, 'pending');
    x.t.clock.advance(20_000);
    await webhooks.sweep();
    await settle(x.t);
    assert.equal(x.receiver.received.length, 1);
    assert.equal(x.deliveries()[0].status, 'delivered');

    // An attempt was claimed (status sending) and the worker died.
    const [d] = x.deliveries();
    await db.transaction(async () => { db.table('webhook_deliveries').update(d.id, { status: 'sending', attempt_count: 1, last_attempt_at: x.t.clock.now().toISOString(), delivered_at: null }); });
    x.t.clock.advance(60_000);
    await webhooks.sweep();
    await settle(x.t);
    const recovered = x.deliveries()[0];
    assert.equal(recovered.status, 'delivered', 'the interrupted attempt was released and retried');
    assert.equal(recovered.attempt_count, 2);
  } finally { await x.done(); }
});

test('when workers run in a separate process the API records events and the worker delivers them', async () => {
  const x = await setup({ env: { RUN_WORKERS_IN_API: 'false' } });
  try {
    await x.publish();
    assert.equal(x.receiver.received.length, 0, 'the API process does not deliver');
    assert.equal(x.deliveries()[0].status, 'pending');
    assert.equal(x.t.app.core.db.table('outbox_events').find(() => true)[0].status, 'published', 'the relay and fan-out already ran');
    await x.t.app.startWorkers();
    await settle(x.t);
    assert.equal(x.receiver.received.length, 1);
    assert.equal(x.deliveries()[0].status, 'delivered');
  } finally { await x.done(); }
});

test('the delivery log filters and pages, and the integration health summary follows what happens', async () => {
  const x = await setup();
  try {
    const c = x.s.owner.client;
    const b = x.s.businessId;
    let health = (await c.get(`/businesses/${b}/integrations/health`)).json;
    assert.equal(health.checks.find((k) => k.id === 'endpoints').status, 'ok');

    for (let i = 0; i < 5; i += 1) await x.publish('call.started', { order_id: `ORD-${i}`, call_id: `c${i}`, attempt: 1 });
    health = (await c.get(`/businesses/${b}/integrations/health`)).json;
    assert.equal(health.status, 'healthy');
    assert.equal(health.checks.find((k) => k.id === 'deliveries').status, 'ok');

    const page = await c.get(`/businesses/${b}/webhook-deliveries?limit=3`);
    assert.equal(page.json.items.length, 3);
    const rest = await c.get(`/businesses/${b}/webhook-deliveries?limit=3&cursor=${page.json.nextCursor}`);
    assert.equal(rest.json.items.length, 2);
    assert.equal((await c.get(`/businesses/${b}/webhook-deliveries?status=delivered&eventType=call.started`)).json.items.length, 5);
    assert.equal((await c.get(`/businesses/${b}/webhook-deliveries?status=dead`)).json.items.length, 0);
    assert.equal(page.json.summary.delivered, 5);

    x.receiver.setBehavior({ status: 500 });
    await x.publish('call.failed', { order_id: 'ORD-9', call_id: 'c9', provider_outcome: 'no_answer', will_retry: true });
    await x.step(1000);
    await x.step(2000);
    health = (await c.get(`/businesses/${b}/integrations/health`)).json;
    assert.equal(health.status, 'failing');
    assert.equal(health.failingEndpoints.length, 1);
    assert.equal(health.checks.find((k) => k.id === 'endpoints').status, 'fail');
    await x.step(4000);
    health = (await c.get(`/businesses/${b}/integrations/health`)).json;
    assert.equal(health.openDeadLetters, 1);
    assert.equal(health.checks.find((k) => k.id === 'deadletters').status, 'warn');
  } finally { await x.done(); }
});
