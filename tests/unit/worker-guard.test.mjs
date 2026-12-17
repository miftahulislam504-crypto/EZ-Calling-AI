import test from 'node:test';
import assert from 'node:assert/strict';
import { sharedBackendProblems } from '../../apps/webhook-worker/src/guard.mjs';

test('a separate worker process refuses private in-process queue and store drivers', () => {
  assert.equal(sharedBackendProblems({ queue: { driver: 'memory' }, store: { driver: 'memory' } }).length, 2);
  assert.equal(sharedBackendProblems({ queue: { driver: 'memory' }, store: { driver: 'file' } }).length, 2);
  assert.match(sharedBackendProblems({ queue: { driver: 'bullmq' }, store: { driver: 'file' } })[0], /STORE_DRIVER=file/);
});

test('a worker with a shared queue and database may start', () => {
  assert.deepEqual(sharedBackendProblems({ queue: { driver: 'bullmq' }, store: { driver: 'postgres' } }), []);
});
