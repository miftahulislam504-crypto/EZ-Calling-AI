// Phase 7: customer support requests, the public status page and the developer portal's data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DAY, advance, addMember, newOwner, startSaasApp } from '../helpers/saas-fixtures.mjs';

const base = (o) => `/businesses/${o.businessId}`;
const open = (o, over = {}) => o.client.post(`${base(o)}/support/requests`, { subject: 'Calls are not going out', category: 'technical', body: 'Since this morning no confirmation calls were placed.', ...over });

test('a support request has a number, a first-response target by priority, and a thread the customer sees without the internal notes', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const first = await open(o);
    assert.equal(first.status, 201, first.text);
    const r = first.json.request;
    assert.match(r.number, /^SUP-000001$/); assert.equal(r.status, 'waiting_on_platform'); assert.equal(r.priority, 'normal');
    assert.equal(Math.round((Date.parse(r.firstResponseDueAt) - t.clock.nowMs()) / 3_600_000), 24);
    const urgent = await open(o, { subject: 'Billing is wrong', category: 'billing', priority: 'urgent' });
    assert.equal(urgent.json.request.number, 'SUP-000002'); assert.equal(Math.round((Date.parse(urgent.json.request.firstResponseDueAt) - t.clock.nowMs()) / 3_600_000), 2);
    assert.equal((await open(o, { category: 'gossip' })).status, 422);
    assert.ok(t.services.mail.sandboxInbox().some((m) => m.kind === 'support_opened' && m.subject.startsWith('SUP-000001')), 'the support team is told');
    // the platform answers: a reply and an internal note
    const queue = (await t.admin.get('/admin/support/requests')).json.items;
    assert.equal(queue[0].number, 'SUP-000002', 'the earliest deadline is first'); assert.equal(queue[0].businessName, 'Acme Store');
    const note = await t.admin.post(`/admin/support/requests/${r.id}/messages`, { body: 'Looks like the provider circuit is open', internal: true });
    assert.equal(note.status, 201);
    const reply = await t.admin.post(`/admin/support/requests/${r.id}/messages`, { body: 'We found the cause and fixed it. Please check again.' });
    assert.equal(reply.status, 201, reply.text); assert.equal(reply.json.request.status, 'waiting_on_customer'); assert.ok(reply.json.request.firstRespondedAt);
    assert.equal(reply.json.messages.length, 3, 'the platform sees the note');
    const view = (await o.client.get(`${base(o)}/support/requests/${r.id}`)).json;
    assert.equal(view.messages.length, 2); assert.ok(view.messages.every((m) => !m.internal && !/circuit/.test(m.body)), 'internal notes never reach the customer');
    assert.equal(t.services.mail.lastSandbox('owner@acme.test', 'support_reply').subject.startsWith('SUP-000001'), true);
    assert.ok((await o.client.get(`${base(o)}/notifications`)).json.items.some((n) => n.kind === 'support_reply'));
    const back = await o.client.post(`${base(o)}/support/requests/${r.id}/messages`, { body: 'Works now, thank you' });
    assert.equal(back.json.request.status, 'waiting_on_platform');
    assert.equal((await o.client.post(`${base(o)}/support/requests/${r.id}/rating`, { satisfaction: 5 })).status, 409, 'rate after it is resolved');
    assert.equal((await o.client.post(`${base(o)}/support/requests/${r.id}/resolve`)).status, 200);
    assert.equal((await o.client.post(`${base(o)}/support/requests/${r.id}/resolve`)).status, 409);
    const rated = await o.client.post(`${base(o)}/support/requests/${r.id}/rating`, { satisfaction: 4, note: 'Quick' });
    assert.equal(rated.json.request.satisfaction, 4);
    assert.equal((await o.client.post(`${base(o)}/support/requests/${r.id}/rating`, { satisfaction: 9 })).status, 422);
    // a resolved request closes by itself after a week and then takes no replies
    await advance(t, 8 * DAY, o);
    await t.services.support.autoClose();
    assert.equal((await o.client.get(`${base(o)}/support/requests/${r.id}`)).json.request.status, 'closed');
    assert.equal((await o.client.post(`${base(o)}/support/requests/${r.id}/messages`, { body: 'more' })).status, 409);
  } finally { await t.close(); }
});

