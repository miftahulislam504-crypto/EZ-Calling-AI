import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { startTestApp } from '../helpers/test-app.mjs';
import { mfaOff, sampleOrder, setupIntegration } from '../helpers/integration-fixtures.mjs';
import { buildSignatureHeader as platformSign, verifySignatureHeader } from '../../packages/security/src/index.mjs';
import { AuthenticationError, Client, ConnectionError, NotFoundError, RateLimitError, ServerError, SignatureVerificationError, ValidationError, buildSignatureHeader, constructWebhookEvent, verifyWebhookSignature } from '../../sdks/node/src/index.mjs';

/** The Node.js SDK against the real integration API (R-SDK-1 to R-SDK-6). */
async function setup(requireSignedEvents = false) {
  const t = await startTestApp({ env: mfaOff });
  const s = await setupIntegration(t);
  if (requireSignedEvents) { const r = await s.owner.client.patch(`/businesses/${s.businessId}/websites/${s.websiteId}`, { requireSignedEvents: true }); assert.equal(r.status, 200, r.text); }
  const client = new Client({ apiKey: s.apiKey, baseUrl: t.base, signingSecret: requireSignedEvents ? s.signingSecret : undefined, now: () => t.clock.nowMs(), sleep: async () => {}, maxRetries: 0 });
  return { t, s, client, done: () => t.close() };
}

test('a client needs an API key and a base URL', () => {
  assert.throws(() => new Client({ baseUrl: 'http://x' }), /API key/);
  assert.throws(() => new Client({ apiKey: 'k' }), /base URL/);
});

test('health, create, read, update and cancel an order through the SDK', async () => {
  const { t, s, client, done } = await setup();
  try {
    const health = await client.integrations.health();
    assert.equal(health.status, 'ok'); assert.equal(health.apiVersion, 'v1'); assert.equal(health.environment, 'test');
    const created = await client.orders.create(sampleOrder());
    assert.equal(created.duplicate, false); assert.equal(created.order.orderId, 'ORD-10001'); assert.equal(created.order.status, 'PENDING');
    const read = await client.orders.get('ORD-10001');
    assert.equal(read.order.orderId, 'ORD-10001'); assert.match(read.order.customer.phone, /\*\*\*/, 'the phone comes back masked');
    const updated = await client.orders.update('ORD-10001', { total_amount: 1500 });
    assert.equal(updated.eventType, 'order.updated');
    const asked = await client.orders.cancel('ORD-10001', { reason: 'Customer asked', mode: 'requested' });
    assert.equal(asked.eventType, 'order.cancellation_requested');
    assert.equal(t.app.core.db.table('orders').find((o) => o.business_id === s.businessId).length, 1, 'one order, however many calls');
  } finally { await done(); }
});

test('a write repeated with the same idempotency key is not applied twice, and a regional language is accepted', async () => {
  const { t, s, client, done } = await setup();
  try {
    const first = await client.orders.create(sampleOrder({ order_id: 'ORD-20001', customer: { name: 'Karim', phone: '+8801712345679', language: 'syl' } }), { idempotencyKey: 'key-20001' });
    const again = await client.orders.create(sampleOrder({ order_id: 'ORD-20001', customer: { name: 'Karim', phone: '+8801712345679', language: 'syl' } }), { idempotencyKey: 'key-20001' });
    assert.equal(first.duplicate, false); assert.equal(again.duplicate, true);
    const rows = t.app.core.db.table('orders').find((o) => o.business_id === s.businessId && o.external_order_id === 'ORD-20001');
    assert.equal(rows.length, 1); assert.equal(rows[0].customer_language, 'syl');
    const sent = await client.events.send({ eventType: 'order.updated', data: { order_id: 'ORD-20001', status: 'processing' }, eventId: 'evt_sdk_1' });
    const sentAgain = await client.events.send({ eventType: 'order.updated', data: { order_id: 'ORD-20001', status: 'processing' }, eventId: 'evt_sdk_1' });
    assert.equal(sent.duplicate, false); assert.equal(sentAgain.duplicate, true);
  } finally { await done(); }
});

