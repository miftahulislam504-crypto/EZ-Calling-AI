import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../../apps/api/src/app.mjs';
import { createMemoryDatabase, createDatabase } from '../../apps/api/src/storage/memory-database.mjs';
import { createRouter } from '../../apps/api/src/http/router.mjs';
import { loadConfig } from '../../packages/config/src/index.mjs';
import { createOwner, startTestApp, PASSWORD } from '../helpers/test-app.mjs';

const MAIN = path.resolve('apps/api/src/main.mjs');

function runMain(env) {
  const child = spawn(process.execPath, [MAIN], { env: { PATH: process.env.PATH, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = { stdout: '', stderr: '' };
  child.stdout.on('data', (d) => { out.stdout += d; });
  child.stderr.on('data', (d) => { out.stderr += d; });
  const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })));
  return { child, out, exited };
}
const waitFor = async (fn, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 25)); } throw new Error('timeout'); };

test('graceful shutdown lets an in-flight request finish before the server stops', async () => {
  const t = await startTestApp({ manualClock: false });
  const original = t.services.users.count;
  t.services.users.count = () => { const end = Date.now() + 250; while (Date.now() < end) { /* hold the request open */ } return original(); };
  const pending = fetch(`${t.base}/api/v1/auth/config`).then((r) => r.status);
  await new Promise((r) => setTimeout(r, 60));
  await t.close();
  assert.equal(await pending, 200);
  await assert.rejects(() => fetch(`${t.base}/health/live`)); // no longer accepting connections
});

test('the process refuses to start with an unsafe production configuration and explains why', async () => {
  const { out, exited } = runMain({ APP_ENV: 'production' });
  const { code } = await exited;
  assert.equal(code, 1);
  assert.match(out.stderr, /Invalid configuration/);
  assert.match(out.stderr, /APP_SECRET_KEY/);
});

test('the postgres store is refused clearly until its adapter is installed', async () => {
  assert.throws(() => createDatabase({ driver: 'postgres' }), /not available in this build/);
  const { out, exited } = runMain({ APP_ENV: 'local', STORE_DRIVER: 'postgres', DATABASE_URL: 'postgres://x', API_PORT: '0' });
  assert.equal((await exited).code, 1);
  assert.match(out.stderr, /Startup failed/);
});

test('the server starts as a process, answers health checks and exits cleanly on SIGTERM', async () => {
  const { child, out, exited } = runMain({ APP_ENV: 'local', API_PORT: '0', LOG_LEVEL: 'info' });
  const listening = await waitFor(() => out.stdout.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((l) => l?.msg === 'api listening'));
  const res = await fetch(`http://127.0.0.1:${listening.port}/health/ready`);
  assert.equal(res.status, 200);
  child.kill('SIGTERM');
  const { code } = await exited;
  assert.equal(code, 0);
  assert.match(out.stdout, /shutdown complete/);
  assert.match(out.stdout, /temporary key/); // local run without APP_SECRET_KEY warns
});

