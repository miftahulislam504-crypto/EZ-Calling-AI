import test from 'node:test';
import assert from 'node:assert/strict';
import { setupConnectors, settle, startConnectorApp } from '../helpers/connector-fixtures.mjs';
import { createReceiver } from '../../infrastructure/scripts/phase2/webhook-receiver.mjs';

const CONFIRMED = { order_id: 'ORD-10001', confirmed_by: 'customer', confirmed_at: '2026-12-15T10:00:00Z' };
const deliveriesOf = (t) => t.app.core.db.table('connector_deliveries').find(() => true).sort((a, b) => a.created_at.localeCompare(b.created_at));

async function setup({ env = {}, profile = 'erp_generic', outbound = {} } = {}) {
  const t = await startConnectorApp(env);
  const s = await setupConnectors(t);
  const receiver = createReceiver({ nowMs: () => t.clock.nowMs() });
  const { url } = await receiver.start();
  const made = await s.create({ name: 'Back office', profile, outbound: { enabled: true, url, auth: 'bearer', credential: 'tok_secret_abcd', ...outbound } });
  receiver.setSecrets([made.secret]);
  const publish = async (type, data = CONFIRMED) => { await t.services.integrations.publish({ businessId: s.businessId, environment: 'test', type, data }); await settle(t); };
  const step = async (ms) => { t.clock.advance(ms); await settle(t); };
  const done = async () => { await receiver.close(); await t.close(); };
  return { t, s, receiver, connector: made.connector, secret: made.secret, publish, step, done };
}

test('a platform event is sent to the connected system with the body the rule describes, signed, authenticated and logged', async () => {
  const x = await setup();
  try {
    await x.publish('order.confirmed');
    assert.equal(x.receiver.received.length, 1);
    const r = x.receiver.received[0];
    assert.equal(r.signatureValid, true);
    assert.equal(r.headers.authorization, 'Bearer tok_secret_abcd');
    assert.equal(r.headers['x-vap-event-type'], 'order.confirmed');
    assert.ok(r.headers['idempotency-key']);
    assert.deepEqual(r.json, { order_id: 'ORD-10001', status: 'confirmed', confirmed_by: 'customer', confirmed_at: '2026-12-15T10:00:00Z', source: 'EZ Calling AI' });
    const [d] = deliveriesOf(x.t);
    assert.equal(d.status, 'delivered'); assert.equal(d.attempt_count, 1); assert.equal(d.last_status_code, 200); assert.equal(d.rule_id, 'confirmed');
    assert.equal(JSON.stringify(d).includes('ORD-10001'), false, 'the log keeps no copy of the body');
    const list = await x.s.owner.client.get(`${x.s.base}/connector-deliveries?connectorId=${x.connector.id}`);
    assert.equal(list.json.items.length, 1); assert.equal(list.json.items[0].status, 'delivered');
    const shown = await x.s.owner.client.get(`${x.s.base}/connectors/${x.connector.id}`);
    assert.equal(shown.json.connector.outbound.credentialHint, '...abcd'); assert.equal(JSON.stringify(shown.json).includes('tok_secret_abcd'), false);
    assert.equal(shown.json.connector.activity.sent, 1);
  } finally { await x.done(); }
});

test('only events a rule listens for are sent, and a condition on the event data narrows it further', async () => {
  const x = await setup();
  try {
    await x.publish('workflow.completed', { workflow_id: 'wf_1' });
    assert.equal(x.receiver.received.length, 0);
    const rules = [{ id: 'big-failures', name: 'Failed calls for one order', events: ['call.failed'], when: { key: 'order_id', equals: 'ORD-77' }, body: { order: '{{data.order_id}}', type: '{{event.type}}', retry: '{{data.will_retry}}' } }];
    assert.equal((await x.s.owner.client.patch(`${x.s.base}/connectors/${x.connector.id}`, { outbound: { rules } })).status, 200);
    await x.publish('call.failed', { order_id: 'ORD-1', call_id: 'c1', will_retry: true });
    assert.equal(x.receiver.received.length, 0, 'the condition did not hold');
    await x.publish('call.failed', { order_id: 'ORD-77', call_id: 'c2', will_retry: true });
    assert.equal(x.receiver.received.length, 1);
    assert.deepEqual(x.receiver.received[0].json, { order: 'ORD-77', type: 'call.failed', retry: true }, 'a lone placeholder keeps the type of its value');
  } finally { await x.done(); }
});

