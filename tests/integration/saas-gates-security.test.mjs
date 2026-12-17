// Phase 7: the gates that keep a workspace inside its plan, the role matrix of every new route, and isolation between workspaces.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ROLE_PERMISSIONS, roleHasPermission } from '../../packages/contracts/src/index.mjs';
import { TABLES } from '../../apps/api/src/storage/schema.mjs';
import { toJsonSchema } from '../../packages/validation/src/index.mjs';
import { DAY, PASSWORD, addMember, advance, docBody, newOwner, seedUsage, startSaasApp, verifyBusiness } from '../helpers/saas-fixtures.mjs';
import { setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';

const base = (o) => `/businesses/${o.businessId}`;
const HOUR = 3_600_000;

test('the live call gate: verification, caller ID approval, restriction, concurrency and quota each stop a live call for their own reason; the test environment is never gated', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const ent = t.services.billing.entitlements;
    const now = () => t.clock.nowMs();
    const gate = (over = {}) => ent.checkCall({ businessId: o.businessId, environment: 'live', callerId: null, activeCalls: 0, callCreatedAt: new Date(now()).toISOString(), nowMs: now(), ...over });
    assert.deepEqual(await gate({ environment: 'test' }), { ok: true }, 'the test environment is free of gates');
    assert.deepEqual(await gate(), { ok: false, action: 'cancel', reason: 'verification_required' });
    await verifyBusiness(t, o);
    assert.deepEqual(await gate(), { ok: true });
    const unapproved = await gate({ callerId: '+8801912345678' });
    assert.deepEqual([unapproved.ok, unapproved.action, unapproved.reason], [false, 'cancel', 'caller_id_not_approved']);
    const ask = await o.client.post(`${base(o)}/caller-ids`, { callerId: '+8801912345678' });
    await t.admin.post(`/admin/caller-ids/${ask.json.callerId.id}/decision`, { decision: 'approved' });
    assert.deepEqual(await gate({ callerId: '+8801912345678' }), { ok: true });
    // concurrency: the trial allows two calls at the same time
    const busy = await gate({ activeCalls: 2 });
    assert.deepEqual([busy.action, busy.reason, busy.untilMs - now()], ['hold', 'plan_concurrency', 30_000]);
    // quota: the trial includes 100 attempts
    await seedUsage(t, o.businessId, { attempts: 100 });
    const held = await gate();
    assert.deepEqual([held.ok, held.action, held.reason, held.untilMs - now()], [false, 'hold', 'plan_quota_exhausted', 15 * 60_000]);
    const stale = await gate({ callCreatedAt: new Date(now() - 25 * HOUR).toISOString() });
    assert.deepEqual([stale.action, stale.reason], ['cancel', 'plan_quota_exhausted'], 'a call held for a day is dropped, not placed days late');
    // the ledger is not charged for test usage and the hold ends with an upgrade
    await o.client.post(`${base(o)}/billing/subscription/plan`, { planKey: 'starter' });
    assert.deepEqual(await gate(), { ok: true }, 'a new plan period starts with a clean count');
    // a restricted subscription cancels the call
    await t.admin.patch(`/admin/billing/subscriptions/${o.businessId}`, { status: 'suspended' });
    assert.deepEqual(await gate(), { ok: false, action: 'cancel', reason: 'subscription_restricted' });
    await t.admin.patch(`/admin/billing/subscriptions/${o.businessId}`, { status: 'active' });
    assert.deepEqual(await gate(), { ok: true });
    // a unit with no overage price cannot be bought beyond the included amount, whatever the policy
    await o.client.patch(`${base(o)}/billing/settings`, { overagePolicy: 'allow' });
    assert.equal((await t.services.billing.entitlements.checkMessage({ businessId: o.businessId, environment: 'live', channel: 'whatsapp' })).reason, 'plan_quota_exhausted', 'Starter includes no WhatsApp messages and sells none');
    assert.deepEqual(await t.services.billing.entitlements.checkMessage({ businessId: o.businessId, environment: 'live', channel: 'sms' }), { ok: true });
    assert.deepEqual(await t.services.billing.entitlements.checkMessage({ businessId: o.businessId, environment: 'test', channel: 'whatsapp' }), { ok: true });
  } finally { await t.close(); }
});

