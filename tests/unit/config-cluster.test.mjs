import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../packages/config/src/index.mjs';

const KEY = Buffer.alloc(32, 7).toString('base64');
const problems = (env) => { try { loadConfig(env); return []; } catch (error) { return error.problems; } };

test('one instance needs nothing new: coordination in memory, no load shedding, no drain pause', () => {
  const c = loadConfig({ APP_ENV: 'local' });
  assert.equal(c.cluster.instances, 1); assert.equal(c.coordination.driver, 'memory'); assert.equal(c.http.maxInFlight, 0); assert.equal(c.http.drainDelayMs, 0);
});

test('coordination follows the queue and needs an address for Redis', () => {
  assert.equal(loadConfig({ APP_ENV: 'local', QUEUE_DRIVER: 'bullmq', REDIS_URL: 'redis://localhost:6379' }).coordination.driver, 'redis');
  assert.ok(problems({ APP_ENV: 'local', COORDINATION_DRIVER: 'redis' }).some((p) => /REDIS_URL is required when COORDINATION_DRIVER=redis/.test(p)));
  assert.ok(problems({ APP_ENV: 'local', COORDINATION_DRIVER: 'other' }).some((p) => /COORDINATION_DRIVER must be one of/.test(p)));
});

test('several instances are refused unless every part they need is shared', () => {
  const found = problems({ APP_ENV: 'local', CLUSTER_INSTANCES: '3' });
  for (const part of [/STORE_DRIVER=postgres/, /QUEUE_DRIVER=bullmq/, /COORDINATION_DRIVER=redis/, /STORAGE_DRIVER=s3/, /APP_SECRET_KEY must be set/]) assert.ok(found.some((p) => part.test(p)), String(part));
  assert.deepEqual(problems({ APP_ENV: 'test', CLUSTER_INSTANCES: '2', APP_SECRET_KEY: KEY }), [], 'tests simulate instances with shared objects');
  assert.ok(problems({ APP_ENV: 'test', CLUSTER_INSTANCES: '2' }).some((p) => /APP_SECRET_KEY/.test(p)), 'the shared key is required even in tests');
});

test('the limits have bounds', () => {
  assert.ok(problems({ APP_ENV: 'local', CLUSTER_INSTANCES: '0' }).length > 0);
  assert.ok(problems({ APP_ENV: 'local', DRAIN_DELAY_MS: '600000' }).length > 0);
  assert.ok(problems({ APP_ENV: 'local', MAX_IN_FLIGHT: '-1' }).length > 0);
});
