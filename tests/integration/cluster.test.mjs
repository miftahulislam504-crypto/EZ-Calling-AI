import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startCluster, clientOn } from '../helpers/cluster-fixtures.mjs';
import { startFakeRedis } from '../helpers/fake-redis.mjs';
import { createMemoryCoordinator } from '../../packages/coordination/src/index.mjs';
import { VERSION } from '../../apps/api/src/common/version.mjs';

const PASSWORD = 'correct-horse-battery-staple';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** The first account is the platform administrator. */
async function admin(cluster, node = cluster.nodes[0]) {
  const c = node.client();
  await c.register('admin@platform.test', 'Platform Admin');
  return c;
}

test('instances starting at the same moment write the reference data once, one after the other', async () => {
  const co = createMemoryCoordinator();
  const seen = { calls: 0, active: 0, maxActive: 0 };
  const original = co.leases.runExclusive;
  co.leases.runExclusive = (name, owner, ttl, fn, options) => original(name, owner, ttl, async () => {
    if (name === 'startup:seed') { seen.calls += 1; seen.active += 1; seen.maxActive = Math.max(seen.maxActive, seen.active); }
    try { await wait(15); return await fn(); } finally { if (name === 'startup:seed') seen.active -= 1; }
  }, options);
  const cluster = await startCluster({ instances: 3, sharedCoordinator: co });
  try {
    assert.equal(seen.calls, 3, 'every instance asks for the start-up lease');
    assert.equal(seen.maxActive, 1, 'only one instance seeds at a time');
    const listings = cluster.db.table('marketplace_listings').find((l) => l.kind !== undefined);
    const keys = listings.map((l) => l.slug);
    assert.equal(new Set(keys).size, keys.length, 'no listing was written twice');
    assert.ok(keys.length >= 14);
    assert.equal(await co.leases.holder('startup:seed'), null, 'the lease is released');
  } finally { await cluster.close(); }
});

test('a session started on one instance is valid on the others, and every instance reports itself', async () => {
  const cluster = await startCluster({ instances: 2 });
  try {
    const [a, b] = cluster.nodes;
    const first = await admin(cluster, a);
    const onB = clientOn(b, first);
    const me = await onB.get('/session');
    assert.equal(me.status, 200);
    assert.equal(me.json.user.email, 'admin@platform.test');
    const view = await onB.get('/admin/cluster');
    assert.equal(view.status, 200);
    assert.deepEqual(view.json.instances.map((i) => i.id), ['api-1', 'api-2']);
    assert.equal(view.json.thisInstance, 'api-2');
    assert.deepEqual(view.json.versions, [VERSION]);
    assert.ok(view.json.instances.every((i) => i.role === 'api+workers' && i.draining === false));
  } finally { await cluster.close(); }
});

test('sign-in lockouts and, with Redis, request limits are counted across instances', async () => {
  const redis = await startFakeRedis();
  const cluster = await startCluster({ instances: 2, redis, env: { LOGIN_MAX_FAILURES: '3', RATE_LIMIT_PER_MINUTE: '8' } });
  try {
    const [a, b] = cluster.nodes;
    assert.notEqual(a.app.core.coordinator, b.app.core.coordinator, 'each instance has its own connection');
    // sign-in failures: two on A and one on B lock the account on both
    const owner = a.client();
    await owner.register('owner@acme.test', 'Owner');
    const ca = a.client(); const cb = b.client();
    assert.equal((await ca.login('owner@acme.test', 'wrong-password-1')).status, 401);
    assert.equal((await cb.login('owner@acme.test', 'wrong-password-2')).status, 401);
    assert.equal((await ca.login('owner@acme.test', 'wrong-password-3')).status, 401);
    const lockedA = await ca.login('owner@acme.test', PASSWORD);
    const lockedB = await cb.login('owner@acme.test', PASSWORD);
    assert.equal(lockedA.status, 429, 'the correct password is refused on A');
    assert.equal(lockedB.status, 429, 'and on B');
    assert.ok(Number(lockedB.headers.get('retry-after')) > 0);
    // request limit per address: 8 a minute across both instances (the registrations and sign-ins above used some, so start a new minute)
    a.clock.advance(61_000);
    const seen = [];
    for (let i = 0; i < 8; i += 1) { const r = await (i % 2 ? b : a).client().raw('GET', '/health/live', { auth: false }); seen.push([r.status, r.headers.get('ratelimit-remaining')]); }
    assert.deepEqual(seen.map((s) => s[1]), ['7', '6', '5', '4', '3', '2', '1', '0'], 'one shared count');
    assert.equal((await a.client().raw('GET', '/health/live', { auth: false })).status, 429);
    assert.equal((await b.client().raw('GET', '/health/live', { auth: false })).status, 429);
    assert.ok(redis.keys().some((k) => k.startsWith('vap:rl:default:')), 'the counters live in Redis');
  } finally { await cluster.close(); await redis.close(); }
});

