import test from 'node:test';
import assert from 'node:assert/strict';
import { PASSWORD, createOwner, startTestApp } from '../helpers/test-app.mjs';

const mfaOff = { REQUIRE_MFA_FOR_PRIVILEGED: 'false' };

async function twoTenants(t) {
  const a = await createOwner(t, 'owner-a@example.com', { workspace: 'Alpha Store' });
  const b = await createOwner(t, 'owner-b@example.com', { workspace: 'Beta Store' });
  return { a, b };
}

test('a member of one workspace cannot read, change or list another workspace (404, not 403)', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const { a, b } = await twoTenants(t);
    const routes = [
      ['GET', `/businesses/${b.businessId}`], ['PATCH', `/businesses/${b.businessId}`, { name: 'Hijacked' }],
      ['GET', `/businesses/${b.businessId}/members`], ['POST', `/businesses/${b.businessId}/members`, { email: 'owner-a@example.com', role: 'business_admin' }],
      ['GET', `/businesses/${b.businessId}/audit-logs`], ['GET', `/businesses/${b.businessId}/audit-logs/verify`],
      ['POST', `/businesses/${b.businessId}/leave`],
    ];
    for (const [method, path, body] of routes) {
      const r = await a.client.raw(method, `/api/v1${path}`, { body });
      assert.equal(r.status, 404, `${method} ${path}`);
      assert.equal(r.json.error.code, 'NOT_FOUND');
    }
    // The other workspace is untouched, and a made-up workspace id looks identical to a real one.
    const own = await b.client.get(`/businesses/${b.businessId}`);
    assert.equal(own.json.business.name, 'Beta Store');
    const unknown = await a.client.get('/businesses/5d2b7c52-8b0e-4e0e-9f0a-1b2c3d4e5f60');
    assert.equal(unknown.status, 404);
    assert.deepEqual(unknown.json.error.message, (await a.client.get(`/businesses/${b.businessId}`)).json.error.message);
  } finally { await t.close(); }
});

test('workspace lists only include the caller\'s own memberships', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const { a, b } = await twoTenants(t);
    const list = await a.client.get('/businesses');
    assert.deepEqual(list.json.items.map((x) => x.name), ['Alpha Store']);
    assert.equal((await b.client.get('/businesses')).json.items.length, 1);
    const members = await a.client.get(`/businesses/${a.businessId}/members`);
    assert.deepEqual(members.json.items.map((m) => m.email), ['owner-a@example.com']);
  } finally { await t.close(); }
});

test('switching to a workspace you do not belong to is refused', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const { a, b } = await twoTenants(t);
    const r = await a.client.post('/session/switch-business', { businessId: b.businessId });
    assert.equal(r.status, 404);
    const ok = await a.client.post('/session/switch-business', { businessId: a.businessId });
    assert.equal(ok.json.activeBusinessId, a.businessId);
  } finally { await t.close(); }
});

test('member ids and audit data from another workspace are invisible', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const { a, b } = await twoTenants(t);
    const bMembers = (await b.client.get(`/businesses/${b.businessId}/members`)).json.items;
    // Using workspace B's member id inside workspace A's URL must not reach it.
    assert.equal((await a.client.patch(`/businesses/${a.businessId}/members/${bMembers[0].id}`, { role: 'analyst' })).status, 404);
    assert.equal((await a.client.del(`/businesses/${a.businessId}/members/${bMembers[0].id}`)).status, 404);
    const audit = await a.client.get(`/businesses/${a.businessId}/audit-logs`);
    assert.ok(audit.json.items.length > 0);
    assert.ok(audit.json.items.every((e) => e.metadata.name !== 'Beta Store'));
    const chains = new Set(t.app.core.db.table('audit_logs').find((r) => r.business_id === a.businessId).map((r) => r.chain));
    assert.deepEqual([...chains], [a.businessId]);
  } finally { await t.close(); }
});

test('clients cannot inject business_id or role through request bodies (strict schemas)', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const { a, b } = await twoTenants(t);
    const r = await a.client.patch(`/businesses/${a.businessId}`, { name: 'Renamed', id: b.businessId, status: 'suspended' });
    assert.equal(r.status, 422);
    assert.ok(r.json.error.details.some((d) => d.path === 'id'));
    const add = await a.client.post(`/businesses/${a.businessId}/members`, { email: 'owner-b@example.com', role: 'analyst', business_id: b.businessId });
    assert.equal(add.status, 422);
    assert.equal((await a.client.get('/businesses')).json.items[0].status, 'active');
  } finally { await t.close(); }
});

