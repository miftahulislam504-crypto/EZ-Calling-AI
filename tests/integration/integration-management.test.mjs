import test from 'node:test';
import assert from 'node:assert/strict';
import { createOwner, startTestApp } from '../helpers/test-app.mjs';
import { integrationApi, mfaOff, sampleOrder, setupIntegration } from '../helpers/integration-fixtures.mjs';

const HOUR = 3_600_000;

test('an API key is shown once, stored only as a hash, and never listed with its secret', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const s = await setupIntegration(t, { environment: 'live' });
    assert.match(s.apiKey, /^vap_live_[a-z2-9]{8}_[A-Za-z0-9_-]{43}$/);
    assert.equal(s.keyInfo.prefix, s.apiKey.slice(0, 17));
    assert.equal(s.keyInfo.secret, undefined);

    const list = await s.owner.client.get(`/businesses/${s.businessId}/api-keys`);
    assert.equal(list.status, 200);
    assert.ok(!list.text.includes(s.apiKey.slice(18)), 'the secret part never appears in a listing');
    assert.ok(!/key_hash|keyHash/.test(list.text), 'the hash is not exposed');

    const stored = t.app.core.db.table('api_keys').find(() => true)[0];
    assert.notEqual(stored.key_hash, s.apiKey);
    assert.match(stored.key_hash, /^[0-9a-f]{64}$/);
    assert.ok(!JSON.stringify(stored).includes(s.apiKey.slice(18)));

    const logs = await s.owner.client.get(`/businesses/${s.businessId}/audit-logs`);
    assert.ok(logs.json.items.some((e) => e.action === 'apikey.created' && e.metadata.prefix === s.keyInfo.prefix));
    assert.ok(!logs.text.includes(s.apiKey.slice(18)), 'the audit trail never contains the key');
  } finally { await t.close(); }
});

test('the website signing secret is returned once and kept sealed at rest', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const s = await setupIntegration(t);
    assert.match(s.signingSecret, /^whsec_/);
    const row = t.app.core.db.table('websites').find(() => true)[0];
    assert.ok(!JSON.stringify(row).includes(s.signingSecret), 'stored sealed, not in clear');
    const list = await s.owner.client.get(`/businesses/${s.businessId}/websites`);
    assert.ok(!list.text.includes(s.signingSecret));
    assert.equal(list.json.items[0].signingHint, `...${s.signingSecret.slice(-4)}`);
    assert.equal(list.json.items[0].activeKeys, 1);
  } finally { await t.close(); }
});

test('rotation keeps the old key valid for the grace period only, and grace 0 revokes it at once', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const s = await setupIntegration(t);
    const oldApi = integrationApi(t, s.apiKey);
    assert.equal((await oldApi.get('/integrations/health')).status, 200);

    const rotated = await s.owner.client.post(`/businesses/${s.businessId}/api-keys/${s.keyInfo.id}/rotate`, { graceHours: 2 });
    assert.equal(rotated.status, 201);
    const fresh = integrationApi(t, rotated.json.secret);
    assert.equal((await fresh.get('/integrations/health')).status, 200);
    assert.equal((await oldApi.get('/integrations/health')).status, 200, 'old key works during the grace period');
    assert.ok(rotated.json.previous.expiresAt);

    t.clock.advance(2 * HOUR + 1000);
    assert.equal((await oldApi.get('/integrations/health')).status, 401, 'old key expires after the grace period');
    assert.equal((await fresh.get('/integrations/health')).status, 200);

    assert.equal((await s.owner.client.login('owner@acme.test')).status, 200, 'the dashboard session expired while the clock moved on');
    const again = await s.owner.client.post(`/businesses/${s.businessId}/api-keys/${rotated.json.key.id}/rotate`, { graceHours: 0 });
    assert.equal(again.status, 201);
    assert.equal((await fresh.get('/integrations/health')).status, 401, 'grace 0 revokes the previous key immediately');
  } finally { await t.close(); }
});

test('revoked, expired, malformed and unknown keys all get the same 401 answer', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const s = await setupIntegration(t);
    const second = await s.owner.client.post(`/businesses/${s.businessId}/api-keys`, { websiteId: s.websiteId, name: 'Short lived', environment: 'test', expiresInDays: 1 });
    const revoke = await s.owner.client.post(`/businesses/${s.businessId}/api-keys/${s.keyInfo.id}/revoke`, { reason: 'leaked' });
    assert.equal(revoke.json.key.status, 'revoked');

    const answers = [];
    for (const key of [s.apiKey, 'vap_test_abcdefgh_short', 'not-a-key', undefined]) answers.push(await integrationApi(t, key).get('/integrations/health'));
    t.clock.advance(25 * HOUR);
    answers.push(await integrationApi(t, second.json.secret).get('/integrations/health'));
    for (const r of answers) { assert.equal(r.status, 401); assert.equal(r.json.error.code, 'UNAUTHENTICATED'); assert.equal(r.json.error.message, answers[0].json.error.message); }
    assert.equal(answers[0].headers.get('www-authenticate'), 'Bearer realm="voice-automation"');
  } finally { await t.close(); }
});

