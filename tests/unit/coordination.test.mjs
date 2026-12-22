import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryCoordinator, createRedisCoordinator, createResilientCoordinator, createCoordinator, createRespClient, parseReply, encodeCommand } from '../../packages/coordination/src/index.mjs';
import { startFakeRedis } from '../helpers/fake-redis.mjs';

const manual = (start = 1_000_000) => { let t = start; return { nowMs: () => t, advance: (ms) => { t += ms; } }; };

/** One set of behaviours that every driver of the coordination port must have. */
async function driverContract(name, make) {
  await test(`${name}: counters count in a window, report the wait and reset`, async () => {
    const { co, clock, done } = await make();
    try {
      const results = [];
      for (let i = 0; i < 4; i += 1) results.push(await co.counters.hit('ip:1', 3, 60_000));
      assert.deepEqual(results.map((r) => r.allowed), [true, true, true, false]);
      assert.equal(results[2].remaining, 0);
      assert.ok(results[3].retryAfterSeconds >= 1 && results[3].retryAfterSeconds <= 60);
      assert.equal((await co.counters.peek('ip:1', 3)).used, 3);
      assert.equal((await co.counters.hit('ip:2', 3, 60_000)).allowed, true, 'another key has its own window');
      clock.advance(61_000);
      assert.equal((await co.counters.peek('ip:1', 3)).used, 0);
      assert.equal((await co.counters.hit('ip:1', 3, 60_000)).remaining, 2);
    } finally { await done(); }
  });

  await test(`${name}: a lease has one owner, is renewed only by the owner, expires and is released only by the owner`, async () => {
    const { co, clock, done } = await make();
    try {
      assert.equal(await co.leases.acquire('seed', 'one', 5000), true);
      assert.equal(await co.leases.acquire('seed', 'two', 5000), false);
      assert.equal(await co.leases.holder('seed'), 'one');
      assert.equal(await co.leases.acquire('seed', 'one', 5000), true, 'the owner may ask again');
      assert.equal(await co.leases.renew('seed', 'two', 5000), false);
      assert.equal(await co.leases.release('seed', 'two'), false);
      assert.equal(await co.leases.holder('seed'), 'one');
      clock.advance(6000);
      assert.equal(await co.leases.holder('seed'), null, 'a crashed owner does not block for ever');
      assert.equal(await co.leases.acquire('seed', 'two', 5000), true);
      assert.equal(await co.leases.release('seed', 'two'), true);
      assert.equal(await co.leases.holder('seed'), null);
    } finally { await done(); }
  });

  await test(`${name}: the cache keeps JSON for its time and forgets it`, async () => {
    const { co, clock, done } = await make();
    try {
      assert.equal(await co.cache.get('x'), null);
      await co.cache.set('x', { a: [1, 2], b: 'bangla text' }, 1000);
      assert.deepEqual(await co.cache.get('x'), { a: [1, 2], b: 'bangla text' });
      await co.cache.del('x');
      assert.equal(await co.cache.get('x'), null);
      await co.cache.set('y', 1, 1000);
      clock.advance(1500);
      assert.equal(await co.cache.get('y'), null);
    } finally { await done(); }
  });

  await test(`${name}: presence lists running processes and drops the ones that stop reporting`, async () => {
    const { co, clock, done } = await make();
    try {
      await co.presence.beat('api-2', { role: 'api', version: '0.8.0' }, 30_000);
      await co.presence.beat('api-1', { role: 'api', version: '0.8.0' }, 30_000);
      const list = await co.presence.list();
      assert.deepEqual(list.map((p) => p.id), ['api-1', 'api-2']);
      assert.equal(list[0].role, 'api');
      assert.ok(list[0].seenAt);
      await co.presence.leave('api-2');
      assert.deepEqual((await co.presence.list()).map((p) => p.id), ['api-1']);
      clock.advance(31_000);
      assert.deepEqual(await co.presence.list(), []);
    } finally { await done(); }
  });

  await test(`${name}: runExclusive runs callers one after the other and releases the lease`, async () => {
    const { co, done } = await make({ realTime: true });
    try {
      const order = [];
      const job = (who, ms) => co.leases.runExclusive('boot', who, 2000, async () => { order.push(`${who}:start`); await new Promise((r) => setTimeout(r, ms)); order.push(`${who}:end`); }, { pollMs: 10 });
      await Promise.all([job('a', 60), job('b', 10)]);
      assert.equal(order.length, 4);
      assert.ok(order[0].endsWith('start') && order[1] === order[0].replace('start', 'end'), `callers must not overlap: ${order}`);
      assert.equal(await co.leases.holder('boot'), null);
      await assert.rejects(async () => {
        await co.leases.acquire('busy', 'other', 5000);
        await co.leases.runExclusive('busy', 'me', 5000, async () => {}, { waitMs: 50, pollMs: 10 });
      }, (e) => e.code === 'LEASE_BUSY');
    } finally { await done(); }
  });
}

