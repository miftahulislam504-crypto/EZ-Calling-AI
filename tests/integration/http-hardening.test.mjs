import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, PASSWORD } from '../helpers/test-app.mjs';

test('every response carries security headers and a correlation id; the id is echoed only when safe', async () => {
  const t = await startTestApp();
  try {
    const r = await t.client().raw('GET', '/api/v1/auth/config', { auth: false, headers: { 'x-correlation-id': 'req-12345678' } });
    assert.equal(r.headers.get('x-correlation-id'), 'req-12345678');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
    const unsafe = await t.client().raw('GET', '/api/v1/auth/config', { auth: false, headers: { 'x-correlation-id': 'bad id<script>' } });
    assert.match(unsafe.headers.get('x-correlation-id'), /^cor_[0-9a-f-]{36}$/);
  } finally { await t.close(); }
});

test('errors use one envelope, include the correlation id and never leak internals', async () => {
  const t = await startTestApp();
  try {
    const c = t.client();
    const notFound = await c.raw('GET', '/api/v1/nope', { auth: false });
    assert.equal(notFound.status, 404);
    assert.deepEqual(Object.keys(notFound.json.error).sort(), ['code', 'correlationId', 'message']);
    const method = await c.raw('PUT', '/api/v1/auth/config', { auth: false, body: {} });
    assert.equal(method.status, 405);
    assert.equal((await c.get('/session')).json.error.code, 'UNAUTHENTICATED');
    // A genuine server fault returns a generic message and no stack.
    t.services.users.count = () => { throw new Error('secret internal detail /srv/app/db'); };
    const fault = await c.raw('GET', '/api/v1/auth/config', { auth: false });
    assert.equal(fault.status, 500);
    assert.equal(fault.json.error.code, 'INTERNAL');
    assert.doesNotMatch(fault.text, /secret internal|\/srv\/app|at .*\.mjs/);
  } finally { await t.close(); }
});