test('draining: the instance reports not ready and leaves the list, the others carry on', async () => {
  const cluster = await startCluster({ instances: 2 });
  try {
    const [a, b] = cluster.nodes;
    const root = await admin(cluster, a);
    assert.equal((await a.client().raw('GET', '/health/ready', { auth: false })).status, 200);
    await a.app.drain();
    const ra = await a.client().raw('GET', '/health/ready', { auth: false });
    assert.equal(ra.status, 503); assert.deepEqual(ra.json, { status: 'draining' });
    assert.equal((await a.client().raw('GET', '/health/live', { auth: false })).status, 200, 'it is still alive and finishes its requests');
    assert.equal((await b.client().raw('GET', '/health/ready', { auth: false })).status, 200);
    const view = await clientOn(b, root).get('/admin/cluster');
    assert.equal(view.json.instances.find((i) => i.id === 'api-1').draining, true);
    assert.ok(view.json.attention.some((x) => x.kind === 'draining'));
    await a.close();
    const after = await clientOn(b, root).get('/admin/cluster');
    assert.deepEqual(after.json.instances.map((i) => i.id), ['api-2']);
    // work started after instance 1 left is still done, by instance 2
    const before = cluster.queue.handled['api-2'] ?? 0;
    await b.services.auth.sessions.purgeExpired();
    cluster.queue.base.add('system.maintenance', {}); await cluster.queue.base.idle();
    assert.ok((cluster.queue.handled['api-2'] ?? 0) > before);
  } finally { await cluster.close(); }
});

test('the cluster view names what needs attention and is for platform administrators only', async () => {
  const redis = await startFakeRedis();
  const cluster = await startCluster({ instances: 3, redis, boot: 'one by one' });
  try {
    const [a] = cluster.nodes;
    const root = await admin(cluster, a);
    const view = await root.get('/admin/cluster');
    assert.equal(view.status, 200);
    assert.equal(view.json.expectedApiInstances, 3);
    assert.equal(view.json.instances.length, 3);
    assert.equal(view.json.attention.some((x) => x.kind === 'instances_missing'), false);
    assert.equal(view.json.coordination.driver, 'redis'); assert.equal(view.json.coordination.shared, true);
    await cluster.nodes[2].close();
    const fewer = await root.get('/admin/cluster');
    assert.ok(fewer.json.attention.some((x) => x.kind === 'instances_missing' && /3 API instances are expected, 2 are reporting/.test(x.message)));
    // a workspace owner is refused
    const owner = a.client(); await owner.register('owner@acme.test', 'Owner');
    assert.equal((await owner.get('/admin/cluster')).status, 403);
    assert.equal((await a.client().raw('GET', '/api/v1/admin/cluster', { auth: false })).status, 401);
  } finally { await cluster.close(); await redis.close(); }
});

test('one instance refuses new work past its limit and keeps answering health checks', async () => {
  const cluster = await startCluster({ instances: 1, env: { MAX_IN_FLIGHT: '2' } });
  const [a] = cluster.nodes;
  const url = new URL(a.base);
  const held = [];
  try {
    for (let i = 0; i < 2; i += 1) {
      const req = http.request({ host: url.hostname, port: url.port, path: '/api/v1/auth/login', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': '40' } });
      req.on('response', (res) => res.resume()); req.on('error', () => {});
      req.write('{'); held.push(req);
    }
    await wait(80);
    const busy = await a.client().raw('GET', '/api/v1/session', { auth: false });
    assert.equal(busy.status, 503);
    assert.equal(busy.json.error.code, 'OVERLOADED');
    assert.equal(busy.headers.get('retry-after'), '1');
    assert.equal((await a.client().raw('GET', '/health/live', { auth: false })).status, 200, 'health checks are never shed');
    assert.equal((await a.client().raw('GET', '/health/ready', { auth: false })).status, 200);
    for (const req of held) req.destroy();
    await wait(80);
    assert.equal((await a.client().raw('GET', '/api/v1/session', { auth: false })).status, 401, 'normal answers resume');
    assert.match(a.app.core.metrics.render(), /http_requests_shed_total 1/);
  } finally { for (const req of held) req.destroy(); await cluster.close(); }
});

test('when Redis goes down the platform keeps working, says so, and recovers', async () => {
  const redis = await startFakeRedis();
  const cluster = await startCluster({ instances: 2, redis, env: { LOGIN_MAX_FAILURES: '3' } });
  try {
    const [a, b] = cluster.nodes;
    const root = await admin(cluster, a);
    await redis.down();
    // sign-in and requests are still answered
    const again = b.client();
    assert.equal((await again.login('admin@platform.test', PASSWORD)).status, 200, 'staff can still sign in');
    const ready = await b.client().raw('GET', '/health/ready', { auth: false });
    assert.equal(ready.status, 200, 'degraded, not down');
    assert.deepEqual(ready.json, { status: 'degraded' });
    const view = await clientOn(b, again).get('/admin/cluster');
    assert.equal(view.status, 200);
    assert.equal(view.json.coordination.degraded, true);
    assert.ok(view.json.attention.some((x) => x.kind === 'coordination_degraded' && x.level === 'critical'));
    assert.match(b.app.core.metrics.render(), /coordination_degraded 1/);
    // sign-in lockouts do not depend on Redis: failures on both instances still add up
    const c3 = b.client(); const c4 = a.client();
    assert.equal((await c3.login('admin@platform.test', 'wrong-1-password')).status, 401);
    assert.equal((await c4.login('admin@platform.test', 'wrong-2-password')).status, 401);
    assert.equal((await c3.login('admin@platform.test', 'wrong-3-password')).status, 401);
    assert.equal((await c3.login('admin@platform.test', PASSWORD)).status, 429);
    assert.equal((await c4.login('admin@platform.test', PASSWORD)).status, 429, 'locked on the other instance too');
    // back again
    await redis.up();
    cluster.clock.advance(2000);
    assert.equal((await b.client().raw('GET', '/health/ready', { auth: false })).json.status, 'ok');
    cluster.clock.advance(2000);
    await b.client().raw('GET', '/health/live', { auth: false });
    assert.equal(b.app.core.coordinator.status().degraded, false);
    assert.match(b.app.core.metrics.render(), /coordination_degraded 0/);
    void root;
  } finally { await cluster.close(); await redis.close(); }
});