test('with a wallet, going over the included amount is allowed only while the balance covers it; the private deployment has no gates at all', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    await verifyBusiness(t, o);
    await t.admin.post('/admin/billing/payments', { businessId: o.businessId, kind: 'wallet_topup', amountMinor: 300_000, reference: 'BANK-1' });
    await o.client.patch(`${base(o)}/billing/settings`, { billingMode: 'wallet' });
    await o.client.post(`${base(o)}/billing/subscription/plan`, { planKey: 'starter' });
    await o.client.patch(`${base(o)}/billing/settings`, { overagePolicy: 'allow' });
    const ent = t.services.billing.entitlements;
    const gate = () => ent.checkCall({ businessId: o.businessId, environment: 'live', activeCalls: 0, callCreatedAt: new Date(t.clock.nowMs()).toISOString(), nowMs: t.clock.nowMs() });
    await seedUsage(t, o.businessId, { attempts: 1100 }); // 100 over at 1.00 each
    assert.deepEqual(await gate(), { ok: true }, 'the wallet covers the overage so far');
    await seedUsage(t, o.businessId, { attempts: 200 }); // 300 over: 300 in overage, the wallet holds 100100 after the plan fee
    await t.admin.post('/admin/billing/wallet/adjust', { businessId: o.businessId, amountMinor: -100_000, note: 'drain for the test' });
    const empty = await gate();
    assert.deepEqual([empty.ok, empty.reason], [false, 'wallet_empty']);
  } finally { await t.close(); }
  const p = await startSaasApp({ SAAS_MODE: 'private' });
  try {
    const o = await newOwner(p, 'owner@home.test');
    await seedUsage(p, o.businessId, { attempts: 300 });
    assert.deepEqual(await p.services.billing.checkCall({ businessId: o.businessId, environment: 'live', callerId: '+8801000000000', activeCalls: 999, nowMs: p.clock.nowMs() }), { ok: true });
    assert.equal(p.services.billing.assertLimit(o.businessId, 'seats', 9999), undefined);
    assert.equal(p.services.billing.assertFeature(o.businessId, 'ai_agent'), undefined);
  } finally { await p.close(); }
});

test('plan limits and features are enforced where the resource is created', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const site = (name) => o.client.post(`${base(o)}/websites`, { name, kind: 'website', baseUrl: `https://${name.toLowerCase()}.example.com` });
    assert.equal((await site('One')).status, 201);
    const full = await site('Two');
    assert.equal(full.status, 402); assert.equal(full.json.error.code, 'PLAN_LIMIT_REACHED'); assert.deepEqual([full.json.error.details.limit, full.json.error.details.allowed], ['websites', 1]);
    assert.throws(() => t.services.billing.assertFeature(o.businessId, 'ai_agent'), (e) => e.code === 'FEATURE_NOT_IN_PLAN');
    assert.throws(() => t.services.billing.assertFeature(o.businessId, 'own_provider'), (e) => e.code === 'FEATURE_NOT_IN_PLAN');
    const plans = (await t.admin.get('/admin/billing/plans')).json.items;
    await t.admin.patch(`/admin/billing/subscriptions/${o.businessId}`, { planId: plans.find((p) => p.key === 'growth').id, status: 'active' });
    assert.equal((await site('Two')).status, 201, 'the Growth plan allows three websites');
    assert.equal(t.services.billing.assertFeature(o.businessId, 'ai_agent'), undefined);
    // a workspace restricted for billing cannot create live resources, but can still create test ones
    await t.admin.patch(`/admin/billing/subscriptions/${o.businessId}`, { status: 'suspended' });
    await verifyBusiness(t, o);
    const sites = (await o.client.get(`${base(o)}/websites`)).json.items;
    const live = await o.client.post(`${base(o)}/api-keys`, { websiteId: sites[0].id, name: 'live key', environment: 'live' });
    assert.equal(live.status, 402); assert.equal(live.json.error.code, 'SUBSCRIPTION_INACTIVE');
    assert.equal((await o.client.post(`${base(o)}/api-keys`, { websiteId: sites[0].id, name: 'test key', environment: 'test' })).status, 201);
  } finally { await t.close(); }
});

