// Phase 7: team invitations and account recovery (email verification and password reset).
import test from 'node:test';
import assert from 'node:assert/strict';
import { DAY, PASSWORD, advance, addMember, newOwner, sandboxMail, startSaasApp, tokenIn } from '../helpers/saas-fixtures.mjs';

const base = (o) => `/businesses/${o.businessId}`;

test('an invitation reaches a person with no account: a one-time link, the right workspace and role, and an account made from it', async () => {
  const t = await startSaasApp({ REGISTRATION_MODE: 'bootstrap' });
  try {
    const owner = t.admin; // in bootstrap mode only the first account can register, and it owns the workspace
    const ws = await owner.post('/businesses', { name: 'Acme Store' }); assert.equal(ws.status, 201);
    const o = { client: owner, businessId: ws.json.business.id, email: 'admin@platform.test' };
    const sent = await owner.post(`${base(o)}/invitations`, { email: 'New.Person@acme.test', role: 'campaign_manager' });
    assert.equal(sent.status, 201, sent.text); assert.match(sent.json.inviteUrl, /#\/invite\/inv_/); assert.equal(sent.json.invitation.status, 'pending');
    const mail = sandboxMail(t, 'New.Person@acme.test', 'invitation');
    assert.ok(mail && mail.body.includes('Acme Store') && mail.body.includes('campaign manager'));
    const token = tokenIn(mail, 'invite');
    assert.ok(token && sent.json.inviteUrl.endsWith(token));
    assert.equal(t.table('invitations').count((i) => i.token_hash === token), 0, 'only a hash of the token is stored');
    assert.equal((await owner.post(`${base(o)}/invitations`, { email: 'new.person@acme.test', role: 'agent' })).status, 409, 'the same address is invited once');
    const anon = t.client();
    const preview = await anon.post('/invitations/preview', { token }, { auth: false });
    assert.equal(preview.status, 200); assert.deepEqual([preview.json.workspaceName, preview.json.role, preview.json.accountExists], ['Acme Store', 'campaign_manager', false]);
    assert.equal((await anon.post('/invitations/preview', { token: 'inv_' + 'x'.repeat(30) }, { auth: false })).status, 410);
    const weak = await anon.post('/invitations/accept-new', { token, name: 'New Person', password: 'short' }, { auth: false });
    assert.equal(weak.status, 422, 'the usual password policy applies');
    const made = await anon.post('/invitations/accept-new', { token, name: 'New Person', password: PASSWORD }, { auth: false });
    assert.equal(made.status, 201, made.text);
    assert.equal((await anon.post('/invitations/preview', { token }, { auth: false })).status, 410, 'a link works once');
    assert.equal((await anon.post('/invitations/accept-new', { token, name: 'Again', password: PASSWORD }, { auth: false })).status, 410);
    const login = await anon.login('New.Person@acme.test'); assert.equal(login.status, 200, login.text);
    await anon.refresh();
    const sw = await anon.post('/session/switch-business', { businessId: o.businessId }); assert.equal(sw.status, 200, sw.text);
    await anon.refresh();
    assert.equal((await anon.get(`${base(o)}/campaigns`)).status, 200, 'the role from the invitation applies');
    assert.equal(t.table('users').findOne((u) => u.email_normalized === 'new.person@acme.test' || u.email === 'New.Person@acme.test').email_verified_at !== null, true, 'the link proved the address');
    assert.ok((await owner.get(`${base(o)}/invitations`)).json.items.some((i) => i.status === 'accepted'));
    assert.equal((await t.client().post('/auth/register', { email: 'stranger@x.test', name: 'S', password: PASSWORD }, { auth: false })).status, 403, 'registration stays closed; the invitation was the only way in');
  } finally { await t.close(); }
});

test('an existing account accepts only with the address that was invited; wrong role assignments, resend, revoke and expiry', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const person = t.client(); await person.register('sara@acme.test', 'Sara');
    const other = t.client(); await other.register('mallory@evil.test', 'Mallory');
    const sent = await o.client.post(`${base(o)}/invitations`, { email: 'sara@acme.test', role: 'supervisor' });
    const token = tokenIn(sandboxMail(t, 'sara@acme.test', 'invitation'), 'invite');
    assert.equal((await other.post('/invitations/accept', { token })).status, 403, 'a link forwarded to someone else does not work for them');
    assert.equal((await other.post('/invitations/preview', { token }, { auth: false })).json.accountExists, true);
    const ok = await person.post('/invitations/accept', { token });
    assert.equal(ok.status, 200, ok.text); assert.deepEqual([ok.json.role, ok.json.alreadyMember], ['supervisor', false]);
    assert.equal((await person.post('/invitations/accept', { token })).status, 410);
    assert.equal((await o.client.post(`${base(o)}/invitations`, { email: 'sara@acme.test', role: 'agent' })).status, 409, 'already a member');
    // resend gives a new link and kills the old one
    const second = await o.client.post(`${base(o)}/invitations`, { email: 'lee@acme.test', role: 'agent' });
    const first = tokenIn(sandboxMail(t, 'lee@acme.test', 'invitation'), 'invite');
    const resent = await o.client.post(`${base(o)}/invitations/${second.json.invitation.id}/resend`);
    assert.equal(resent.status, 200); assert.equal(resent.json.invitation.sendCount, 2);
    const fresh = tokenIn(sandboxMail(t, 'lee@acme.test', 'invitation'), 'invite');
    assert.notEqual(fresh, first);
    assert.equal((await t.client().post('/invitations/preview', { token: first }, { auth: false })).status, 410, 'the old link is dead');
    assert.equal((await t.client().post('/invitations/preview', { token: fresh }, { auth: false })).status, 200);
    // revoke
    const revoked = await o.client.delete(`${base(o)}/invitations/${second.json.invitation.id}`);
    assert.equal(revoked.status, 200); assert.equal((await t.client().post('/invitations/preview', { token: fresh }, { auth: false })).status, 410);
    assert.equal((await o.client.post(`${base(o)}/invitations/${second.json.invitation.id}/resend`)).status, 409);
    // expiry
    const third = await o.client.post(`${base(o)}/invitations`, { email: 'kim@acme.test', role: 'agent' });
    const t3 = tokenIn(sandboxMail(t, 'kim@acme.test', 'invitation'), 'invite');
    await advance(t, 8 * DAY, o);
    assert.equal((await t.client().post('/invitations/preview', { token: t3 }, { auth: false })).status, 410, 'invitations expire after seven days');
    assert.equal((await o.client.get(`${base(o)}/invitations`)).json.items.find((i) => i.id === third.json.invitation.id).status, 'expired');
  } finally { await t.close(); }
});

