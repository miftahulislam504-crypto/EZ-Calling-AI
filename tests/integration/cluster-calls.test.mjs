import test from 'node:test';
import assert from 'node:assert/strict';
import { startCluster, setupClusterWorkspace as setup } from '../helpers/cluster-fixtures.mjs';
import { settle } from '../helpers/integration-fixtures.mjs';

test('the same event sent to two instances at the same moment makes one order and one call', async () => {
  const cluster = await startCluster({ instances: 2 });
  try {
    const s = await setup(cluster);
    const sends = await Promise.all([s.place(s.apis[0], 1), s.place(s.apis[1], 1), s.place(s.apis[0], 1), s.place(s.apis[1], 1)]);
    assert.ok(sends.every((r) => r.status === 202 || r.status === 200), `statuses ${sends.map((r) => r.status)}`);
    assert.equal(s.rows('orders').length, 1, 'one order');
    assert.equal(s.rows('calls').length, 1, 'one call');
    await s.advance(61); await s.advance(5);
    assert.equal(s.rows('calls').length, 1);
    assert.equal(s.rows('call_attempts').length, 1, 'dialed once');
    assert.equal(s.rows('calls')[0].final_outcome, 'confirmed');
  } finally { await cluster.close(); }
});

test('a burst split between two instances is dialed once per customer, and both instances do work', async () => {
  const cluster = await startCluster({ instances: 2 });
  try {
    const s = await setup(cluster);
    const total = 40;
    for (let start = 0; start < total; start += 10) {
      await Promise.all(Array.from({ length: 10 }, (_, k) => s.place(s.apis[(start + k) % 2], start + k + 1)));
    }
    assert.equal(s.rows('orders').length, total);
    await s.advance(61);
    for (let i = 0; i < 12 && s.rows('calls', (c) => !c.final_outcome).length > 0; i += 1) await s.advance(1);
    const calls = s.rows('calls');
    const attempts = s.rows('call_attempts');
    assert.equal(calls.length, total);
    assert.equal(new Set(attempts.map((x) => x.call_id)).size, total, 'every call was dialed');
    assert.equal(attempts.length, total, 'no call was dialed twice');
    assert.equal(calls.filter((c) => c.final_outcome === 'confirmed').length, total);
    assert.ok((cluster.queue.handled['api-1'] ?? 0) > 0 && (cluster.queue.handled['api-2'] ?? 0) > 0, `both instances ran jobs: ${JSON.stringify(cluster.queue.handled)}`);
  } finally { await cluster.close(); }
});

test('when one instance stops in the middle of the work, the other finishes it with no call lost or repeated', async () => {
  const cluster = await startCluster({ instances: 2 });
  try {
    const s = await setup(cluster);
    const total = 24;
    await Promise.all(Array.from({ length: total }, (_, k) => s.place(s.apis[k % 2], k + 1)));
    await s.advance(61);
    await cluster.nodes[0].close(); // instance 1 is stopped by a deployment
    for (let i = 0; i < 14 && s.rows('calls', (c) => !c.final_outcome).length > 0; i += 1) {
      cluster.clock.advance(60_000);
      await cluster.nodes[1].services.calls.tick(); await cluster.queue.base.idle(); await s.sandbox(cluster.nodes[1]).idle(); await settle(cluster.nodes[1]);
    }
    const calls = s.rows('calls'); const attempts = s.rows('call_attempts');
    assert.equal(calls.length, total);
    assert.equal(calls.filter((c) => c.final_outcome === 'confirmed').length, total, 'every call reached its outcome');
    assert.equal(new Set(attempts.map((x) => x.call_id)).size, attempts.length, 'no call was dialed twice');
    // the new work after the stop is accepted by instance 2 as before
    assert.equal((await s.place(s.apis[1], 99)).status, 202);
  } finally { await cluster.close(); }
});

test('invoice numbers stay unique when two instances issue them at the same time', async () => {
  const cluster = await startCluster({ instances: 2 });
  try {
    const [a, b] = cluster.nodes;
    const issue = (node) => node.app.core.db.transaction(async () => node.services.billing.settings.nextInvoiceNumber());
    const numbers = await Promise.all(Array.from({ length: 30 }, (_, i) => issue(i % 2 ? b : a)));
    assert.equal(new Set(numbers).size, 30, 'no number was used twice');
  } finally { await cluster.close(); }
});