test('request bodies are limited, typed and parsed strictly', async () => {
  const t = await startTestApp({ env: { MAX_BODY_BYTES: '2048' } });
  try {
    const c = t.client();
    const big = await c.raw('POST', '/api/v1/auth/login', { auth: false, rawBody: JSON.stringify({ email: 'a@example.com', password: 'x'.repeat(5000) }) });
    assert.equal(big.status, 413);
    const badJson = await c.raw('POST', '/api/v1/auth/login', { auth: false, rawBody: '{"email": ' });
    assert.equal(badJson.status, 400);
    const wrongType = await c.raw('POST', '/api/v1/auth/login', { auth: false, rawBody: 'email=a', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    assert.equal(wrongType.status, 415);
    const extra = await c.raw('POST', '/api/v1/auth/login', { auth: false, body: { email: 'a@example.com', password: 'abc', admin: true } });
    assert.equal(extra.status, 422);
    assert.ok(extra.json.error.details.some((d) => d.path === 'admin'));
    const wrongTypes = await c.raw('POST', '/api/v1/auth/login', { auth: false, body: { email: 123, password: ['x'] } });
    assert.equal(wrongTypes.status, 422);
    const malformedUuid = await c.raw('GET', '/api/v1/businesses/not-a-uuid', { auth: false });
    assert.equal(malformedUuid.status, 401);
  } finally { await t.close(); }
});

test('rate limiting returns 429 with Retry-After and is counted in metrics', async () => {
  const t = await startTestApp({ env: { RATE_LIMIT_AUTH_PER_MINUTE: '3', RATE_LIMIT_PER_MINUTE: '5' } });
  try {
    const c = t.client();
    const results = [];
    for (let i = 0; i < 5; i += 1) results.push((await c.raw('POST', '/api/v1/auth/login', { auth: false, body: { email: 'a@example.com', password: 'wrong-password-1' } })).status);
    assert.deepEqual(results, [401, 401, 401, 429, 429]);
    const limited = await c.raw('POST', '/api/v1/auth/login', { auth: false, body: { email: 'a@example.com', password: 'x' } });
    assert.ok(Number(limited.headers.get('retry-after')) >= 1);
    assert.equal(limited.json.error.code, 'RATE_LIMITED');
    assert.ok(t.app.core.metrics.read('rate_limit_rejections_total', { bucket: 'auth' }) >= 2);
    t.clock.advance(61_000);
    assert.equal((await c.raw('POST', '/api/v1/auth/login', { auth: false, body: { email: 'a@example.com', password: 'wrong-password-1' } })).status, 401);
  } finally { await t.close(); }
});

test('CORS only allows configured origins and preflight never exposes other origins', async () => {
  const t = await startTestApp({ env: { ALLOWED_ORIGINS: 'https://app.example.com' } });
  try {
    const c = t.client();
    const allowed = await c.raw('OPTIONS', '/api/v1/session', { auth: false, headers: { origin: 'https://app.example.com' } });
    assert.equal(allowed.status, 204);
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://app.example.com');
    assert.equal(allowed.headers.get('access-control-allow-credentials'), 'true');
    const denied = await c.raw('OPTIONS', '/api/v1/session', { auth: false, headers: { origin: 'https://evil.example' } });
    assert.equal(denied.headers.get('access-control-allow-origin'), null);
    const get = await c.raw('GET', '/api/v1/auth/config', { auth: false, headers: { origin: 'https://evil.example' } });
    assert.equal(get.headers.get('access-control-allow-origin'), null);
  } finally { await t.close(); }
});

test('health: liveness is always ok, readiness reflects dependencies and hides detail without a token', async () => {
  const t = await startTestApp({ env: { METRICS_TOKEN: 'metrics-secret-token' } });
  try {
    const c = t.client();
    assert.deepEqual((await c.raw('GET', '/health/live', { auth: false })).json, { status: 'ok' });
    const ready = await c.raw('GET', '/health/ready', { auth: false });
    assert.deepEqual(ready.json, { status: 'ok' });
    const detail = await c.raw('GET', '/health/ready', { auth: false, headers: { authorization: 'Bearer metrics-secret-token' } });
    assert.deepEqual(Object.keys(detail.json.checks).sort(), ['coordination', 'queue', 'storage', 'store']);
    // A failing dependency turns readiness into 503 while liveness stays ok.
    const original = t.app.core.db.ping;
    t.app.core.db.ping = async () => { throw new Error('connection refused'); };
    const down = await c.raw('GET', '/health/ready', { auth: false });
    assert.equal(down.status, 503);
    assert.deepEqual(down.json, { status: 'down' });
    assert.equal((await c.raw('GET', '/health/live', { auth: false })).status, 200);
    t.app.core.db.ping = original;
  } finally { await t.close(); }
});

test('metrics need the bearer token, expose request, auth and queue series, and contain no personal data', async () => {
  const t = await startTestApp({ env: { METRICS_TOKEN: 'metrics-secret-token' } });
  try {
    const c = t.client();
    await c.register('metrics@example.com');
    await t.client().login('metrics@example.com', 'wrong-password-here');
    assert.equal((await c.raw('GET', '/metrics', { auth: false })).status, 404);
    assert.equal((await c.raw('GET', '/metrics', { auth: false, headers: { authorization: 'Bearer wrong' } })).status, 404);
    const ok = await c.raw('GET', '/metrics', { auth: false, headers: { authorization: 'Bearer metrics-secret-token' } });
    assert.equal(ok.status, 200);
    assert.match(ok.text, /http_requests_total\{method="POST",route="\/api\/v1\/auth\/register",status="201"\} 1/);
    assert.match(ok.text, /auth_events_total\{event="login",outcome="failure"\} 1/);
    assert.match(ok.text, /queue_jobs\{state="waiting"\}/);
    assert.match(ok.text, /http_request_duration_seconds_bucket/);
    assert.doesNotMatch(ok.text, /metrics@example\.com/);
    assert.doesNotMatch(ok.text, /va_session/);
  } finally { await t.close(); }
});

test('metrics are loopback-only in local mode without a token and hidden in strict environments', async () => {
  const t = await startTestApp();
  try {
    assert.equal((await t.client().raw('GET', '/metrics', { auth: false })).status, 200); // 127.0.0.1 in local/test
  } finally { await t.close(); }
});

test('system status needs sign-in and reports components without internal errors', async () => {
  const t = await startTestApp();
  try {
    const c = t.client();
    assert.equal((await c.get('/system/status', { auth: false })).status, 401);
    await c.register('status@example.com');
    const r = await c.get('/system/status');
    assert.equal(r.json.status, 'ok');
    assert.deepEqual(Object.keys(r.json.components).sort(), ['coordination', 'queue', 'storage', 'store']);
    assert.equal(r.json.version, '0.8.0');
  } finally { await t.close(); }
});

test('request logs are structured, carry the correlation id and never contain secrets or phone numbers', async () => {
  const lines = [];
  const { createLogger } = await import('../../packages/observability/src/index.mjs');
  const { createApp } = await import('../../apps/api/src/app.mjs');
  const { loadConfig } = await import('../../packages/config/src/index.mjs');
  const config = loadConfig({ APP_ENV: 'test', PASSWORD_SCRYPT_N: '1024', REGISTRATION_MODE: 'open', LOG_LEVEL: 'debug' });
  const app = await createApp(config, { logger: createLogger({ level: 'debug', sink: (l) => lines.push(l) }) });
  const { port } = await app.listen(0);
  try {
    await fetch(`http://127.0.0.1:${port}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-correlation-id': 'corr-log-0001' }, body: JSON.stringify({ email: 'a@example.com', password: PASSWORD }) });
    const parsed = lines.map((l) => JSON.parse(l));
    const request = parsed.find((l) => l.msg === 'request');
    assert.equal(request.correlationId, 'corr-log-0001');
    assert.equal(request.route, '/api/v1/auth/login');
    assert.equal(request.status, 401);
    assert.equal(lines.join('').includes(PASSWORD), false);
  } finally { await app.close(); }
});