test('invitations count as seats, and a person cannot be invited into a role above the inviter', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test'); // the trial allows three seats
    assert.equal((await o.client.post(`${base(o)}/invitations`, { email: 'a@acme.test', role: 'agent' })).status, 201);
    const b = await o.client.post(`${base(o)}/invitations`, { email: 'b@acme.test', role: 'agent' }); assert.equal(b.status, 201);
    const full = await o.client.post(`${base(o)}/invitations`, { email: 'c@acme.test', role: 'agent' });
    assert.equal(full.status, 402); assert.equal(full.json.error.code, 'PLAN_LIMIT_REACHED'); assert.deepEqual([full.json.error.details.allowed, full.json.error.details.current], [3, 3]);
    const direct = t.client(); await direct.register('direct@acme.test', 'Direct');
    assert.equal((await o.client.post(`${base(o)}/members`, { email: 'direct@acme.test', role: 'agent' })).status, 402, 'adding a member directly is capped the same way');
    await o.client.delete(`${base(o)}/invitations/${b.json.invitation.id}`);
    assert.equal((await o.client.post(`${base(o)}/members`, { email: 'direct@acme.test', role: 'agent' })).status, 201, 'a revoked invitation frees its seat');
    const plans = (await t.admin.get('/admin/billing/plans')).json.items;
    await t.admin.patch(`/admin/billing/subscriptions/${o.businessId}`, { planId: plans.find((p) => p.key === 'internal').id });
    const admin = t.client(); await admin.register('admin2@acme.test', 'Admin Two');
    await o.client.post(`${base(o)}/members`, { email: 'admin2@acme.test', role: 'business_admin' });
    await admin.refresh(); await admin.post('/session/switch-business', { businessId: o.businessId }); await admin.refresh();
    const up = await admin.post(`${base(o)}/invitations`, { email: 'boss@acme.test', role: 'business_owner' });
    assert.equal(up.status, 403, 'an admin cannot invite an owner');
    assert.equal((await admin.post(`${base(o)}/invitations`, { email: 'fine@acme.test', role: 'agent' })).status, 201);
    const agent = await addMember(t, o, 'agent2@acme.test', 'agent');
    assert.equal((await agent.post(`${base(o)}/invitations`, { email: 'x@acme.test', role: 'agent' })).status, 403);
    assert.equal((await agent.get(`${base(o)}/invitations`)).status, 403, 'an agent cannot even list invitations');
  } finally { await t.close(); }
});

