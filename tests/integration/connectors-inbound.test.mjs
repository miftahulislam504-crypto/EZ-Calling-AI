import test from 'node:test';
import assert from 'node:assert/strict';
import { sendInbound, setupConnectors, sign, startConnectorApp, wooDelivery, wooSample, settle } from '../helpers/connector-fixtures.mjs';
import { buildSignatureHeader } from '../../packages/security/src/index.mjs';

const ordersOf = (t, businessId) => t.app.core.db.table('orders').find((o) => o.business_id === businessId);
const requestsOf = (t, businessId) => t.app.core.db.table('connector_requests').find((r) => r.business_id === businessId).sort((a, b) => a.received_at.localeCompare(b.received_at));
const eventsOf = (t, businessId) => t.app.core.db.table('external_events').find((e) => e.business_id === businessId);

test('the catalog lists the starter profiles, and every sample request maps cleanly through its own profile', async () => {
  const t = await startConnectorApp();
  try {
    const s = await setupConnectors(t);
    const cat = await s.owner.client.get(`${s.base}/connector-catalog`);
    assert.equal(cat.status, 200);
    const ids = cat.json.profiles.map((p) => p.id);
    for (const id of ['custom_json', 'woocommerce', 'shopify', 'crm_generic', 'erp_generic', 'payment_generic', 'shipping_generic', 'team_chat']) assert.ok(ids.includes(id), id);
    assert.equal(cat.json.profiles.find((p) => p.id === 'woocommerce').verified, false, 'a profile not run against a live system says so');
    for (const p of cat.json.profiles.filter((x) => x.samples.length)) {
      const { connector } = await s.create({ name: `Try ${p.id}`, profile: p.id });
      const r = await s.owner.client.post(`${s.base}/connectors/${connector.id}/test-mapping`, { headers: p.samples[0].headers, body: p.samples[0].body });
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.ok, true, `${p.id}: ${JSON.stringify(r.json.errors)}`);
      assert.ok(r.json.matched, p.id);
    }
  } finally { await t.close(); }
});

test('a signed WooCommerce order creates the order, the event log entry and the request log entry; a repeated delivery is recognised', async () => {
  const t = await startConnectorApp();
  try {
    const s = await setupConnectors(t);
    const { connector, secret } = await s.create({ name: 'Shop', profile: 'woocommerce' });
    assert.match(secret, /^whsec_/);
    assert.equal(connector.inboundPath, `/api/v1/connector-inbound/${connector.id}`);
    const d = wooDelivery(secret, wooSample(727), { delivery: 'delivery-1' });
    const first = await sendInbound(t, connector, { raw: d.raw, headers: d.headers });
    assert.equal(first.status, 202, first.text);
    assert.equal(first.json.status, 'processed'); assert.equal(first.json.event.type, 'order.created');
    const [order] = ordersOf(t, s.businessId);
    assert.equal(order.external_order_id, '727'); assert.equal(order.customer_name, 'Rahim Uddin'); assert.equal(order.total_minor, 120000);
    assert.equal(eventsOf(t, s.businessId).length, 1);
    const again = await sendInbound(t, connector, { raw: d.raw, headers: d.headers });
    assert.equal(again.status, 200); assert.equal(again.json.status, 'duplicate'); assert.equal(again.headers.get('idempotent-replayed'), 'true');
    assert.equal(ordersOf(t, s.businessId).length, 1); assert.equal(eventsOf(t, s.businessId).length, 1);
    assert.deepEqual(requestsOf(t, s.businessId).map((r) => r.status), ['processed', 'duplicate']);
    const list = await s.owner.client.get(`${s.base}/connector-requests?connectorId=${connector.id}`);
    assert.equal(list.json.items.length, 2);
    const mine = await s.owner.client.get(`${s.base}/connectors/${connector.id}`);
    assert.equal(mine.json.connector.activity.received, 2); assert.ok(mine.json.connector.lastReceivedAt);
    await settle(t);
  } finally { await t.close(); }
});