test('the file store persists data across restarts with owner-only permissions', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vap-store-'));
  const env = { APP_ENV: 'test', PASSWORD_SCRYPT_N: '1024', REGISTRATION_MODE: 'open', STORE_DRIVER: 'file', DATA_DIR: dir, APP_SECRET_KEY: Buffer.alloc(32, 7).toString('base64'), REQUIRE_MFA_FOR_PRIVILEGED: 'false' };
  let first = await createApp(loadConfig(env));
  let { port } = await first.listen(0);
  let res = await fetch(`http://127.0.0.1:${port}/api/v1/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'persist@example.com', name: 'Persist', password: PASSWORD }) });
  assert.equal(res.status, 201);
  await first.close();
  const file = path.join(dir, 'store.json');
  assert.ok(fs.existsSync(file));
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')).length, 0);

  const second = await createApp(loadConfig(env));
  ({ port } = await second.listen(0));
  res = await fetch(`http://127.0.0.1:${port}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'persist@example.com', password: PASSWORD }) });
  assert.equal(res.status, 200);
  await second.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('transactions are serialised and roll back completely on failure', async () => {
  const db = createMemoryDatabase();
  const users = db.table('users');
  const row = (id, email) => ({ id, email, email_normalized: email, name: id, password_hash: 'h', platform_role: null, status: 'active', must_change_password: false, email_verified_at: null, password_changed_at: 't', last_login_at: null, created_at: 't', updated_at: 't' });
  await assert.rejects(() => db.transaction(async () => { users.insert(row('1', 'a@x.io')); users.insert(row('2', 'a@x.io')); }), /unique/i);
  assert.equal(users.count(), 0); // the first insert was rolled back too
  assert.throws(() => users.insert(row('3', 'c@x.io')), /inside db.transaction/);
  const order = [];
  await Promise.all([
    db.transaction(async () => { order.push('a1'); await new Promise((r) => setTimeout(r, 20)); users.insert(row('4', 'd@x.io')); order.push('a2'); }),
    db.transaction(async () => { order.push('b1'); users.insert(row('5', 'e@x.io')); order.push('b2'); }),
  ]);
  assert.deepEqual(order, ['a1', 'a2', 'b1', 'b2']);
  assert.equal(users.count(), 2);
  assert.equal(await db.transaction(async () => db.transaction(async () => 'nested')), 'nested'); // nested calls join
  await assert.rejects(() => db.transaction(async () => users.insert({ ...row('6', 'f@x.io'), surprise: 1 })), /unknown columns/);
});

test('route registration enforces tenant-guard invariants at startup', () => {
  const r = createRouter();
  const ok = { method: 'GET', summary: 's', tags: ['t'], handler: async () => ({}) };
  assert.throws(() => r.add({ ...ok, path: '/businesses/:businessId/x' }), /no permission/);
  assert.throws(() => r.add({ ...ok, path: '/things', permission: 'business.read' }), /without :businessId/);
  assert.throws(() => r.add({ ...ok, path: '/things', platformPermission: 'platform.users.read', auth: 'public' }), /public and permissioned/);
  r.add({ ...ok, path: '/businesses/:businessId/x', permission: 'business.read' });
  assert.throws(() => r.add({ ...ok, path: '/businesses/:businessId/x', permission: 'business.read' }), /duplicate/);
});

test('every registered route is documented, permissioned or explicitly public, and rate limited', async () => {
  const t = await startTestApp();
  try {
    const routes = t.app.router.list();
    assert.ok(routes.length >= 30);
    for (const r of routes) {
      assert.ok(r.summary && r.tags?.length, `${r.method} ${r.fullPath} needs a summary and tags`);
      if (r.fullPath.includes(':businessId')) assert.ok(r.permission, r.fullPath);
      if (r.auth === 'public') assert.ok(!r.permission && !r.platformPermission, r.fullPath);
    }
    const publicApi = routes.filter((r) => r.auth === 'public' && !r.raw).map((r) => `${r.method} ${r.path}`).sort();
    // Phase 3 adds two public routes: provider callbacks (authenticated by their signature) and signed audio links (authenticated by an expiring signature).
    // Phase 7 adds the public pages' data (status, plans, changelog, API description), the one-time-link flows (invitation preview and acceptance, email
    // verification, password reset: each authenticated by a single-use token), payment gateway callbacks (authenticated by the gateway signature) and the connector inbound address (authenticated by the connector's own signature or secret).
    // Phase 8 part 4 adds one more public page's data: the SDK catalogue.
    assert.deepEqual(publicApi, [
      'GET /auth/config', 'GET /media/audio/:audioId', 'GET /public/changelog', 'GET /public/openapi.json', 'GET /public/plans', 'GET /public/sdks', 'GET /public/status',
      'POST /auth/email/verify', 'POST /auth/login', 'POST /auth/mfa/verify', 'POST /auth/password/forgot', 'POST /auth/password/reset', 'POST /auth/register',
      'POST /connector-inbound/:connectorId', 'POST /invitations/accept-new', 'POST /invitations/preview', 'POST /payment-webhooks/:gateway', 'POST /provider-webhooks/:accountId',
    ]);
    for (const r of routes.filter((x) => x.auth === 'public' && x.method === 'POST')) assert.equal(r.rateLimit, /^\/(provider|payment)-webhooks|^\/connector-inbound/.test(r.path) ? 'apikey' : 'auth', r.fullPath);
  } finally { await t.close(); }
});

test('maintenance purges long-ended sessions and expired MFA challenges', async () => {
  const t = await startTestApp();
  try {
    const owner = await createOwner(t, 'owner@example.com');
    await owner.client.post('/auth/logout');
    await t.client().login('owner@example.com');
    assert.equal(t.app.core.db.table('sessions').count(), 2);
    t.clock.advance(2 * 86_400_000);
    assert.equal(await t.services.auth.sessions.purgeExpired(), 2); // both ended more than a day ago (signed out, and idle expired)
    assert.equal(t.app.core.db.table('sessions').count(), 0);
    await t.app.core.queue.idle();
  } finally { await t.close(); }
});