test('a key without the required scope is refused with 403 and says which scope is missing', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const s = await setupIntegration(t, { scopes: ['health:read'] });
    const api = integrationApi(t, s.apiKey);
    assert.equal((await api.get('/integrations/health')).status, 200);
    const denied = await api.post('/orders', sampleOrder());
    assert.equal(denied.status, 403);
    assert.equal(denied.json.error.details.requiredScope, 'orders:write');
  } finally { await t.close(); }
});

test('a disabled website or a suspended workspace blocks its keys', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const s = await setupIntegration(t);
    const api = integrationApi(t, s.apiKey);
    await s.owner.client.patch(`/businesses/${s.businessId}/websites/${s.websiteId}`, { status: 'disabled' });
    assert.equal((await api.get('/integrations/health')).status, 403);
    await s.owner.client.patch(`/businesses/${s.businessId}/websites/${s.websiteId}`, { status: 'active' });
    assert.equal((await api.get('/integrations/health')).status, 200);

    const me = (await s.owner.client.refresh()).user;
    await t.services.businesses.setStatus(s.businessId, 'suspended', me);
    const suspended = await api.get('/integrations/health');
    assert.equal(suspended.status, 403);
    assert.equal(suspended.json.error.code, 'BUSINESS_SUSPENDED');
  } finally { await t.close(); }
});

test('the per-key rate limit answers 429 with Retry-After and shows up in usage', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const s = await setupIntegration(t);
    const limited = await s.owner.client.post(`/businesses/${s.businessId}/api-keys`, { websiteId: s.websiteId, name: 'Limited', environment: 'test', rateLimitPerMinute: 10 });
    const api = integrationApi(t, limited.json.secret);
    let last;
    for (let i = 0; i < 10; i += 1) { last = await api.get('/integrations/health'); assert.equal(last.status, 200); }
    assert.equal(last.json.key.rateLimit.remaining, 0);
    const blocked = await api.get('/integrations/health');
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
    // another key is not affected
    assert.equal((await integrationApi(t, s.apiKey).get('/integrations/health')).status, 200);

    const usage = await s.owner.client.get(`/businesses/${s.businessId}/api-usage?hours=1`);
    const mine = usage.json.keys.find((k) => k.key.id === limited.json.key.id);
    assert.equal(mine.totals.requests, 11);
    assert.equal(mine.totals.accepted, 10);
    assert.equal(mine.totals.rateLimited, 1);
    assert.equal(mine.rateLimit.limit, 10);
    t.clock.advance(61_000);
    assert.equal((await api.get('/integrations/health')).status, 200, 'the window resets');
  } finally { await t.close(); }
});

test('repeated failed authentication from one address is rate limited', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const api = integrationApi(t, 'vap_test_abcdefgh_' + 'x'.repeat(43));
    let status = 0;
    for (let i = 0; i < 40; i += 1) { status = (await api.get('/integrations/health')).status; if (status === 429) break; }
    assert.equal(status, 429);
  } finally { await t.close(); }
});

test('API key routes ignore cookies and refuse browser cross-site requests', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const s = await setupIntegration(t);
    const withCookie = await s.owner.client.raw('GET', '/api/v1/integrations/health');
    assert.equal(withCookie.status, 401, 'a signed-in browser session is not an API credential');
    const crossSite = await integrationApi(t, s.apiKey).post('/orders', sampleOrder(), { headers: { origin: 'https://evil.example' } });
    assert.equal(crossSite.status, 403);
    assert.equal(crossSite.json.error.code, 'CSRF_FAILED');
  } finally { await t.close(); }
});

test('integration management follows the role catalog: developer manages, supervisor reads events only, analyst has no access', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const s = await setupIntegration(t);
    const members = {};
    for (const role of ['developer', 'supervisor', 'analyst']) {
      const c = t.client();
      await c.register(`${role}@acme.test`, role);
      const add = await s.owner.client.post(`/businesses/${s.businessId}/members`, { email: `${role}@acme.test`, role });
      assert.equal(add.status, 201, add.text);
      await c.refresh();
      await c.post('/session/switch-business', { businessId: s.businessId });
      members[role] = c;
    }
    const b = s.businessId;
    assert.equal((await members.developer.get(`/businesses/${b}/api-keys`)).status, 200);
    assert.equal((await members.developer.post(`/businesses/${b}/api-keys`, { websiteId: s.websiteId, name: 'Dev key', environment: 'test' })).status, 201);
    for (const path of ['/api-keys', '/websites', '/webhook-endpoints', '/webhook-deliveries', '/integrations/health', '/api-usage']) {
      assert.equal((await members.supervisor.get(`/businesses/${b}${path}`)).status, 403, `supervisor ${path}`);
      assert.equal((await members.analyst.get(`/businesses/${b}${path}`)).status, 403, `analyst ${path}`);
    }
    for (const path of ['/events', '/orders', '/dead-letters']) {
      assert.equal((await members.supervisor.get(`/businesses/${b}${path}`)).status, 200, `supervisor ${path}`);
      assert.equal((await members.analyst.get(`/businesses/${b}${path}`)).status, 403, `analyst ${path}`);
    }
    assert.equal((await members.supervisor.post(`/businesses/${b}/api-keys`, { websiteId: s.websiteId, name: 'Nope', environment: 'test' })).status, 403);
  } finally { await t.close(); }
});