test('errors are typed and carry the status, the code, the field details and the correlation id', async () => {
  const { s, t, client, done } = await setup();
  try {
    await assert.rejects(() => client.orders.create(sampleOrder({ total_amount: 'x' })), (e) => { assert.ok(e instanceof ValidationError); assert.equal(e.status, 422); assert.equal(e.code, 'VALIDATION_FAILED'); assert.equal(e.details[0].path, 'total_amount'); assert.match(e.correlationId, /^cor_/); return true; });
    await assert.rejects(() => client.orders.get('NOPE'), NotFoundError);
    const bad = new Client({ apiKey: 'wrong', baseUrl: t.base, maxRetries: 0 });
    await assert.rejects(() => bad.integrations.health(), (e) => e instanceof AuthenticationError && e.status === 401);
  } finally { await done(); }
});

test('an order id with a slash or a hash is encoded in the path', async () => {
  const { client, done } = await setup();
  try {
    await client.orders.create(sampleOrder({ order_id: 'SHOP/2026#77' }));
    const read = await client.orders.get('SHOP/2026#77');
    assert.equal(read.order.orderId, 'SHOP/2026#77');
  } finally { await done(); }
});

test('when the website requires signed requests the SDK signs them, and without the secret they are refused', async () => {
  const { t, s, done } = await setup(true);
  try {
    const clock = () => t.clock.nowMs();
    const unsigned = new Client({ apiKey: s.apiKey, baseUrl: t.base, now: clock, maxRetries: 0 });
    await assert.rejects(() => unsigned.orders.create(sampleOrder()), (e) => e instanceof AuthenticationError && e.status === 401);
    const signed = new Client({ apiKey: s.apiKey, baseUrl: t.base, signingSecret: s.signingSecret, now: clock, maxRetries: 0 });
    const ok = await signed.orders.create(sampleOrder());
    assert.equal(ok.duplicate, false);
  } finally { await done(); }
});

/** A stub of the API that answers from a script, and records what it was sent. */
async function stub(script) {
  const seen = [];
  const server = createServer((req, res) => {
    const chunks = []; req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const n = seen.length; seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
      const step = script[Math.min(n, script.length - 1)];
      if (step === 'drop') { req.socket.destroy(); return; }
      res.writeHead(step.status, { 'content-type': 'application/json', ...(step.headers ?? {}) }); res.end(JSON.stringify(step.body ?? {}));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { seen, base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); }) };
}
const API_ERROR = (code, message, details) => ({ error: { code, message, ...(details ? { details } : {}), correlationId: 'cor_test' } });

test('server errors are retried with the same idempotency key and a fresh signature, and the delay follows Retry-After', async () => {
  const api = await stub([{ status: 503, body: API_ERROR('SERVICE_UNAVAILABLE', 'busy') }, { status: 429, headers: { 'retry-after': '2' }, body: API_ERROR('RATE_LIMITED', 'slow down', { retryAfterSeconds: 2 }) }, { status: 201, body: { id: 'x', duplicate: false } }]);
  try {
    const delays = []; let clock = 1_800_000_000_000;
    const client = new Client({ apiKey: 'k', baseUrl: api.base, signingSecret: 'whsec_test', maxRetries: 3, sleep: async (ms) => { delays.push(ms); clock += ms; }, random: () => 0.5, now: () => clock });
    const out = await client.orders.create(sampleOrder());
    assert.equal(out.id, 'x'); assert.equal(api.seen.length, 3);
    const keys = new Set(api.seen.map((r) => r.headers['idempotency-key']));
    assert.equal(keys.size, 1, 'one key for every attempt'); assert.match([...keys][0], /^sdk_/);
    assert.equal(delays[1], 2000, 'Retry-After wins over the backoff'); assert.ok(delays[0] >= 250 && delays[0] <= 500);
    for (const r of api.seen) assert.equal(verifySignatureHeader({ header: r.headers['x-vap-signature'], secrets: ['whsec_test'], body: r.body, nowMs: clock }).valid, true);
    assert.notEqual(api.seen[0].headers['x-vap-signature'], api.seen[2].headers['x-vap-signature'], 'each attempt is signed at its own time');
  } finally { await api.close(); }
});

test('the SDK gives up after the retries and raises the typed error', async () => {
  const api = await stub([{ status: 503, body: API_ERROR('SERVICE_UNAVAILABLE', 'busy') }]);
  try {
    const client = new Client({ apiKey: 'k', baseUrl: api.base, maxRetries: 2, sleep: async () => {} });
    await assert.rejects(() => client.integrations.health(), (e) => e instanceof ServerError && e.status === 503 && e.correlationId === 'cor_test');
    assert.equal(api.seen.length, 3, 'one try and two retries');
  } finally { await api.close(); }
});