await driverContract('memory driver', async () => { const clock = manual(); const co = createMemoryCoordinator({ clock }); return { co, clock, done: async () => co.close() }; });
await driverContract('redis driver (protocol stand-in)', async () => {
  const clock = manual();
  const redis = await startFakeRedis({ now: clock.nowMs });
  const co = createRedisCoordinator({ url: redis.url, prefix: 'test:' });
  // presence stores real time; the stand-in's expiry follows the manual clock, which is what the test moves
  return { co, clock, done: async () => { await co.close(); await redis.close(); } };
});

test('RESP codec: commands round trip and partial replies wait for the rest', () => {
  assert.equal(encodeCommand(['SET', 'k', 'v\u09AC']).toString(), `*3\r\n$3\r\nSET\r\n$1\r\nk\r\n$4\r\nv\u09AC\r\n`);
  const whole = Buffer.from('*2\r\n$3\r\nabc\r\n:7\r\n');
  assert.deepEqual(parseReply(whole, 0), [['abc', 7], whole.length]);
  assert.equal(parseReply(whole.subarray(0, 10), 0), null);
  assert.equal(parseReply(Buffer.from('$-1\r\n'), 0)[0], null);
  assert.equal(parseReply(Buffer.from('-ERR nope\r\n'), 0)[0].message, 'ERR nope');
});

test('RESP client: authentication, errors, a stalled server and reconnecting after the server comes back', async () => {
  const redis = await startFakeRedis({ password: 's3cret' });
  const client = createRespClient({ url: redis.url, commandTimeoutMs: 150 });
  try {
    assert.equal(await client.command(['PING']), 'PONG');
    await assert.rejects(() => client.command(['NOSUCH']), /unknown command/);
    redis.stall(true);
    await assert.rejects(() => client.command(['PING']), /timed out/);
    redis.stall(false);
    assert.equal(await client.command(['PING']), 'PONG', 'a new connection is made after a time-out');
    await redis.down();
    await assert.rejects(() => client.command(['PING']));
    await redis.up();
    assert.equal(await client.command(['PING']), 'PONG');
  } finally { await client.close(); await redis.close(); }
  const bad = createRespClient({ url: `redis://:wrong@127.0.0.1:${new URL(redis.url).port}` });
  await assert.rejects(() => bad.command(['PING']));
  await bad.close();
});

test('resilient coordinator: falls back to local state while Redis is down, reports it, and recovers', async () => {
  const redis = await startFakeRedis();
  const changes = [];
  const clock = manual();
  const primary = createRedisCoordinator({ url: redis.url, client: createRespClient({ url: redis.url, commandTimeoutMs: 100, connectTimeoutMs: 100 }) });
  const co = createResilientCoordinator({ primary, fallback: createMemoryCoordinator({ clock }), probeMs: 1000, clock, onChange: (s) => changes.push(s.degraded) });
  try {
    assert.equal((await co.counters.hit('k', 2)).remaining, 1);
    assert.equal(co.status().degraded, false);
    await redis.down();
    const r = await co.counters.hit('k', 2);
    assert.equal(r.allowed, true, 'the request is still answered');
    assert.equal(co.status().degraded, true);
    assert.ok(co.status().lastError);
    const before = redis.stats.connections;
    await co.counters.hit('k', 2); await co.counters.hit('k', 2);
    assert.equal(redis.stats.connections, before, 'no new connection attempt inside the probe pause');
    assert.equal((await co.counters.hit('k', 2)).allowed, false, 'the fallback counts locally');
    await assert.rejects(() => co.ping(), 'readiness still sees the outage');
    await redis.up();
    clock.advance(1500);
    assert.equal((await co.counters.hit('fresh', 2)).remaining, 1);
    assert.equal(co.status().degraded, false);
    assert.equal(co.status().recoveries, 1);
    assert.deepEqual(changes, [true, false]);
    assert.ok(co.status().fallbackCalls >= 3);
  } finally { await co.close(); await redis.close(); }
});

test('createCoordinator: the memory driver is plain, the redis driver is wrapped', async () => {
  assert.equal(createCoordinator({ driver: 'memory' }).driver, 'memory');
  const redis = await startFakeRedis();
  const co = createCoordinator({ driver: 'redis', redisUrl: redis.url });
  try { assert.equal(co.shared, true); assert.equal(typeof co.status, 'function'); await co.ping(); } finally { await co.close(); await redis.close(); }
});

test('resilient coordinator: while Redis is down each process allows only its share of a limit', async () => {
  const redis = await startFakeRedis();
  const primary = createRedisCoordinator({ url: redis.url, client: createRespClient({ url: redis.url, commandTimeoutMs: 100, connectTimeoutMs: 100 }) });
  const co = createResilientCoordinator({ primary, fallback: createMemoryCoordinator(), share: 3 });
  try {
    assert.equal((await co.counters.hit('a', 9)).limit, 9, 'the whole limit while Redis answers');
    await redis.down();
    const results = [];
    for (let i = 0; i < 4; i += 1) results.push(await co.counters.hit('b', 9));
    assert.deepEqual(results.map((r) => r.allowed), [true, true, true, false]);
    assert.equal((await co.counters.peek('b', 9)).limit, 3);
    assert.equal((await co.counters.hit('c', 1)).limit, 1, 'never below one');
  } finally { await co.close(); await redis.close(); }
});