test('requests with a missing, wrong or tampered signature are refused and never reach the order data', async () => {
  const t = await startConnectorApp();
  try {
    const s = await setupConnectors(t);
    const { connector, secret } = await s.create({ name: 'Shop', profile: 'woocommerce' });
    const d = wooDelivery(secret, wooSample(1));
    const none = await sendInbound(t, connector, { raw: d.raw, headers: { 'x-wc-webhook-topic': 'order.created' } });
    assert.equal(none.status, 401);
    const wrong = await sendInbound(t, connector, { raw: d.raw, headers: { ...d.headers, 'x-wc-webhook-signature': sign.hmac('whsec_other', d.raw, 'base64') } });
    assert.equal(wrong.status, 401);
    const tampered = await sendInbound(t, connector, { raw: d.raw.replace('1200.00', '1.00'), headers: d.headers });
    assert.equal(tampered.status, 401);
    assert.equal(ordersOf(t, s.businessId).length, 0); assert.equal(eventsOf(t, s.businessId).length, 0);
    const rows = requestsOf(t, s.businessId);
    assert.deepEqual(rows.map((r) => r.status), ['rejected', 'rejected', 'rejected']);
    assert.ok(rows.every((r) => r.payload === null), 'a request that failed the signature check keeps no body');
    const unknown = await fetch(`${t.base}/api/v1/connector-inbound/${crypto.randomUUID()}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(unknown.status, 404);
  } finally { await t.close(); }
});

test('every authentication scheme works: shared header, bearer token, platform signature with its replay window', async () => {
  const t = await startConnectorApp();
  try {
    const s = await setupConnectors(t);
    const { connector, secret } = await s.create({ name: 'CRM', profile: 'crm_generic' });
    const body = { id: 'evt-1', event: 'callback_requested', contact: { name: 'Rahim', phone: '01711000001' } };
    assert.equal((await sendInbound(t, connector, { body })).status, 401);
    assert.equal((await sendInbound(t, connector, { body, headers: { 'x-webhook-token': 'nope' } })).status, 401);
    const ok = await sendInbound(t, connector, { body, headers: { 'x-webhook-token': secret } });
    assert.equal(ok.status, 202, ok.text);

    await s.owner.client.patch(`${s.base}/connectors/${connector.id}`, { auth: { scheme: 'bearer' } });
    assert.equal((await sendInbound(t, connector, { body: { ...body, id: 'evt-2' }, headers: { authorization: 'Bearer wrong' } })).status, 401);
    assert.equal((await sendInbound(t, connector, { body: { ...body, id: 'evt-2' }, headers: { authorization: `Bearer ${secret}` } })).status, 202);

    const switched = await s.owner.client.patch(`${s.base}/connectors/${connector.id}`, { auth: { scheme: 'platform_signature' } });
    assert.equal(switched.json.connector.auth.header, 'x-vap-signature', 'the platform scheme picks its own header when none is given');
    const raw = JSON.stringify({ ...body, id: 'evt-3' });
    const stamp = Math.floor(t.clock.nowMs() / 1000);
    assert.equal((await sendInbound(t, connector, { raw, headers: { 'x-vap-signature': buildSignatureHeader([secret], stamp, raw) } })).status, 202);
    const old = Math.floor(t.clock.nowMs() / 1000) - 3600;
    const raw4 = JSON.stringify({ ...body, id: 'evt-4' });
    assert.equal((await sendInbound(t, connector, { raw: raw4, headers: { 'x-vap-signature': buildSignatureHeader([secret], old, raw4) } })).status, 401, 'a signature older than the replay window is refused');
  } finally { await t.close(); }
});

test('rotating the secret keeps the old one working for the grace period only', async () => {
  const t = await startConnectorApp();
  try {
    const s = await setupConnectors(t);
    const { connector, secret } = await s.create({ name: 'Shop', profile: 'woocommerce' });
    const rotated = await s.owner.client.post(`${s.base}/connectors/${connector.id}/rotate-secret`, { graceHours: 2 });
    assert.equal(rotated.status, 200); const next = rotated.json.signingSecret; assert.notEqual(next, secret);
    assert.ok(rotated.json.connector.previousSecretExpiresAt);
    const a = wooDelivery(secret, wooSample(11)); assert.equal((await sendInbound(t, connector, { raw: a.raw, headers: a.headers })).status, 202, 'old secret inside the grace period');
    const b = wooDelivery(next, wooSample(12)); assert.equal((await sendInbound(t, connector, { raw: b.raw, headers: b.headers })).status, 202);
    t.clock.advance(3 * 3_600_000);
    const c = wooDelivery(secret, wooSample(13)); assert.equal((await sendInbound(t, connector, { raw: c.raw, headers: c.headers })).status, 401, 'old secret after the grace period');
    const pub = await s.owner.client.get(`${s.base}/connectors/${connector.id}`);
    assert.equal(JSON.stringify(pub.json).includes(next), false, 'the secret is never shown again');
  } finally { await t.close(); }
});

test('a request that cannot be mapped is recorded with the reasons, creates nothing, and can be replayed after the rules are fixed', async () => {
  const t = await startConnectorApp();
  try {
    const s = await setupConnectors(t);
    const { connector, secret } = await s.create({ name: 'Shop', profile: 'woocommerce' });
    const d = wooDelivery(secret, wooSample(50, { billing: { first_name: 'Rahim', last_name: 'Uddin' } }), { delivery: 'delivery-50' });
    const r = await sendInbound(t, connector, { raw: d.raw, headers: d.headers });
    assert.equal(r.status, 422, r.text);
    assert.ok(r.json.error.details.some((x) => /customer\.phone/.test(x.path)));
    assert.equal(ordersOf(t, s.businessId).length, 0);
    const row = requestsOf(t, s.businessId)[0];
    assert.equal(row.status, 'invalid'); assert.equal(row.reason, 'mapping_failed');
    // the rules are fixed: the phone number is in a custom field of this store
    const rules = structuredClone(connector.rules);
    const created = rules.find((x) => x.id === 'order-created');
    created.fields.find((f) => f.to === 'customer.phone').from = 'billing.phone'; created.fields.find((f) => f.to === 'customer.phone').default = '01711000009';
    assert.equal((await s.owner.client.patch(`${s.base}/connectors/${connector.id}`, { rules })).status, 200);
    const replay = await s.owner.client.post(`${s.base}/connector-requests/${row.id}/replay`, {});
    assert.equal(replay.status, 200, replay.text); assert.equal(replay.json.request.status, 'processed'); assert.equal(replay.json.request.replayCount, 1);
    assert.equal(ordersOf(t, s.businessId).length, 1);
    const again = await s.owner.client.post(`${s.base}/connector-requests/${row.id}/replay`, {});
    assert.equal(again.json.request.status, 'duplicate', 'replaying a request that already worked changes nothing');
    assert.equal(ordersOf(t, s.businessId).length, 1);
  } finally { await t.close(); }
});

test('unmatched requests and non-JSON pings are acknowledged and ignored; a paused connector asks the sender to retry; an archived one is gone', async () => {
  const t = await startConnectorApp();
  try {
    const s = await setupConnectors(t);
    const { connector, secret } = await s.create({ name: 'Shop', profile: 'woocommerce' });
    const other = wooDelivery(secret, { id: 5 }, { topic: 'coupon.created' });
    const ignored = await sendInbound(t, connector, { raw: other.raw, headers: other.headers });
    assert.equal(ignored.status, 200); assert.equal(ignored.json.status, 'ignored'); assert.equal(ignored.json.reason, 'no_matching_rule');
    const ping = 'webhook_id=12';
    const pinged = await sendInbound(t, connector, { raw: ping, contentType: 'application/x-www-form-urlencoded', headers: { 'x-wc-webhook-signature': sign.hmac(secret, ping, 'base64') } });
    assert.equal(pinged.status, 200, pinged.text); assert.equal(pinged.json.reason, 'not_json');
    const unsignedPing = await sendInbound(t, connector, { raw: ping, contentType: 'application/x-www-form-urlencoded' });
    assert.equal(unsignedPing.status, 401, 'a non-JSON request still has to be signed');
    await s.owner.client.patch(`${s.base}/connectors/${connector.id}`, { status: 'paused' });
    const d = wooDelivery(secret, wooSample(60));
    const paused = await sendInbound(t, connector, { raw: d.raw, headers: d.headers });
    assert.equal(paused.status, 503); assert.equal(paused.headers.get('retry-after'), '300');
    await s.owner.client.patch(`${s.base}/connectors/${connector.id}`, { status: 'active' });
    assert.equal((await sendInbound(t, connector, { raw: d.raw, headers: d.headers })).status, 202);
    assert.equal((await s.owner.client.delete(`${s.base}/connectors/${connector.id}`)).status, 200);
    assert.equal((await sendInbound(t, connector, { raw: d.raw, headers: d.headers })).status, 404);
  } finally { await t.close(); }
});

test('an ERP report moves an order created by the store connector; an update for an unknown order fails as retryable', async () => {
  const t = await startConnectorApp();
  try {
    const s = await setupConnectors(t);
    const woo = await s.create({ name: 'Shop', profile: 'woocommerce' });
    // an ERP updates orders the store created only when both belong to the same connected system (orders are unique per workspace and source)
    const erp = await s.create({ name: 'ERP', profile: 'erp_generic', websiteId: woo.connector.websiteId });
    const w = wooDelivery(woo.secret, wooSample(900)); assert.equal((await sendInbound(t, woo.connector, { raw: w.raw, headers: w.headers })).status, 202);
    const send = async (body) => { const raw = JSON.stringify(body); return sendInbound(t, erp.connector, { raw, signature: { 'x-signature': sign.hmac(erp.secret, raw) } }); };
    const early = await send({ id: 'erp-0', event: 'order_processing', order_no: 'NO-SUCH-ORDER' });
    assert.equal(early.status, 409, 'an update that arrives before its order is retryable'); assert.equal(early.json.error.details.retryable, true);
    assert.equal(requestsOf(t, s.businessId).find((r) => r.status === 'failed').reason, 'order_not_found');
    // the order lifecycle still rules: an order nobody confirmed does not jump to processing or shipped because a connected system says so
    assert.equal((await send({ id: 'erp-1', event: 'order_processing', order_no: '900' })).status, 202);
    assert.equal((await send({ id: 'erp-2', event: 'shipment_created', order_no: '900', tracking: { number: 'TRK-1', carrier: 'Courier X' } })).status, 202);
    assert.equal(ordersOf(t, s.businessId)[0].status, 'PENDING');
    // a cancellation is a transition the website actor may make from this state
    assert.equal((await send({ id: 'erp-3', event: 'order_cancelled', order_no: '900', reason: 'Out of stock' })).status, 202);
    assert.equal(ordersOf(t, s.businessId)[0].status, 'CANCELLED');
    assert.equal(requestsOf(t, s.businessId).filter((r) => r.connector_id === erp.connector.id && r.status === 'processed').length, 3);
    await settle(t);
  } finally { await t.close(); }
});

test('bad rules are refused with every problem listed; a private destination is refused outside local testing', async () => {
  const t = await startConnectorApp();
  try {
    const s = await setupConnectors(t);
    const bad = await s.owner.client.post(`${s.base}/connectors`, { environment: 'test', name: 'Bad', profile: 'custom_json', rules: [
      { id: 'a', event: 'order.created', fields: [{ to: 'order_id', from: 'id' }, { to: 'order_id', from: 'x' }] },
      { id: 'a', event: 'nonsense.event', fields: [{ to: 'x', from: 'y', transform: 'rot13' }] },
    ] });
    assert.equal(bad.status, 422);
    const text = JSON.stringify(bad.json.error.details);
    for (const needle of ['order.created needs customer.phone', 'order_id is filled twice', 'a is used twice', 'must be a platform event type', 'must be one of']) assert.ok(text.includes(needle), needle);
    const dup = await s.create({ name: 'Same', profile: 'custom_json' });
    assert.ok(dup.connector.id);
    const conflict = await s.owner.client.post(`${s.base}/connectors`, { environment: 'test', name: 'Same', profile: 'custom_json' });
    assert.equal(conflict.status, 409);
    const unknown = await s.owner.client.post(`${s.base}/connectors`, { environment: 'test', name: 'X', profile: 'no_such_profile' });
    assert.equal(unknown.status, 422);
  } finally { await t.close(); }
  const strict = await startConnectorApp({ ALLOW_PRIVATE_WEBHOOK_TARGETS: 'false', ALLOW_INSECURE_WEBHOOK_URLS: 'false' });
  try {
    const s = await setupConnectors(strict);
    const r = await s.owner.client.post(`${s.base}/connectors`, { environment: 'test', name: 'Out', profile: 'team_chat', outbound: { enabled: true, url: 'http://127.0.0.1:9/hook', auth: 'none' } });
    assert.equal(r.status, 422); assert.ok(r.json.error.details.some((d) => d.path === 'outbound.url'));
  } finally { await strict.close(); }
});
