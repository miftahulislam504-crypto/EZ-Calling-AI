import test from 'node:test';
import assert from 'node:assert/strict';
import { BUSINESS_ROLES, ROLE_PERMISSIONS } from '../../packages/contracts/src/index.mjs';
import { createOwner, startTestApp, PASSWORD } from '../helpers/test-app.mjs';

const mfaOff = { REQUIRE_MFA_FOR_PRIVILEGED: 'false' };

/** Create a workspace plus one signed-in member per business role (the owner already exists). */
async function workspaceWithAllRoles(t) {
  const owner = await createOwner(t, 'owner@example.com');
  const clients = { business_owner: owner.client };
  for (const role of BUSINESS_ROLES.filter((r) => r !== 'business_owner')) {
    const c = t.client();
    await c.register(`${role.replace('_', '-')}@example.com`, role);
    const add = await owner.client.post(`/businesses/${owner.businessId}/members`, { email: `${role.replace('_', '-')}@example.com`, role });
    assert.equal(add.status, 201, `${role}: ${add.text}`);
    await c.refresh();
    await c.post('/session/switch-business', { businessId: owner.businessId });
    clients[role] = c;
  }
  return { owner, clients, businessId: owner.businessId };
}

test('every role sees exactly the permissions of the catalog after switching to the workspace', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const { clients } = await workspaceWithAllRoles(t);
    for (const role of BUSINESS_ROLES) {
      const info = await clients[role].refresh();
      const expected = [...ROLE_PERMISSIONS[role]].sort();
      // Registering the very first user would add platform permissions; only the owner in this suite is not super admin either.
      assert.deepEqual(info.permissions.filter((p) => !p.startsWith('platform.')), expected, role);
    }
  } finally { await t.close(); }
});

test('server-side enforcement matches the catalog for members, audit, and workspace settings', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const { clients, businessId } = await workspaceWithAllRoles(t);
    const probes = [
      ['members.read', (c) => c.get(`/businesses/${businessId}/members`)],
      ['audit.read', (c) => c.get(`/businesses/${businessId}/audit-logs`)],
      ['audit.verify', (c) => c.get(`/businesses/${businessId}/audit-logs/verify`)],
      ['business.update', (c) => c.patch(`/businesses/${businessId}`, { name: 'Acme Renamed' })],
      ['business.read', (c) => c.get(`/businesses/${businessId}`)],
    ];
    for (const role of BUSINESS_ROLES) {
      for (const [permission, call] of probes) {
        const r = await call(clients[role]);
        const allowed = ROLE_PERMISSIONS[role].includes(permission);
        assert.equal(r.status === 200, allowed, `${role} ${permission} -> ${r.status}`);
        if (!allowed) assert.equal(r.status, 403, `${role} ${permission}`);
      }
    }
  } finally { await t.close(); }
});

test('denied requests are recorded in the workspace audit log', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const { clients, owner, businessId } = await workspaceWithAllRoles(t);
    await clients.analyst.get(`/businesses/${businessId}/members`);
    const log = await owner.client.get(`/businesses/${businessId}/audit-logs?action=authz.denied`);
    assert.equal(log.json.items.length, 1);
    assert.equal(log.json.items[0].outcome, 'denied');
    assert.equal(log.json.items[0].metadata.permission, 'members.read');
  } finally { await t.close(); }
});

test('role assignment rules: admin cannot create owners or admins; nobody changes their own role', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const { clients, owner, businessId } = await workspaceWithAllRoles(t);
    const admin = clients.business_admin;
    const spare = t.client(); await spare.register('spare@example.com');
    for (const role of ['business_owner', 'business_admin']) {
      assert.equal((await admin.post(`/businesses/${businessId}/members`, { email: 'spare@example.com', role })).status, 403, role);
    }
    assert.equal((await admin.post(`/businesses/${businessId}/members`, { email: 'spare@example.com', role: 'agent' })).status, 201);

    const members = (await owner.client.get(`/businesses/${businessId}/members`)).json.items;
    const byEmail = (e) => members.find((m) => m.email === e);
    assert.equal((await admin.patch(`/businesses/${businessId}/members/${byEmail('owner@example.com').id}`, { role: 'analyst' })).status, 403);
    assert.equal((await admin.patch(`/businesses/${businessId}/members/${byEmail('business-admin@example.com').id}`, { role: 'business_owner' })).status, 409); // own role
    assert.equal((await admin.patch(`/businesses/${businessId}/members/${byEmail('agent@example.com').id}`, { role: 'supervisor' })).status, 200);
    assert.equal((await admin.patch(`/businesses/${businessId}/members/${byEmail('agent@example.com').id}`, { role: 'business_admin' })).status, 403);
    assert.equal((await admin.del(`/businesses/${businessId}/members/${byEmail('owner@example.com').id}`)).status, 403);
    // Non-managers cannot manage anyone.
    assert.equal((await clients.supervisor.post(`/businesses/${businessId}/members`, { email: 'x@example.com', role: 'agent' })).status, 403);
  } finally { await t.close(); }
});

test('a workspace always keeps one owner: the last owner cannot leave or be demoted', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const { owner, businessId } = await workspaceWithAllRoles(t);
    assert.equal((await owner.client.post(`/businesses/${businessId}/leave`)).json.error.code, 'CONFLICT');
    const second = t.client(); await second.register('second-owner@example.com');
    const added = await owner.client.post(`/businesses/${businessId}/members`, { email: 'second-owner@example.com', role: 'business_owner' });
    assert.equal(added.status, 201);
    // With two owners, one may demote the other and then the remaining one is protected.
    assert.equal((await owner.client.patch(`/businesses/${businessId}/members/${added.json.member.id}`, { role: 'business_admin' })).status, 200);
    assert.equal((await owner.client.post(`/businesses/${businessId}/leave`)).status, 409);
  } finally { await t.close(); }
});

