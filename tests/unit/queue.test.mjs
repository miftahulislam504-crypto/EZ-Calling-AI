import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryQueue, createQueue, QueueDriverUnavailableError } from '../../packages/queue/src/index.mjs';

// These behaviours define the QueueDriver port. The BullMQ driver must pass the same expectations once it can be run.
const make = () => { const clock = { t: 1_000_000, now() { return this.t; } }; return { clock, q: createMemoryQueue({ clock, autoStart: false }) }; };

test('jobs run after their delay and not before', async () => {
  const { clock, q } = make();
  const seen = [];
  q.process('mail', async ({ data }) => { seen.push(data.n); });
  q.add('mail', { n: 1 }, { delayMs: 60_000 });
  q.add('mail', { n: 0 });
  await q.tick();
  assert.deepEqual(seen, [0]);
  assert.equal(q.stats().delayed, 1);
  clock.t += 59_999; await q.tick(); assert.deepEqual(seen, [0]);
  clock.t += 1; await q.tick(); assert.deepEqual(seen, [0, 1]);
  assert.equal(q.stats().completed, 2);
});

test('failed jobs retry with exponential backoff, then land in the dead-letter list', async () => {
  const { clock, q } = make();
  const attempts = [];
  q.process('flaky', async ({ attempt }) => { attempts.push([attempt, clock.t]); throw new Error('provider down'); });
  q.add('flaky', { id: 7 }, { attempts: 3, backoff: { type: 'exponential', delayMs: 1000 } });
  const start = clock.t;
  await q.tick(); clock.t += 999; await q.tick(); assert.equal(attempts.length, 1);
  clock.t += 1; await q.tick();
  clock.t += 2000; await q.tick();
  assert.deepEqual(attempts.map(([n, t]) => [n, t - start]), [[1, 0], [2, 1000], [3, 3000]]);
  assert.equal(q.stats().dead, 1);
  const [dead] = q.deadLetters();
  assert.equal(dead.lastError, 'provider down');
  assert.equal(dead.attempts, 3);
  await q.tick(); assert.equal(attempts.length, 3); // dead jobs do not run again
});

test('a dead job can be replayed with a fresh attempt budget', async () => {
  const { q } = make();
  let healthy = false; let runs = 0;
  q.process('replay', async () => { runs += 1; if (!healthy) throw new Error('x'); });
  const { id } = q.add('replay', {}, { attempts: 1 });
  await q.tick();
  assert.equal(q.stats().dead, 1);
  healthy = true;
  assert.equal(q.retryDead(id), true);
  assert.equal(q.retryDead('missing'), false);
  await q.tick();
  assert.equal(runs, 2);
  assert.equal(q.stats().dead, 0);
});

test('job ids make add idempotent', async () => {
  const { q } = make();
  let runs = 0;
  q.process('once', async () => { runs += 1; });
  assert.equal(q.add('once', {}, { jobId: 'order-1:confirm' }).duplicate, false);
  assert.equal(q.add('once', {}, { jobId: 'order-1:confirm' }).duplicate, true);
  await q.idle();
  assert.equal(runs, 1);
});

test('concurrency is limited per job type and priority orders waiting work', async () => {
  const { q } = make();
  let active = 0; let max = 0; const order = [];
  q.process('work', async ({ data }) => { active += 1; max = Math.max(max, active); order.push(data.n); await new Promise((r) => setTimeout(r, 5)); active -= 1; }, { concurrency: 2 });
  for (let n = 0; n < 5; n += 1) q.add('work', { n }, { priority: n === 4 ? 10 : 0 });
  await q.idle();
  assert.equal(max, 2);
  assert.equal(order[0], 4);
  assert.equal(q.stats().completed, 5);
});

test('repeating jobs are enqueued once per slot even when scheduled twice (multi-process safety)', async () => {
  const { clock, q } = make();
  let runs = 0;
  q.process('tick', async () => { runs += 1; });
  q.repeat('tick', 60_000); q.repeat('tick', 60_000);
  await q.idle(); assert.equal(runs, 1);
  clock.t += 60_000; await q.idle(); assert.equal(runs, 2);
});

test('job data is copied, stats report the oldest waiting age, and close waits for running jobs', async () => {
  const { clock, q } = make();
  const data = { a: 1 }; let seen;
  q.process('copy', async (job) => { seen = job.data; });
  q.add('copy', data); data.a = 2;
  clock.t += 5000;
  assert.equal(q.stats().oldestWaitingAgeSeconds, 5);
  await q.idle();
  assert.deepEqual(seen, { a: 1 });

  let finished = false;
  q.process('slow', async () => { await new Promise((r) => setTimeout(r, 40)); finished = true; });
  q.add('slow', {});
  const running = q.tick();
  await q.close({ timeoutMs: 1000 });
  await running;
  assert.equal(finished, true);
  assert.throws(() => q.add('slow', {}), /closed/);
  await assert.rejects(() => q.ping(), /closed/);
});

test('the bullmq driver reports a clear error when its dependency is not installed', async () => {
  await assert.rejects(() => createQueue({ driver: 'bullmq', redisUrl: 'redis://localhost:6379' }), (e) => e instanceof QueueDriverUnavailableError && /bullmq/.test(e.message));
});