test('the same person can belong to two workspaces with different roles and permissions follow the active one', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const { a, b } = await twoTenants(t);
    const add = await b.client.post(`/businesses/${b.businessId}/members`, { email: 'owner-a@example.com', role: 'analyst' });
    assert.equal(add.status, 201);
    const info = await a.client.post('/session/switch-business', { businessId: b.businessId });
    assert.equal(info.json.memberships.length, 2);
    assert.ok(!info.json.permissions.includes('members.manage'));
    assert.ok(info.json.permissions.includes('analytics.read'));
    const denied = await a.client.post(`/businesses/${b.businessId}/members`, { email: 'x@example.com', role: 'agent' });
    assert.equal(denied.status, 403);
    // Back in her own workspace she is the owner again.
    const back = await a.client.post('/session/switch-business', { businessId: a.businessId });
    assert.ok(back.json.permissions.includes('members.manage'));
  } finally { await t.close(); }
});

test('the platform administrator does not get implicit access to workspace data', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const root = t.client(); await root.register('root@example.com');
    const owner = await createOwner(t, 'tenant-owner@example.com', { workspace: 'Private Co' });
    assert.equal((await root.get(`/businesses/${owner.businessId}`)).status, 404);
    assert.equal((await root.get(`/businesses/${owner.businessId}/members`)).status, 404);
    assert.equal((await root.get(`/businesses/${owner.businessId}/audit-logs`)).status, 404);
    const all = await root.get('/admin/businesses'); // platform-level view shows only workspace metadata
    assert.equal(all.status, 200);
    assert.deepEqual(Object.keys(all.json.items[0]).sort(), ['createdAt', 'id', 'locale', 'memberCount', 'name', 'slug', 'status', 'timezone', 'updatedAt']);
  } finally { await t.close(); }
});

test('a suspended workspace is blocked for its members and restored on reactivation', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const root = t.client(); await root.register('root@example.com');
    const owner = await createOwner(t, 'suspend-owner@example.com');
    assert.equal((await root.post(`/admin/businesses/${owner.businessId}/suspend`)).status, 200);
    const blocked = await owner.client.get(`/businesses/${owner.businessId}`);
    assert.equal(blocked.status, 403);
    assert.equal(blocked.json.error.code, 'BUSINESS_SUSPENDED');
    assert.equal((await root.post(`/admin/businesses/${owner.businessId}/reactivate`)).status, 200);
    assert.equal((await owner.client.get(`/businesses/${owner.businessId}`)).status, 200);
  } finally { await t.close(); }
});

test('the database layer refuses tenant rows without a business_id and cross-tenant id changes', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const { a, b } = await twoTenants(t);
    const members = t.app.core.db.table('business_members');
    await assert.rejects(() => t.app.core.db.transaction(async () => members.insert({ id: 'x', business_id: null, user_id: 'u', role: 'agent', status: 'active', invited_by: null, created_at: 't', updated_at: 't' })), /business_id is required/);
    const row = members.find((m) => m.business_id === a.businessId)[0];
    await assert.rejects(() => t.app.core.db.transaction(async () => members.update(row.id, { business_id: b.businessId })), /immutable/);
    // The same user in the same business twice violates the tenant-scoped unique constraint.
    await assert.rejects(() => t.app.core.db.transaction(async () => members.insert({ ...row, id: 'dup' })), /unique/i);
  } finally { await t.close(); }
});

test('one phone number or email in two workspaces never merges data across tenants', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const { a, b } = await twoTenants(t);
    const m = await b.client.post(`/businesses/${b.businessId}/members`, { email: 'owner-a@example.com', role: 'agent' });
    assert.equal(m.status, 201);
    // Membership rows are per workspace; removing her from B leaves A untouched.
    assert.equal((await b.client.del(`/businesses/${b.businessId}/members/${m.json.member.id}`)).status, 200);
    assert.equal((await a.client.get(`/businesses/${a.businessId}`)).status, 200);
    assert.equal((await t.client().login('owner-a@example.com', PASSWORD)).status, 200);
  } finally { await t.close(); }
});