test('a failing destination is retried with growing delays and the same idempotency key, then delivered', async () => {
  const x = await setup();
  try {
    x.receiver.setBehavior((call) => ({ status: call <= 2 ? 500 : 200 }));
    await x.publish('order.confirmed');
    let [d] = deliveriesOf(x.t);
    assert.equal(d.status, 'retrying'); assert.equal(d.attempt_count, 1); assert.equal(d.last_status_code, 500);
    await x.step(1000); [d] = deliveriesOf(x.t); assert.equal(d.status, 'retrying'); assert.equal(d.attempt_count, 2);
    await x.step(1000); [d] = deliveriesOf(x.t); assert.equal(d.attempt_count, 2, 'the second delay is longer than the first');
    await x.step(1000); [d] = deliveriesOf(x.t);
    assert.equal(d.status, 'delivered'); assert.equal(d.attempt_count, 3);
    assert.equal(new Set(x.receiver.received.map((r) => r.headers['idempotency-key'])).size, 1);
    assert.equal(deliveriesOf(x.t).length, 1);
  } finally { await x.done(); }
});

test('a delivery that keeps failing stops as dead, and a person can send it again', async () => {
  const x = await setup();
  try {
    x.receiver.setBehavior(() => ({ status: 503 }));
    await x.publish('order.confirmed');
    for (let i = 0; i < 6; i += 1) await x.step(10_000);
    let [d] = deliveriesOf(x.t);
    assert.equal(d.status, 'dead'); assert.equal(d.attempt_count, 4); assert.match(d.last_error, /503/);
    x.receiver.setBehavior(() => ({ status: 200 }));
    const retry = await x.s.owner.client.post(`${x.s.base}/connector-deliveries/${d.id}/retry`, {});
    assert.equal(retry.status, 200, retry.text); await settle(x.t);
    [d] = deliveriesOf(x.t); assert.equal(d.status, 'delivered');
    assert.equal((await x.s.owner.client.post(`${x.s.base}/connector-deliveries/${d.id}/retry`, {})).status, 409, 'a delivered one cannot be sent again');
    assert.ok(x.t.app.core.db.table('audit_logs').find((a) => a.action === 'connector_delivery.retried').length === 1);
  } finally { await x.done(); }
});

test('repeated failures open the circuit; sending resumes once it closes', async () => {
  const x = await setup({ env: { WEBHOOK_CIRCUIT_THRESHOLD: '2', WEBHOOK_CIRCUIT_OPEN_MS: '60000' } });
  try {
    x.receiver.setBehavior(() => ({ status: 500 }));
    await x.publish('order.confirmed', { ...CONFIRMED, order_id: 'ORD-A' });
    await x.step(1000);
    const open = await x.s.owner.client.get(`${x.s.base}/connectors/${x.connector.id}`);
    assert.ok(open.json.connector.outbound.circuitOpenUntil, 'the circuit is open');
    const before = x.receiver.received.length;
    x.receiver.setBehavior(() => ({ status: 200 }));
    await x.publish('order.confirmed', { ...CONFIRMED, order_id: 'ORD-B' });
    assert.equal(x.receiver.received.length, before, 'nothing is sent while the circuit is open');
    await x.step(61_000); await x.step(5000);
    assert.ok(x.receiver.received.some((r) => r.json?.order_id === 'ORD-B'), 'the waiting delivery goes out after the circuit closes');
    assert.equal(deliveriesOf(x.t).find((d) => d.last_status_code === 200)?.status, 'delivered');
  } finally { await x.done(); }
});

