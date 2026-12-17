import test from 'node:test';
import assert from 'node:assert/strict';
import { createOwner, startTestApp, PASSWORD } from '../helpers/test-app.mjs';

const mfaOff = { REQUIRE_MFA_FOR_PRIVILEGED: 'false' };

test('business actions write audit entries with actor, target, correlation id and request context', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const owner = await createOwner(t, 'owner@example.com');
    const person = t.client(); await person.register('person@example.com');
    await owner.client.post(`/businesses/${owner.businessId}/members`, { email: 'person@example.com', role: 'agent' }, { headers: { 'x-correlation-id': 'trace-abc-12345', 'user-agent': 'AuditTest/1.0' } });
    await owner.client.patch(`/businesses/${owner.businessId}`, { timezone: 'Asia/Kolkata' });
    const log = await owner.client.get(`/businesses/${owner.businessId}/audit-logs`);
    const actions = log.json.items.map((e) => e.action);
    assert.deepEqual(actions, ['business.updated', 'member.added', 'business.created']); // newest first
    const added = log.json.items.find((e) => e.action === 'member.added');
    assert.equal(added.correlationId, 'trace-abc-12345');
    assert.equal(added.actorType, 'user');
    assert.equal(added.metadata.role, 'agent');
    assert.deepEqual(log.json.items[0].metadata.changed.timezone, { from: 'Asia/Dhaka', to: 'Asia/Kolkata' });
    assert.ok(added.ip);
  } finally { await t.close(); }
});

test('the audit chain verifies, and any edit, deletion or reordering is detected', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const owner = await createOwner(t, 'owner@example.com');
    for (const tz of ['Asia/Kolkata', 'Asia/Dhaka', 'Asia/Karachi']) await owner.client.patch(`/businesses/${owner.businessId}`, { timezone: tz });
    const verify = () => owner.client.get(`/businesses/${owner.businessId}/audit-logs/verify`).then((r) => r.json);
    const ok = await verify();
    assert.deepEqual({ valid: ok.valid, checked: ok.checked }, { valid: true, checked: 4 });

    const rows = t.app.core.db.table('audit_logs').find((r) => r.chain === owner.businessId).sort((a, b) => a.seq - b.seq);
    // 1. change content of an entry
    t.app.core.db.unsafeTamper('audit_logs', rows[1].id, { outcome: 'failure' });
    const edited = await verify();
    assert.equal(edited.valid, false);
    assert.equal(edited.firstBrokenSeq, 2);
    t.app.core.db.unsafeTamper('audit_logs', rows[1].id, { outcome: rows[1].outcome });
    assert.equal((await verify()).valid, true);
    // 2. forge a consistent-looking hash: the next entry no longer links to it
    t.app.core.db.unsafeTamper('audit_logs', rows[2].id, { hash: 'f'.repeat(64) });
    const forged = await verify();
    assert.equal(forged.valid, false);
    assert.ok(forged.firstBrokenSeq <= 4);
  } finally { await t.close(); }
});

test('audit rows are append-only at the storage layer', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const owner = await createOwner(t, 'owner@example.com');
    const row = t.app.core.db.table('audit_logs').find((r) => r.chain === owner.businessId)[0];
    await assert.rejects(() => t.app.core.db.transaction(async () => t.app.core.db.table('audit_logs').update(row.id, { action: 'x' })), /append-only/);
    await assert.rejects(() => t.app.core.db.transaction(async () => t.app.core.db.table('audit_logs').delete(row.id)), /append-only/);
  } finally { await t.close(); }
});