test('the call executor honours the plan gate: a hold keeps the call waiting without an attempt, a cancel ends it as blocked', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const original = t.services.billing.checkCall;
    let seen = null;
    t.services.billing.checkCall = async (input) => { seen = input; return { ok: false, action: 'hold', reason: 'plan_quota_exhausted', untilMs: t.clock.nowMs() + 20 * 60_000 }; };
    await v.place(1);
    await v.advance(61);
    let call = v.calls()[0];
    assert.equal(call.attemptCount, 0, 'no call was dialled while the plan said hold');
    assert.ok(!['COMPLETED', 'FAILED', 'CANCELLED'].includes(call.status), call.status);
    assert.deepEqual([seen.businessId, seen.environment, seen.callerId], [v.businessId, 'test', '+8809600000000'], 'the gate sees the workspace, the environment and the caller ID that would be used');
    t.services.billing.checkCall = async () => ({ ok: false, action: 'cancel', reason: 'subscription_restricted' });
    await v.advance(30);
    call = v.calls()[0];
    assert.equal(call.status, 'CANCELLED'); assert.equal(call.finalOutcome, 'blocked'); assert.equal(call.attemptCount, 0);
    t.services.billing.checkCall = original;
    await v.place(2);
    await v.advance(61);
    assert.ok(v.calls().some((c) => c.attemptCount >= 1), 'with the gate open the next call is dialled');
  } finally { await t.close(); }
});

function sampleValue(p) {
  if (p.enum) return p.enum.at(-1); // the last role is the least privileged, so a role assignment in the sample is never above the caller
  if (p.format === 'uuid') return randomUUID();
  if (p.format === 'email') return 'sample@example.test';
  if (p.format === 'date-time') return new Date(Date.UTC(2026, 11, 1)).toISOString();
  if (p.type === 'boolean') return true;
  if (p.type === 'integer') return Math.min(Math.max(p.minimum ?? 10, 1), p.maximum ?? 10_000_000);
  if (p.type === 'array') return p.items ? [sampleValue(p.items)] : [];
  if (p.type === 'object') return Object.fromEntries((p.required ?? []).map((k) => [k, sampleValue(p.properties[k])]));
  return 'sample text';
}
// the validators keep number and length limits out of the JSON schema, so routes with tight limits get a hand-written sample
const OVERRIDES = { '/businesses/:businessId/support/requests/:requestId/rating': { satisfaction: 3 }, '/businesses/:businessId/billing/wallet/topup': { amountMinor: 100_000 } };
const sampleBody = (schema, route) => (OVERRIDES[route?.path] ?? (schema ? sampleValue(toJsonSchema(schema)) : undefined));
const withQuery = (path, schema) => { const q = schema ? sampleBody(schema) : null; return q && Object.keys(q).length ? `${path}?${new URLSearchParams(Object.fromEntries(Object.entries(q).map(([k, v]) => [k, String(v)])))}` : path; };

test('every new workspace route enforces its permission for every role, on the server', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    await t.admin.patch(`/admin/billing/subscriptions/${o.businessId}`, { planId: (await t.admin.get('/admin/billing/plans')).json.items.find((p) => p.key === 'internal').id });
    const roles = Object.keys(ROLE_PERMISSIONS).filter((r) => r !== 'platform_super_admin' && r !== 'business_owner');
    const clients = {};
    for (const role of roles) clients[role] = await addMember(t, o, `${role}@acme.test`, role);
    const TAGS = ['Billing', 'Onboarding', 'Invitations', 'Support'];
    const routes = t.app.router.list().filter((r) => r.permission && r.fullPath.includes(':businessId') && TAGS.some((tag) => r.tags?.includes(tag)));
    assert.ok(routes.length >= 30, `expected the Phase 7 workspace routes, found ${routes.length}`);
    let checked = 0;
    for (const route of routes) {
      const path = route.fullPath.replace(':businessId', o.businessId).replace(/:(\w+)/g, (_, name) => (/Id$/.test(name) || name === 'id' ? randomUUID() : 'x'));
      for (const role of roles) {
        const r = await clients[role].raw(route.method, withQuery(path, route.query), { body: route.method === 'GET' ? undefined : (sampleBody(route.body, route) ?? {}) });
        const allowed = roleHasPermission(role, route.permission);
        if (allowed) assert.notEqual(r.status, 403, `${role} should be allowed on ${route.method} ${route.fullPath} (${route.permission}) but got ${r.status}`);
        else assert.equal(r.status, 403, `${role} must be refused on ${route.method} ${route.fullPath} (${route.permission}) but got ${r.status}`);
        checked += 1;
      }
    }
    assert.ok(checked > 200);
    // billing writes belong to the owner alone: an admin may read the invoices but not change the plan
    assert.equal(roleHasPermission('business_admin', 'billing.read'), true); assert.equal(roleHasPermission('business_admin', 'billing.manage'), false);
  } finally { await t.close(); }
});