test('a test send reports the answer at once, never retries, and works while sending is switched off', async () => {
  const x = await setup({ outbound: { enabled: false } });
  try {
    const ok = await x.s.owner.client.post(`${x.s.base}/connectors/${x.connector.id}/test-send`, { eventType: 'order.confirmed' });
    assert.equal(ok.status, 200, ok.text); assert.equal(ok.json.delivery.status, 'delivered'); assert.equal(ok.json.delivery.isTest, true);
    assert.equal(x.receiver.received[0].json.status, 'confirmed');
    x.receiver.setBehavior(() => ({ status: 500 }));
    const bad = await x.s.owner.client.post(`${x.s.base}/connectors/${x.connector.id}/test-send`, { eventType: 'order.confirmed' });
    assert.equal(bad.json.delivery.status, 'dead'); assert.equal(bad.json.delivery.lastStatusCode, 500); assert.equal(bad.json.delivery.attemptCount, 1);
    const none = await x.s.owner.client.post(`${x.s.base}/connectors/${x.connector.id}/test-send`, { eventType: 'workflow.completed' });
    assert.equal(none.status, 409, 'no rule listens to that event');
    const live = await x.s.owner.client.get(`${x.s.base}/connectors/${x.connector.id}`);
    assert.equal(live.json.connector.outbound.consecutiveFailures, 0, 'a test does not count toward the circuit breaker');
    await x.publish('order.confirmed');
    assert.equal(deliveriesOf(x.t).filter((d) => !d.is_test).length, 0, 'sending is still off for real events');
  } finally { await x.done(); }
});

test('pausing stops new deliveries; archiving cancels the waiting ones; the team chat profile sends a plain text notice', async () => {
  const x = await setup({ profile: 'team_chat', outbound: { auth: 'none', credential: undefined } });
  try {
    await x.publish('call.failed', { order_id: 'ORD-5', call_id: 'c5', will_retry: false });
    assert.deepEqual(x.receiver.received[0].json, { text: 'EZ Calling AI: call.failed for order ORD-5' });
    await x.s.owner.client.patch(`${x.s.base}/connectors/${x.connector.id}`, { status: 'paused' });
    await x.publish('call.failed', { order_id: 'ORD-6', call_id: 'c6', will_retry: false });
    assert.equal(x.receiver.received.length, 1, 'a paused connector sends nothing new');
    await x.s.owner.client.patch(`${x.s.base}/connectors/${x.connector.id}`, { status: 'active' });
    x.receiver.setBehavior(() => ({ status: 500 }));
    await x.publish('call.failed', { order_id: 'ORD-7', call_id: 'c7', will_retry: false });
    assert.equal(deliveriesOf(x.t).at(-1).status, 'retrying');
    assert.equal((await x.s.owner.client.delete(`${x.s.base}/connectors/${x.connector.id}`)).status, 200);
    assert.equal(deliveriesOf(x.t).at(-1).status, 'cancelled');
    await x.step(60_000); assert.equal(x.receiver.received.length, 2, 'nothing more is sent after archiving');
  } finally { await x.done(); }
});

test('a rule removed while its delivery waits to retry stops that delivery with the reason; a placeholder outside event. and data. is refused when saving', async () => {
  const x = await setup();
  try {
    x.receiver.setBehavior(() => ({ status: 500 }));
    await x.publish('order.confirmed');
    assert.equal(deliveriesOf(x.t)[0].status, 'retrying');
    const kept = [{ id: 'other', events: ['order.confirmed'], body: { a: '{{data.order_id}}' } }];
    assert.equal((await x.s.owner.client.patch(`${x.s.base}/connectors/${x.connector.id}`, { outbound: { rules: kept } })).status, 200);
    await x.step(1000);
    const [d] = deliveriesOf(x.t);
    assert.equal(d.status, 'dead'); assert.match(d.last_error, /rule that created this delivery was removed/);
    assert.equal(x.receiver.received.length, 1, 'no second request went out');
    const bad = await x.s.owner.client.patch(`${x.s.base}/connectors/${x.connector.id}`, { outbound: { rules: [{ id: 'bad', events: ['order.confirmed'], body: { a: '{{secret.token}}' } }] } });
    assert.equal(bad.status, 422); assert.ok(bad.json.error.details.some((e) => /must start with event\. or data\./.test(e.message)));
  } finally { await x.done(); }
});