test('an unanswered request becomes overdue and is flagged; priority support halves the targets; assignment and priority changes are audited', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const plans = (await t.admin.get('/admin/billing/plans')).json.items;
    const r = (await open(o, { priority: 'high' })).json.request;
    assert.equal(Math.round((Date.parse(r.firstResponseDueAt) - t.clock.nowMs()) / 3_600_000), 8);
    await t.admin.patch(`/admin/billing/subscriptions/${o.businessId}`, { planId: plans.find((p) => p.key === 'business').id, status: 'active' });
    const fast = (await open(o, { priority: 'high', subject: 'Second one' })).json.request;
    assert.equal(Math.round((Date.parse(fast.firstResponseDueAt) - t.clock.nowMs()) / 3_600_000), 4, 'priority support answers in half the time');
    await advance(t, 9 * 3_600_000, o);
    const overdue = (await t.admin.get('/admin/support/requests?overdue=true')).json.items;
    assert.deepEqual(overdue.map((x) => x.number).sort(), ['SUP-000001', 'SUP-000002'].sort(), 'both are past their first-response time');
    const me = (await t.admin.get('/session')).json.user;
    const upd = await t.admin.patch(`/admin/support/requests/${r.id}`, { assignedTo: me.id, priority: 'urgent' });
    assert.equal(upd.status, 200, upd.text); assert.equal(upd.json.request.assignedName, 'Platform Admin'); assert.equal(upd.json.request.priority, 'urgent');
    assert.ok((await o.client.get(`${base(o)}/audit-logs`)).json.items.some((a) => a.action === 'admin.support.updated'));
    await t.admin.post(`/admin/support/requests/${r.id}/messages`, { body: 'On it' });
    const stillOverdue = (await t.admin.get('/admin/support/requests?overdue=true')).json.items.map((x) => x.number);
    assert.deepEqual(stillOverdue, ['SUP-000002'], 'answering clears the flag');
    assert.equal((await o.client.get('/admin/support/requests')).status, 403);
  } finally { await t.close(); }
});

test('support is limited to roles that may use it, and one workspace never sees another workspace\'s requests', async () => {
  const t = await startSaasApp();
  try {
    const a = await newOwner(t, 'owner@acme.test', 'Acme');
    const b = await newOwner(t, 'owner@beta.test', 'Beta');
    await t.admin.patch(`/admin/billing/subscriptions/${a.businessId}`, { planId: (await t.admin.get('/admin/billing/plans')).json.items.find((p) => p.key === 'internal').id });
    const req = (await open(a)).json.request;
    assert.equal((await b.client.get(`${base(b)}/support/requests/${req.id}`)).status, 404);
    assert.equal((await b.client.post(`${base(b)}/support/requests/${req.id}/messages`, { body: 'hi' })).status, 404);
    assert.equal((await b.client.post(`${base(b)}/support/requests/${req.id}/resolve`)).status, 404);
    assert.equal((await b.client.get(`${base(b)}/support/requests`)).json.items.length, 0);
    assert.equal((await b.client.get(`${base(a)}/support/requests`)).status, 404, 'not a member of the other workspace: its existence is not revealed');
    const agent = await addMember(t, a, 'agent@acme.test', 'agent');
    assert.equal((await agent.get(`${base(a)}/support/requests`)).status, 403);
    const dev = await addMember(t, a, 'dev@acme.test', 'developer');
    assert.equal((await open({ client: dev, businessId: a.businessId })).status, 201, 'a developer can ask for help');
    const analyst = await addMember(t, a, 'analyst@acme.test', 'analyst');
    assert.equal((await analyst.get(`${base(a)}/support/requests`)).status, 403);
  } finally { await t.close(); }
});