test('adding someone requires an existing active account and rejects duplicates', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const owner = await createOwner(t, 'owner@example.com');
    assert.equal((await owner.client.post(`/businesses/${owner.businessId}/members`, { email: 'nobody@example.com', role: 'agent' })).status, 404);
    const p = t.client(); await p.register('person@example.com');
    assert.equal((await owner.client.post(`/businesses/${owner.businessId}/members`, { email: 'person@example.com', role: 'agent' })).status, 201);
    assert.equal((await owner.client.post(`/businesses/${owner.businessId}/members`, { email: 'person@example.com', role: 'analyst' })).status, 409);
    assert.equal((await owner.client.post(`/businesses/${owner.businessId}/members`, { email: 'person@example.com', role: 'platform_super_admin' })).status, 422);
  } finally { await t.close(); }
});

test('a removed member loses access immediately and the session falls back to another workspace', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const owner = await createOwner(t, 'owner@example.com');
    const p = t.client(); await p.register('person@example.com');
    const added = await owner.client.post(`/businesses/${owner.businessId}/members`, { email: 'person@example.com', role: 'agent' });
    await p.post('/session/switch-business', { businessId: owner.businessId });
    assert.equal((await p.get(`/businesses/${owner.businessId}`)).status, 200);
    assert.equal((await owner.client.del(`/businesses/${owner.businessId}/members/${added.json.member.id}`)).status, 200);
    assert.equal((await p.get(`/businesses/${owner.businessId}`)).status, 404);
    assert.equal((await p.refresh()).activeBusinessId, null);
  } finally { await t.close(); }
});

test('workspace creation is limited to platform administrators unless self-service registration is open', async () => {
  const t = await startTestApp({ env: { ...mfaOff, REGISTRATION_MODE: 'closed' } });
  try {
    // Closed mode: seed the first admin directly, then an ordinary user created by that admin.
    const { services } = t;
    await t.app.core.db.transaction(async () => { await services.users.create({ email: 'root@example.com', name: 'Root Admin', password: PASSWORD, platformRole: 'super_admin' }); });
    const root = t.client(); assert.equal((await root.login('root@example.com')).status, 200);
    await root.refresh();
    assert.equal((await root.post('/admin/users', { email: 'plain@example.com', name: 'Plain User', password: 'initial-passphrase-77' })).status, 201);
    const plain = t.client(); await plain.login('plain@example.com', 'initial-passphrase-77');
    await plain.post('/auth/password/change', { currentPassword: 'initial-passphrase-77', newPassword: 'another-long-passphrase-9' });
    assert.equal((await plain.post('/businesses', { name: 'Not Allowed' })).status, 403);
    assert.equal((await root.post('/businesses', { name: 'Allowed Co' })).status, 201);
  } finally { await t.close(); }
});

test('privileged roles must enrol in two-step verification before using privileged features', async () => {
  const t = await startTestApp(); // policy on (default)
  try {
    const owner = await createOwner(t, 'owner@example.com');
    const blocked = await owner.client.get(`/businesses/${owner.businessId}/members`);
    assert.equal(blocked.status, 403);
    assert.equal(blocked.json.error.code, 'MFA_ENROLLMENT_REQUIRED');
    assert.equal(owner.client.state.info.mfa.enrollmentRequired, true);
    // Non-privileged operations that do not need a role permission remain available so the user can set up MFA.
    assert.equal((await owner.client.get('/businesses')).status, 200);
    await owner.client.enableMfa();
    assert.equal((await owner.client.get(`/businesses/${owner.businessId}/members`)).status, 200);
    assert.equal(owner.client.state.info.mfa.enrollmentRequired, false);
    // Platform administration is gated the same way.
    const nonAdmin = t.client(); await nonAdmin.register('person@example.com');
    assert.equal((await nonAdmin.get('/admin/users')).status, 403);
  } finally { await t.close(); }
});

test('an unprivileged role is not forced into two-step verification, and privileged roles cannot turn it off', async () => {
  const t = await startTestApp();
  try {
    const owner = await createOwner(t, 'owner@example.com', { mfa: true });
    const agent = t.client(); await agent.register('agent@example.com');
    await owner.client.post(`/businesses/${owner.businessId}/members`, { email: 'agent@example.com', role: 'agent' });
    await agent.post('/session/switch-business', { businessId: owner.businessId });
    assert.equal((await agent.get(`/businesses/${owner.businessId}`)).status, 200);
    assert.equal(agent.state.info.mfa.enrollmentRequired, false);
    const refused = await owner.client.post('/auth/mfa/disable', { password: PASSWORD, code: '123456' });
    assert.equal(refused.status, 403);
    assert.equal(refused.json.error.code, 'MFA_REQUIRED_BY_POLICY');
    // Promoting the agent to admin makes enrolment mandatory for her.
    const members = (await owner.client.get(`/businesses/${owner.businessId}/members`)).json.items;
    await owner.client.patch(`/businesses/${owner.businessId}/members/${members.find((m) => m.email === 'agent@example.com').id}`, { role: 'business_admin' });
    assert.equal((await agent.get(`/businesses/${owner.businessId}/members`)).json.error.code, 'MFA_ENROLLMENT_REQUIRED');
  } finally { await t.close(); }
});