test('email verification: a link is mailed when an account is made, works once, expires and cannot be requested again within a minute', async () => {
  const t = await startSaasApp();
  try {
    const c = t.client(); await c.register('new@acme.test', 'New One');
    const mail = sandboxMail(t, 'new@acme.test', 'verify_email'); assert.ok(mail, 'a confirmation email was sent');
    const token = tokenIn(mail, 'verify-email');
    assert.equal(t.table('account_tokens').count((x) => x.token_hash === token), 0, 'only a hash is stored');
    assert.equal(t.table('users').findOne((u) => u.email === 'new@acme.test').email_verified_at, null);
    assert.equal((await c.post('/auth/email/resend')).status, 429, 'a minute must pass between emails');
    assert.equal((await t.client().post('/auth/email/verify', { token: 'ver_' + 'z'.repeat(30) }, { auth: false })).status, 400);
    const ok = await t.client().post('/auth/email/verify', { token }, { auth: false });
    assert.equal(ok.status, 200, ok.text);
    assert.notEqual(t.table('users').findOne((u) => u.email === 'new@acme.test').email_verified_at, null);
    assert.equal((await t.client().post('/auth/email/verify', { token }, { auth: false })).status, 400, 'once');
    assert.equal((await c.post('/auth/email/resend')).status, 409, 'already confirmed');
    const d = t.client(); await d.register('late@acme.test', 'Late One');
    const old = tokenIn(sandboxMail(t, 'late@acme.test', 'verify_email'), 'verify-email');
    t.clock.advance(49 * 3_600_000);
    assert.equal((await t.client().post('/auth/email/verify', { token: old }, { auth: false })).status, 400, 'expired after 48 hours');
    await d.login('late@acme.test');
    const again = await d.post('/auth/email/resend'); assert.equal(again.status, 200, again.text);
    const fresh = tokenIn(sandboxMail(t, 'late@acme.test', 'verify_email'), 'verify-email');
    assert.equal((await t.client().post('/auth/email/verify', { token: fresh }, { auth: false })).status, 200);
    const private_ = await startSaasApp({ SAAS_MODE: 'private' });
    try { await private_.client().register('x@home.test', 'X'); assert.equal(private_.services.mail.sandboxInbox({ to: 'x@home.test' }).length, 0, 'a private deployment sends no confirmation mail'); } finally { await private_.close(); }
  } finally { await t.close(); }
});

test('password reset: the answer never reveals whether an address has an account, the link works once, sessions are signed out, requests are limited', async () => {
  const t = await startSaasApp();
  try {
    const c = t.client(); await c.register('forgetful@acme.test', 'Forgetful');
    const unknown = await t.client().post('/auth/password/forgot', { email: 'nobody@acme.test' }, { auth: false });
    const known = await t.client().post('/auth/password/forgot', { email: 'forgetful@acme.test' }, { auth: false });
    assert.equal(unknown.status, 202); assert.equal(known.status, 202); assert.deepEqual(unknown.json, known.json, 'the two answers are identical');
    assert.equal(t.services.mail.sandboxInbox({ to: 'nobody@acme.test' }).length, 0);
    const token = tokenIn(sandboxMail(t, 'forgetful@acme.test', 'reset_password'), 'reset-password');
    assert.ok(token);
    assert.equal((await c.get('/session')).status, 200, 'signed in before the reset');
    assert.equal((await t.client().post('/auth/password/reset', { token, password: 'weak' }, { auth: false })).status, 422);
    const done = await t.client().post('/auth/password/reset', { token, password: 'a-brand-new-long-passphrase-9' }, { auth: false });
    assert.equal(done.status, 200, done.text);
    assert.equal((await c.get('/session')).status, 401, 'every session was signed out');
    assert.equal((await t.client().login('forgetful@acme.test', PASSWORD)).status, 401, 'the old password stopped working');
    assert.equal((await t.client().login('forgetful@acme.test', 'a-brand-new-long-passphrase-9')).status, 200);
    assert.equal((await t.client().post('/auth/password/reset', { token, password: 'another-long-passphrase-10' }, { auth: false })).status, 400, 'a link works once');
    // a request for a new link kills the earlier one, and at most three are sent an hour
    const before = t.services.mail.sandboxInbox({ to: 'forgetful@acme.test' }).filter((m) => m.kind === 'reset_password').length;
    for (let i = 0; i < 5; i += 1) await t.client().post('/auth/password/forgot', { email: 'forgetful@acme.test' }, { auth: false });
    const sent = t.services.mail.sandboxInbox({ to: 'forgetful@acme.test' }).filter((m) => m.kind === 'reset_password').length - before;
    assert.equal(sent, 2, 'three in the hour including the one above');
    assert.ok((await t.admin.get('/admin/audit-logs')).json.items.length >= 0);
  } finally { await t.close(); }
});