test('another workspace cannot see or change integration data by guessing ids', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const a = await setupIntegration(t, { email: 'a@acme.test', workspace: 'Workspace A' });
    const endpoint = await a.owner.client.post(`/businesses/${a.businessId}/webhook-endpoints`, { websiteId: a.websiteId, environment: 'test', url: 'http://127.0.0.1:9/hook' });
    assert.equal(endpoint.status, 201);
    const other = await createOwner(t, 'b@other.test', { workspace: 'Workspace B' });
    const bId = other.businessId;

    // Their own workspace path with ids that belong to A: not found, never leaked.
    for (const [method, path, body] of [
      ['POST', `/businesses/${bId}/api-keys/${a.keyInfo.id}/revoke`, {}],
      ['POST', `/businesses/${bId}/api-keys/${a.keyInfo.id}/rotate`, {}],
      ['PATCH', `/businesses/${bId}/websites/${a.websiteId}`, { name: 'Hijacked' }],
      ['PATCH', `/businesses/${bId}/webhook-endpoints/${endpoint.json.endpoint.id}`, { status: 'paused' }],
      ['POST', `/businesses/${bId}/webhook-endpoints/${endpoint.json.endpoint.id}/test`, {}],
    ]) {
      const r = await other.client.raw(method, `/api/v1${path}`, { body });
      assert.equal(r.status, 404, `${method} ${path}`);
    }
    // Creating things against A's website from B's workspace fails too.
    assert.equal((await other.client.post(`/businesses/${bId}/api-keys`, { websiteId: a.websiteId, name: 'Probe', environment: 'test' })).status, 404);
    // A's workspace path is closed to B.
    assert.ok([403, 404].includes((await other.client.get(`/businesses/${a.businessId}/api-keys`)).status));
    // Nothing of A is listed for B.
    assert.equal((await other.client.get(`/businesses/${bId}/api-keys`)).json.items.length, 0);
    assert.equal((await other.client.get(`/businesses/${bId}/websites`)).json.items.length, 0);
    assert.equal((await other.client.get(`/businesses/${bId}/webhook-endpoints`)).json.items.length, 0);
    // A's key still works for A only: orders created through it are invisible to B.
    await integrationApi(t, a.apiKey).post('/orders', sampleOrder());
    assert.equal((await other.client.get(`/businesses/${bId}/orders`)).json.items.length, 0);
    assert.equal((await a.owner.client.get(`/businesses/${a.businessId}/orders`)).json.items.length, 1);
  } finally { await t.close(); }
});

test('webhook URLs must be https and public unless the environment explicitly allows local targets', async () => {
  const t = await startTestApp({ env: { ...mfaOff, ALLOW_INSECURE_WEBHOOK_URLS: 'false', ALLOW_PRIVATE_WEBHOOK_TARGETS: 'false' } });
  try {
    const s = await setupIntegration(t);
    const post = (url) => s.owner.client.post(`/businesses/${s.businessId}/webhook-endpoints`, { websiteId: s.websiteId, environment: 'test', url });
    for (const url of ['http://shop.example.com/hook', 'https://127.0.0.1/hook', 'https://10.1.2.3/hook', 'https://localhost/hook', 'https://[::1]/hook', 'https://user:pass@shop.example.com/hook', 'ftp://shop.example.com/x', 'https://intranet/hook']) {
      const r = await post(url);
      assert.equal(r.status, 422, url);
      assert.equal(r.json.error.details[0].path, 'url');
    }
    assert.equal((await post('https://shop.example.com/hooks/vap')).status, 201);
    assert.equal((await post('https://shop.example.com/hooks/vap')).status, 409, 'the same URL cannot be registered twice');
  } finally { await t.close(); }
});

test('a workspace with nothing connected reads as idle, and becomes healthy once events flow', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const owner = await createOwner(t, 'idle@acme.test', { workspace: 'Idle Store' });
    const url = `/businesses/${owner.businessId}/integrations/health`;
    let health = (await owner.client.get(url)).json;
    assert.equal(health.status, 'idle');
    assert.ok(health.checks.every((c) => ['ok', 'idle'].includes(c.status)));

    const web = await owner.client.post(`/businesses/${owner.businessId}/websites`, { name: 'Main store' });
    const key = await owner.client.post(`/businesses/${owner.businessId}/api-keys`, { websiteId: web.json.website.id, name: 'Backend', environment: 'test' });
    assert.equal((await owner.client.get(url)).json.status, 'idle', 'a key alone is not a connection');
    await integrationApi(t, key.json.secret).post('/orders', sampleOrder());
    health = (await owner.client.get(url)).json;
    assert.equal(health.status, 'healthy');
    assert.equal(health.events.received, 1);
    assert.equal(health.usage.requests, 1);
  } finally { await t.close(); }
});