test('the public status page: component states follow open incidents, updates move forward only, maintenance needs a window, and no sign-in is needed', async () => {
  const t = await startSaasApp();
  try {
    const anon = t.client();
    const quiet = await anon.get('/public/status', { auth: false });
    assert.equal(quiet.status, 200, quiet.text); assert.equal(quiet.json.overall, 'operational'); assert.equal(quiet.json.components.length, 7); assert.deepEqual(quiet.json.active, []);
    const o = await newOwner(t, 'owner@acme.test');
    assert.equal((await o.client.post('/admin/status/incidents', { title: 'Check', components: ['api'], message: 'Looking at it' })).status, 403);
    const posted = await t.admin.post('/admin/status/incidents', { title: 'Calls are delayed', impact: 'major', components: ['voice_calls', 'webhooks'], message: 'We are looking into delayed calls.' });
    assert.equal(posted.status, 201, posted.text);
    t.clock.advance(20_000);
    const during = (await anon.get('/public/status', { auth: false })).json;
    const state = (id) => during.components.find((c) => c.id === id).state;
    assert.deepEqual([state('voice_calls'), state('webhooks'), state('api'), during.overall], ['partial_outage', 'partial_outage', 'operational', 'partial_outage']);
    assert.equal(during.active[0].updates.length, 1);
    const id = posted.json.incident.id;
    assert.equal((await t.admin.post(`/admin/status/incidents/${id}/updates`, { status: 'monitoring', message: 'A fix is out' })).status, 200);
    assert.equal((await t.admin.post(`/admin/status/incidents/${id}/updates`, { status: 'investigating', message: 'back again?' })).status, 409, 'an update cannot go backwards');
    assert.equal((await t.admin.post(`/admin/status/incidents/${id}/updates`, { status: 'scheduled', message: 'wrong flow' })).status, 422);
    assert.equal((await t.admin.post(`/admin/status/incidents/${id}/updates`, { status: 'resolved', message: 'All clear', impact: 'minor' })).status, 200);
    t.clock.advance(20_000);
    const after = (await anon.get('/public/status', { auth: false })).json;
    assert.equal(after.overall, 'operational'); assert.equal(after.active.length, 0);
    assert.deepEqual(after.recent[0].updates.map((u) => u.status), ['investigating', 'monitoring', 'resolved']);
    assert.equal((await t.admin.post(`/admin/status/incidents/${id}/updates`, { status: 'resolved', message: 'again' })).status, 409, 'a closed incident stays closed');
    assert.equal((await t.admin.post('/admin/status/incidents', { title: 'Bad', components: ['coffee'], message: 'no such component' })).status, 422);
    // maintenance
    assert.equal((await t.admin.post('/admin/status/incidents', { title: 'Upgrade', kind: 'maintenance', components: ['dashboard'], message: 'Planned upgrade' })).status, 422, 'a window is required');
    const from = new Date(t.clock.nowMs() + DAY).toISOString(); const until = new Date(t.clock.nowMs() + DAY + 3_600_000).toISOString();
    const m = await t.admin.post('/admin/status/incidents', { title: 'Database upgrade', kind: 'maintenance', components: ['dashboard'], message: 'Planned upgrade', scheduledFor: from, scheduledUntil: until });
    assert.equal(m.status, 201, m.text);
    t.clock.advance(20_000);
    let snap = (await anon.get('/public/status', { auth: false })).json;
    assert.equal(snap.maintenance.length, 1); assert.equal(snap.overall, 'operational', 'scheduled maintenance is a notice, not an outage');
    await t.admin.post(`/admin/status/incidents/${m.json.incident.id}/updates`, { status: 'in_progress', message: 'Started' });
    t.clock.advance(20_000);
    snap = (await anon.get('/public/status', { auth: false })).json;
    assert.deepEqual([snap.components.find((c) => c.id === 'dashboard').state, snap.overall], ['maintenance', 'maintenance']);
    assert.equal(JSON.stringify(snap).includes('owner@acme.test'), false, 'the feed carries no customer data');
  } finally { await t.close(); }
});

test('the developer portal data: the API description is built from the live routes, the changelog and plans are public', async () => {
  const t = await startSaasApp();
  try {
    const anon = t.client();
    const spec = (await anon.get('/public/openapi.json', { auth: false })).json;
    assert.ok(spec.paths['/events'].post && spec.paths['/orders'].post && spec.paths['/integrations/health'].get, 'the endpoints a website calls');
    assert.equal(spec.paths['/events'].post.idempotency, true); assert.match(spec.paths['/events'].post.authentication, /API key/);
    assert.ok(spec.paths['/events'].post.requestBody, 'request bodies are described');
    assert.ok(spec.paths['/public/status'], 'public pages are listed');
    assert.equal(Object.keys(spec.paths).some((p) => p.includes('/billing') || p.startsWith('/admin')), false, 'dashboard and administration routes stay out of the default description');
    assert.ok(spec.errors.PLAN_LIMIT_REACHED && spec.errors.VALIDATION_FAILED);
    const all = (await anon.get('/public/openapi.json?scope=all', { auth: false })).json;
    assert.ok(Object.keys(all.paths).length > Object.keys(spec.paths).length * 5); assert.ok(all.paths['/businesses/{businessId}/billing'].get);
    const log = (await anon.get('/public/changelog', { auth: false })).json;
    assert.equal(log.entries[0].version, '0.8.0'); assert.ok(log.policy.length >= 3);
    const plans = (await anon.get('/public/plans', { auth: false })).json;
    assert.deepEqual(plans.items.map((p) => p.key), ['trial', 'starter', 'growth', 'business']); assert.equal(plans.currency, 'BDT');
    assert.equal(JSON.stringify(plans).includes('internal'), false, 'the internal plan is not advertised');
    assert.equal((await anon.get('/public/openapi.json?scope=secret', { auth: false })).status, 422);
  } finally { await t.close(); }
});

test('the sign-in page configuration is public and says which mode the deployment runs in', async () => {
  const t = await startSaasApp();
  try {
    const cfg = await t.client().get('/auth/config', { auth: false });
    assert.equal(cfg.status, 200, cfg.text);
    assert.deepEqual([cfg.json.saasMode, cfg.json.statusPage, cfg.json.developerPortal], ['saas', '/status.html', '/developers.html']);
  } finally { await t.close(); }
  const p = await startSaasApp({ SAAS_MODE: 'private' });
  try { assert.equal((await p.client().get('/auth/config', { auth: false })).json.saasMode, 'private'); } finally { await p.close(); }
});