test('a rate limit that persists raises RateLimitError with the wait', async () => {
  const api = await stub([{ status: 429, headers: { 'retry-after': '7' }, body: API_ERROR('RATE_LIMITED', 'slow', { retryAfterSeconds: 7 }) }]);
  try {
    const client = new Client({ apiKey: 'k', baseUrl: api.base, maxRetries: 0 });
    await assert.rejects(() => client.integrations.health(), (e) => e instanceof RateLimitError && e.retryAfterSeconds === 7);
  } finally { await api.close(); }
});

test('errors that a retry cannot fix are not retried', async () => {
  for (const status of [401, 403, 404, 409, 422]) {
    const api = await stub([{ status, body: API_ERROR('X', 'no') }]);
    try {
      const client = new Client({ apiKey: 'k', baseUrl: api.base, maxRetries: 3, sleep: async () => {} });
      await assert.rejects(() => client.orders.create(sampleOrder()));
      assert.equal(api.seen.length, 1, `status ${status} is final`);
    } finally { await api.close(); }
  }
});

test('a dropped connection is retried and then raises ConnectionError; a timeout is reported as one', async () => {
  const api = await stub(['drop', 'drop', { status: 200, body: { status: 'ok' } }]);
  try {
    const client = new Client({ apiKey: 'k', baseUrl: api.base, maxRetries: 3, sleep: async () => {} });
    assert.equal((await client.integrations.health()).status, 'ok'); assert.equal(api.seen.length, 3);
  } finally { await api.close(); }
  const dead = new Client({ apiKey: 'k', baseUrl: 'http://127.0.0.1:1', maxRetries: 1, sleep: async () => {} });
  await assert.rejects(() => dead.integrations.health(), (e) => e instanceof ConnectionError && e.code === 'connection');
  const slow = createServer(() => { /* never answers */ }); await new Promise((r) => slow.listen(0, '127.0.0.1', r));
  try {
    const client = new Client({ apiKey: 'k', baseUrl: `http://127.0.0.1:${slow.address().port}`, timeoutMs: 50, maxRetries: 0 });
    await assert.rejects(() => client.integrations.health(), (e) => e instanceof ConnectionError && e.code === 'timeout');
  } finally { slow.closeAllConnections?.(); await new Promise((r) => slow.close(r)); }
});

test('webhook signatures: valid, tampered, expired, rotated and read both ways with the platform', () => {
  const body = JSON.stringify({ event: 'call.completed', data: { order_id: 'ORD-1' } });
  const now = 1_800_000_000_000; const ts = Math.floor(now / 1000);
  const header = buildSignatureHeader('whsec_a', body, ts);
  assert.deepEqual(verifyWebhookSignature({ payload: body, header, secret: 'whsec_a', now }), { valid: true, timestamp: ts });
  assert.equal(verifyWebhookSignature({ payload: `${body} `, header, secret: 'whsec_a', now }).reason, 'no_matching_signature');
  assert.equal(verifyWebhookSignature({ payload: body, header, secret: 'whsec_a', now: now + 301_000 }).reason, 'timestamp_out_of_tolerance');
  assert.equal(verifyWebhookSignature({ payload: body, header: null, secret: 'whsec_a', now }).reason, 'missing_header');
  assert.equal(verifyWebhookSignature({ payload: body, header: 'garbage', secret: 'whsec_a', now }).reason, 'malformed');
  const rotated = platformSign(['whsec_new', 'whsec_old'], ts, body);
  assert.equal(verifyWebhookSignature({ payload: body, header: rotated, secret: 'whsec_old', now }).valid, true, 'the platform signs with both secrets while one is rotated out');
  assert.equal(verifyWebhookSignature({ payload: Buffer.from(body), header: platformSign(['whsec_a'], ts, body), secrets: ['whsec_x', 'whsec_a'], now }).valid, true, 'the platform header and the SDK agree, and a Buffer body works');
  assert.equal(verifySignatureHeader({ header, secrets: ['whsec_a'], body, nowMs: now }).valid, true, 'the platform accepts a header built by the SDK');
  assert.deepEqual(constructWebhookEvent({ payload: body, header, secret: 'whsec_a', now }), { event: 'call.completed', data: { order_id: 'ORD-1' } });
  assert.throws(() => constructWebhookEvent({ payload: body, header, secret: 'whsec_b', now }), SignatureVerificationError);
  assert.throws(() => verifyWebhookSignature({ payload: body, header, now }), /signing secret/);
});
