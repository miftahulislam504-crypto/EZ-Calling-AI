import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ROLE_PERMISSIONS, roleHasPermission } from '../../packages/contracts/src/index.mjs';
import { TABLES } from '../../apps/api/src/storage/schema.mjs';
import { toJsonSchema } from '../../packages/validation/src/index.mjs';
import { createOwner, startTestApp } from '../helpers/test-app.mjs';
import { setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';

const PHASE4_TABLES = ['agents', 'agent_presence', 'agent_state_events', 'agent_transfers', 'routing_policies', 'alert_settings', 'incidents', 'incident_events', 'retention_policies', 'data_requests'];

test('a second workspace sees none of the first workspace\'s agents, transfers, incidents, privacy requests or live calls', async () => {
  const t = await startVoiceApp();
  try {
    const a = await setupVoice(t);
    const b = await createOwner(t, 'owner-b@example.com', { workspace: 'Beta Store' });
    const agent = (await a.owner.client.post(`/businesses/${a.businessId}/agents`, { name: 'Alpha Agent', phone: '+8801710000001' })).json.agent;
    await a.owner.client.post(`/businesses/${a.businessId}/agents/${agent.id}/presence`, { action: 'online' });
    await a.place(2); await a.advance(61);
    const incident = (await a.owner.client.post(`/businesses/${a.businessId}/incidents`, { title: 'Alpha only', severity: 'info' })).json.incident;
    const customerId = (await a.owner.client.get(`/businesses/${a.businessId}/customers`)).json.items[0].id;
    await a.owner.client.get(`/businesses/${a.businessId}/customers/${customerId}/export`);

    // another workspace's id in the path is a 404, never a 403 and never data
    for (const [method, path, body] of [
      ['GET', `/businesses/${a.businessId}/agents`], ['GET', `/businesses/${a.businessId}/monitor/live`], ['GET', `/businesses/${a.businessId}/monitor/failures`],
      ['GET', `/businesses/${a.businessId}/incidents`], ['GET', `/businesses/${a.businessId}/agent-transfers`], ['GET', `/businesses/${a.businessId}/privacy/requests`],
      ['POST', `/businesses/${a.businessId}/monitor/controls/pause`, { paused: true }], ['POST', `/businesses/${a.businessId}/monitor/controls/drain`, { environment: 'test' }],
      ['GET', `/businesses/${a.businessId}/customers/${customerId}/export`], ['POST', `/businesses/${a.businessId}/customers/${customerId}/erase`, { confirm: 'ERASE' }],
    ]) {
      const r = await b.client.raw(method, `/api/v1${path}`, { body });
      assert.equal(r.status, 404, `${method} ${path} -> ${r.status}`);
    }
    // the first workspace's ids used inside the second workspace find nothing
    const own = `/businesses/${b.businessId}`;
    for (const [method, path, body] of [
      ['PATCH', `${own}/agents/${agent.id}`, { name: 'Taken Over' }], ['POST', `${own}/agents/${agent.id}/archive`], ['POST', `${own}/agents/${agent.id}/presence`, { action: 'offline' }], ['GET', `${own}/agents/${agent.id}/history`],
      ['GET', `${own}/incidents/${incident.id}`], ['POST', `${own}/incidents/${incident.id}/resolve`, {}], ['POST', `${own}/incidents/${incident.id}/notes`, { message: 'hello' }],
      ['GET', `${own}/customers/${customerId}/export`], ['POST', `${own}/customers/${customerId}/erase`, { confirm: 'ERASE' }],
    ]) {
      const r = await b.client.raw(method, `/api/v1${path}`, { body });
      assert.equal(r.status, 404, `${method} ${path} -> ${r.status}`);
    }
    // the second workspace's own lists are empty
    assert.equal((await b.client.get(`${own}/agents`)).json.items.length, 0);
    assert.equal((await b.client.get(`${own}/incidents`)).json.items.length, 0);
    assert.equal((await b.client.get(`${own}/agent-transfers`)).json.items.length, 0);
    assert.equal((await b.client.get(`${own}/privacy/requests`)).json.items.length, 0);
    assert.equal((await b.client.get(`${own}/monitor/live`)).json.active.length, 0);
    assert.equal((await b.client.get(`${own}/monitor/failures`)).json.items.length, 0);
    // and nothing of the first workspace changed
    assert.equal((await a.owner.client.get(`/businesses/${a.businessId}/agents`)).json.items[0].name, 'Alpha Agent');
    assert.equal((await a.owner.client.get(`/businesses/${a.businessId}/incidents/${incident.id}`)).json.incident.status, 'open');
  } finally { await t.close(); }
});

/** A body that passes the route's own schema, so the request reaches the permission check (the pipeline validates before it authorizes). */
function sampleBody(schema) {
  if (!schema) return undefined;
  const js = toJsonSchema(schema);
  const out = {};
  for (const key of js.required ?? []) {
    const p = js.properties[key];
    out[key] = p.enum ? p.enum[0] : p.format === 'uuid' ? randomUUID() : p.type === 'boolean' ? true : p.type === 'integer' ? 10 : p.type === 'object' ? {} : p.type === 'array' ? [] : 'sample text';
  }
  return out;
}

test('the same phone number can belong to an agent in two workspaces, but an agent cannot be linked to someone outside the workspace', async () => {
  const t = await startVoiceApp();
  try {
    const a = await setupVoice(t);
    const b = await createOwner(t, 'owner-b@example.com', { workspace: 'Beta Store' });
    assert.equal((await a.owner.client.post(`/businesses/${a.businessId}/agents`, { name: 'Shared Phone', phone: '+8801710000001' })).status, 201);
    assert.equal((await b.client.post(`/businesses/${b.businessId}/agents`, { name: 'Shared Phone', phone: '+8801710000001' })).status, 201, 'unique per workspace, not across');
    const outsider = t.client(); await outsider.register('outsider@example.com', 'Outsider');
    const outsiderId = t.app.core.db.table('users').find((u) => u.email === 'outsider@example.com')[0].id;
    const linked = await b.client.post(`/businesses/${b.businessId}/agents`, { name: 'Linked', phone: '+8801710000002', userId: outsiderId });
    assert.equal(linked.status, 422, 'a user who is not a member cannot be linked');
  } finally { await t.close(); }
});

test('the database layer refuses rows without a business_id in every Phase 4 table, and refuses to move a row to another workspace', async () => {
  const t = await startTestApp({ env: { REQUIRE_MFA_FOR_PRIVILEGED: 'false' } });
  try {
    const a = await createOwner(t, 'owner-a@example.com'); const b = await createOwner(t, 'owner-b@example.com');
    const db = t.app.core.db;
    for (const name of PHASE4_TABLES) {
      const table = db.table(name);
      const blank = Object.fromEntries(TABLES[name].columns.map((c) => [c, null]));
      await assert.rejects(() => db.transaction(async () => table.insert({ ...blank, id: randomUUID(), business_id: null })), /business_id is required/, name);
    }
    await a.client.post(`/businesses/${a.businessId}/incidents`, { title: 'Alpha incident', severity: 'info' });
    const row = db.table('incidents').find((i) => i.business_id === a.businessId)[0];
    await assert.rejects(() => db.transaction(async () => db.table('incidents').update(row.id, { business_id: b.businessId })), /immutable/);
  } finally { await t.close(); }
});

test('append-only history tables reject edits and deletes', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const agent = (await v.owner.client.post(`/businesses/${v.businessId}/agents`, { name: 'History', phone: '+8801710000001' })).json.agent;
    await v.owner.client.post(`/businesses/${v.businessId}/agents/${agent.id}/presence`, { action: 'online' });
    const db = t.app.core.db; const table = db.table('agent_state_events');
    const row = table.find((e) => e.agent_id === agent.id)[0];
    await assert.rejects(() => db.transaction(async () => table.update(row.id, { to_state: 'BUSY' })), /append-only|cannot/i);
    await assert.rejects(() => db.transaction(async () => table.delete(row.id)), /append-only|cannot/i);
  } finally { await t.close(); }
});