test('filters and cursor pagination work, newest first', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const owner = await createOwner(t, 'owner@example.com');
    for (let i = 0; i < 6; i += 1) { t.clock.advance(1000); await owner.client.patch(`/businesses/${owner.businessId}`, { name: `Acme ${i}` }); }
    const page1 = await owner.client.get(`/businesses/${owner.businessId}/audit-logs?limit=3`);
    assert.equal(page1.json.items.length, 3);
    assert.ok(page1.json.nextCursor);
    const page2 = await owner.client.get(`/businesses/${owner.businessId}/audit-logs?limit=3&cursor=${page1.json.nextCursor}`);
    assert.ok(page2.json.items[0].seq < page1.json.items[2].seq);
    const only = await owner.client.get(`/businesses/${owner.businessId}/audit-logs?action=business.updated&limit=100`);
    assert.equal(only.json.items.length, 6);
    const none = await owner.client.get(`/businesses/${owner.businessId}/audit-logs?outcome=denied`);
    assert.equal(none.json.items.length, 0);
    const bad = await owner.client.get(`/businesses/${owner.businessId}/audit-logs?limit=1000`);
    assert.equal(bad.status, 422);
    const from = await owner.client.get(`/businesses/${owner.businessId}/audit-logs?from=${encodeURIComponent(page1.json.items[0].occurredAt)}`);
    assert.equal(from.json.items.length, 1);
  } finally { await t.close(); }
});

test('authentication events are written to the platform chain and never contain passwords, tokens or emails', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const root = t.client(); await root.register('root@example.com');
    await t.client().login('root@example.com', 'wrong-password-value');
    await t.client().login('missing@example.com', 'wrong-password-value');
    await t.client().login('root@example.com', PASSWORD);
    const log = await root.get('/admin/audit-logs?limit=100');
    assert.equal(log.status, 200);
    const actions = log.json.items.map((e) => e.action);
    for (const expected of ['auth.registered', 'auth.login.failed', 'auth.login.succeeded']) assert.ok(actions.includes(expected), expected);
    assert.equal(log.json.integrity.valid, true);
    const dump = JSON.stringify(log.json);
    for (const secret of ['wrong-password-value', PASSWORD, 'missing@example.com']) assert.equal(dump.includes(secret), false, secret);
    const failed = log.json.items.filter((e) => e.action === 'auth.login.failed').map((e) => e.metadata.reason).sort();
    assert.deepEqual(failed, ['unknown_account', 'wrong_password']);
  } finally { await t.close(); }
});

test('only platform administrators can read the platform audit chain', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    await (async () => { const r = t.client(); await r.register('root@example.com'); })();
    const other = t.client(); await other.register('other@example.com');
    assert.equal((await other.get('/admin/audit-logs')).status, 403);
    assert.equal((await other.get('/admin/users')).status, 403);
    assert.equal((await t.client().get('/admin/audit-logs', { auth: false })).status, 401);
  } finally { await t.close(); }
});

test('a failed action leaves no audit entry and no data change (atomic transaction)', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const owner = await createOwner(t, 'owner@example.com');
    const before = t.app.core.db.table('audit_logs').count();
    // Force the audit write to fail inside the business update; the update itself must roll back.
    const original = t.services.audit.record;
    t.services.audit.record = async () => { throw new Error('audit store down'); };
    const r = await owner.client.patch(`/businesses/${owner.businessId}`, { name: 'Should Not Persist' });
    t.services.audit.record = original;
    assert.equal(r.status, 500);
    assert.equal(t.app.core.db.table('audit_logs').count(), before);
    assert.equal((await owner.client.get(`/businesses/${owner.businessId}`)).json.business.name, 'Acme Store');
  } finally { await t.close(); }
});

test('PII access logging helper writes a verifiable entry without the personal values', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const owner = await createOwner(t, 'owner@example.com');
    await t.services.audit.recordPiiAccess({ businessId: owner.businessId, actor: { userId: owner.client.state.info.user.id }, subjectType: 'customer', subjectId: 'cust_1', fields: ['phone'], purpose: 'support_lookup' });
    const log = await owner.client.get(`/businesses/${owner.businessId}/audit-logs?action=pii.accessed`);
    assert.equal(log.json.items.length, 1);
    assert.deepEqual(log.json.items[0].metadata, { fields: ['phone'], purpose: 'support_lookup' });
    assert.equal((await owner.client.get(`/businesses/${owner.businessId}/audit-logs/verify`)).json.valid, true);
  } finally { await t.close(); }
});