test('every platform administration route refuses a workspace owner and accepts the platform administrator', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const routes = t.app.router.list().filter((r) => r.platformPermission && /^\/admin\/(billing|verifications|caller-ids|support|status|mail|businesses\/:targetBusinessId\/provider-accounts)/.test(r.path));
    assert.ok(routes.length >= 30, `found ${routes.length}`);
    for (const route of routes) {
      const path = route.fullPath.replace(/:(\w+)/g, (_, name) => (name === 'targetBusinessId' ? o.businessId : /Id$/.test(name) || name === 'id' ? randomUUID() : 'x'));
      const refused = await o.client.raw(route.method, withQuery(path, route.query), { body: route.method === 'GET' ? undefined : (sampleBody(route.body, route) ?? {}) });
      assert.equal(refused.status, 403, `an owner must be refused on ${route.method} ${route.fullPath} but got ${refused.status}`);
      const anon = await t.client().raw(route.method, path, { auth: false, body: route.method === 'GET' ? undefined : {} });
      assert.equal(anon.status, 401, `anonymous on ${route.method} ${route.fullPath}`);
      const admin = await t.admin.raw(route.method, withQuery(path, route.query), { body: route.method === 'GET' ? undefined : (sampleBody(route.body, route) ?? {}) });
      assert.notEqual(admin.status, 403, `the platform administrator must be allowed on ${route.method} ${route.fullPath}`);
    }
  } finally { await t.close(); }
});

test('a second workspace sees none of the first workspace\'s invoices, payments, wallet, invitations, verification, caller IDs or subscription', async () => {
  const t = await startSaasApp();
  try {
    const a = await newOwner(t, 'owner@acme.test', 'Acme'); const b = await newOwner(t, 'owner@beta.test', 'Beta');
    await verifyBusiness(t, a);
    await a.client.post(`${base(a)}/billing/subscription/plan`, { planKey: 'starter' });
    const inv = (await a.client.get(`${base(a)}/billing/invoices`)).json.items[0];
    const invite = (await a.client.post(`${base(a)}/invitations`, { email: 'friend@acme.test', role: 'agent' })).json.invitation;
    const caller = (await a.client.post(`${base(a)}/caller-ids`, { callerId: '+8801912345678' })).json.callerId;
    const verification = (await a.client.get(`${base(a)}/verification`)).json.current;
    // by id, from the other workspace
    assert.equal((await b.client.get(`${base(b)}/billing/invoices/${inv.id}`)).status, 404);
    assert.equal((await b.client.post(`${base(b)}/billing/invoices/${inv.id}/pay`, { method: 'wallet' })).status, 404);
    assert.equal((await b.client.post(`${base(b)}/invitations/${invite.id}/resend`)).status, 404);
    assert.equal((await b.client.delete(`${base(b)}/invitations/${invite.id}`)).status, 404);
    assert.equal((await b.client.delete(`${base(b)}/caller-ids/${caller.id}`)).status, 404);
    assert.equal((await b.client.get(`${base(b)}/verification/${verification.id}/documents/${verification.documents[0].id}`)).status, 404);
    // the lists
    assert.equal((await b.client.get(`${base(b)}/billing/invoices`)).json.items.length, 0);
    assert.equal((await b.client.get(`${base(b)}/invitations`)).json.items.length, 0);
    assert.equal((await b.client.get(`${base(b)}/caller-ids`)).json.items.length, 0);
    assert.equal((await b.client.get(`${base(b)}/verification`)).json.status, 'not_submitted');
    assert.equal((await b.client.get(`${base(b)}/billing`)).json.subscription.plan.key, 'trial');
    // reaching into the other workspace's paths with a member's session of this one
    for (const path of ['billing', 'billing/invoices', 'billing/wallet', 'invitations', 'caller-ids', 'verification', 'business-profile', 'onboarding']) {
      const r = await b.client.get(`${base(a)}/${path}`);
      assert.equal(r.status, 404, `${path}: ${r.status}`);
    }
    // a payment recorded for one workspace does not move another's wallet
    await t.admin.post('/admin/billing/payments', { businessId: a.businessId, kind: 'wallet_topup', amountMinor: 100_000, reference: 'A-1' });
    assert.equal((await b.client.get(`${base(b)}/billing/wallet`)).json.balanceMinor, 0);
    assert.equal((await a.client.get(`${base(a)}/billing/wallet`)).json.balanceMinor, 100_000);
    assert.equal((await b.client.post(`${base(b)}/billing/payments/${t.table('payments').find((p) => p.business_id === a.businessId)[0]?.id ?? randomUUID()}/sandbox-complete`, { outcome: 'succeeded' })).status, 404);
    void docBody; void PASSWORD; void DAY; void advance;
  } finally { await t.close(); }
});