test('every Phase 4 route enforces its permission for every role, on the server', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const roles = Object.keys(ROLE_PERMISSIONS).filter((r) => r !== 'platform_super_admin' && r !== 'business_owner');
    const clients = {};
    for (const role of roles) {
      const c = t.client(); const email = `${role}@example.com`;
      await c.register(email, role);
      assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/members`, { email, role })).status, 201, role);
      await c.refresh(); await c.post('/session/switch-business', { businessId: v.businessId });
      clients[role] = c;
    }
    const routes = t.app.router.list().filter((r) => ['Agents', 'Monitor', 'Privacy'].some((tag) => r.tags?.includes(tag)) && !/\/monitor\/stream$/.test(r.fullPath));
    assert.ok(routes.length >= 40, `expected the Phase 4 routes, found ${routes.length}`);
    let checked = 0;
    for (const route of routes) {
      const path = route.fullPath.replace(':businessId', v.businessId).replace(/:(\w+)/g, (_, name) => (/Id$/.test(name) ? randomUUID() : 'x'));
      for (const role of roles) {
        const r = await clients[role].raw(route.method, path, { body: route.method === 'GET' ? undefined : (sampleBody(route.body) ?? {}) });
        const allowed = roleHasPermission(role, route.permission);
        if (allowed) assert.notEqual(r.status, 403, `${role} should be allowed on ${route.method} ${route.fullPath} (${route.permission}) but got ${r.status}`);
        else assert.equal(r.status, 403, `${role} must be refused on ${route.method} ${route.fullPath} (${route.permission}) but got ${r.status}`);
        checked += 1;
      }
    }
    assert.ok(checked > 200);
  } finally { await t.close(); }
});
