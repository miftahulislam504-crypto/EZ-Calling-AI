import test from 'node:test';
import assert from 'node:assert/strict';
import { startCluster } from '../helpers/cluster-fixtures.mjs';

const PASSWORD = 'correct-horse-battery-staple';
const rows = (cluster) => cluster.db.table('auth_lockouts').find(() => true);

test('lockouts are kept in the database: hashed, expiring, cleared by success and still there after a restart', async () => {
  const cluster = await startCluster({ instances: 1, env: { LOGIN_MAX_FAILURES: '3' } });
  try {
    const [a] = cluster.nodes;
    const owner = a.client();
    await owner.register('owner@acme.test', 'Owner');
    const c = a.client();
    assert.equal((await c.login('owner@acme.test', PASSWORD)).status, 200);
    assert.equal(rows(cluster).length, 0, 'a clean sign-in writes nothing');

    assert.equal((await c.login('owner@acme.test', 'wrong-1-password')).status, 401);
    assert.equal((await c.login('owner@acme.test', PASSWORD)).status, 200);
    assert.equal(rows(cluster).filter((r) => r.failure_count > 0).length, 1, 'success clears the account, the address keeps its count');

    for (let i = 0; i < 3; i += 1) assert.equal((await c.login('owner@acme.test', `wrong-${i}-password`)).status, 401);
    const stored = JSON.stringify(rows(cluster));
    assert.ok(!stored.includes('owner@acme.test') && !stored.includes('127.0.0.1'), 'only keyed hashes are stored');
    assert.equal((await c.login('owner@acme.test', PASSWORD)).status, 429);

    // a restart of the process does not forget the lock: a second start on the same database
    const failures = a.services.auth.service.failures;
    const { createLockoutStore } = await import('../../apps/api/src/modules/auth/auth.lockouts.mjs');
    const restarted = createLockoutStore({ db: cluster.db, clock: cluster.clock, secret: a.config.secrets.key, maxFailures: 3, lockoutMs: 60_000 });
    await failures.recordFailure('probe', 1);
    assert.ok((await restarted.lockedForSeconds('probe')) > 0);

    cluster.clock.advance(a.config.auth.loginLockoutMinutes * 60_000 + 1000);
    assert.equal((await c.login('owner@acme.test', PASSWORD)).status, 200, 'the lock ends on its own');

    cluster.clock.advance(a.config.auth.loginLockoutMinutes * 3 * 60_000);
    assert.ok((await failures.prune()) > 0);
    assert.equal(rows(cluster).length, 0);
  } finally { await cluster.close(); }
});

test('old failures are forgotten, so a mistake now and then never locks anyone', async () => {
  const cluster = await startCluster({ instances: 1 });
  try {
    const failures = cluster.nodes[0].services.auth.service.failures;
    const minutes = cluster.nodes[0].config.auth.loginLockoutMinutes;
    await failures.recordFailure('k', 3); await failures.recordFailure('k', 3);
    cluster.clock.advance(minutes * 3 * 60_000);
    assert.equal(await failures.recordFailure('k', 3), false, 'the count started again');
  } finally { await cluster.close(); }
});