test('the database layer refuses rows without a business_id in every Phase 7 workspace table, keeps history append-only, and never stores a secret in the clear', async () => {
  const t = await startSaasApp();
  try {
    const db = t.app.core.db;
    const TENANT = ['business_profiles', 'business_branding', 'business_verifications', 'subscriptions', 'subscription_events', 'billing_usage', 'invoices', 'invoice_lines', 'payments', 'wallet_entries', 'invitations', 'caller_id_approvals', 'support_requests', 'support_messages'];
    for (const name of TENANT) {
      const blank = Object.fromEntries(TABLES[name].columns.map((c) => [c, null]));
      await assert.rejects(() => db.transaction(async () => db.table(name).insert({ ...blank, id: randomUUID(), business_id: null })), /business_id is required/, name);
    }
    const o = await newOwner(t, 'owner@acme.test');
    await o.client.post(`${base(o)}/billing/subscription/plan`, { planKey: 'starter' });
    await o.client.post(`${base(o)}/support/requests`, { subject: 'Hello there', category: 'other', body: 'A question' });
    for (const name of ['subscription_events', 'invoice_lines', 'support_messages']) {
      const row = db.table(name).find((r) => r.business_id === o.businessId)[0];
      assert.ok(row, name);
      await assert.rejects(() => db.transaction(async () => db.table(name).update(row.id, { business_id: row.business_id })), /append-only|cannot/i, `${name} is append-only`);
      await assert.rejects(() => db.transaction(async () => db.table(name).delete(row.id)), /append-only|cannot/i, `${name} is append-only`);
    }
    const sub = db.table('subscriptions').find((s) => s.business_id === o.businessId)[0];
    await assert.rejects(() => db.transaction(async () => db.table('subscriptions').update(sub.id, { business_id: randomUUID() })), /immutable/);
    // invitation and account tokens are stored only as hashes
    await o.client.post(`${base(o)}/invitations`, { email: 'friend@acme.test', role: 'agent' });
    const inbox = t.services.mail.sandboxInbox();
    const secrets = inbox.flatMap((m) => [...m.body.matchAll(/(inv|ver|rst)_[A-Za-z0-9_-]{20,}/g)].map((x) => x[0]));
    assert.ok(secrets.length >= 2);
    for (const name of ['invitations', 'account_tokens', 'email_outbox']) for (const row of db.table(name).find()) for (const secret of secrets) assert.equal(JSON.stringify(row).includes(secret), false, `${name} holds a one-time token`);
  } finally { await t.close(); }
});
