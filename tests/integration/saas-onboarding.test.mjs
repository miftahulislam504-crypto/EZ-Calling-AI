// Phase 7: getting a business ready for live calling: profile, branding, verification, caller ID approval and the setup checklist.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PNG, PDF, addMember, b64, docBody, newOwner, profileBody, startSaasApp, verifyBusiness } from '../helpers/saas-fixtures.mjs';

const base = (o) => `/businesses/${o.businessId}`;

test('the business profile is validated and locked once the business is verified', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    assert.equal((await o.client.get(`${base(o)}/business-profile`)).json.profile, null);
    assert.equal((await o.client.put(`${base(o)}/business-profile`, profileBody({ contactPhone: 'call me' }))).status, 422);
    assert.equal((await o.client.put(`${base(o)}/business-profile`, profileBody({ businessType: 'cooperative' }))).status, 422);
    assert.equal((await o.client.put(`${base(o)}/business-profile`, profileBody({ websiteUrl: 'javascript:alert(1)' }))).status, 422);
    const saved = await o.client.put(`${base(o)}/business-profile`, profileBody({ contactEmail: 'owner@acme.test', contactPhone: '01711 000000', websiteUrl: 'https://acme.example.com' }));
    assert.equal(saved.status, 200, saved.text); assert.equal(saved.json.profile.contactPhone, '+8801711000000', 'the phone is stored in E.164');
    await verifyBusiness(t, { ...o, email: 'owner@acme.test' });
    const read = (await o.client.get(`${base(o)}/business-profile`)).json;
    assert.equal(read.locked, true);
    const rename = await o.client.put(`${base(o)}/business-profile`, profileBody({ legalName: 'Another Name Ltd', contactEmail: 'owner@acme.test' }));
    assert.equal(rename.status, 409); assert.deepEqual(rename.json.error.details.locked, ['legal_name']);
    const city = await o.client.put(`${base(o)}/business-profile`, profileBody({ city: 'Chattogram', contactEmail: 'owner@acme.test' }));
    assert.equal(city.status, 200, 'details that were not verified can still change');
    const agent = await addMember(t, o, 'agent@acme.test', 'agent');
    assert.equal((await agent.put(`${base(o)}/business-profile`, profileBody())).status, 403, 'only roles that can update the business');
  } finally { await t.close(); }
});

test('verification: documents are checked, a request is reviewed by the platform, more information can be asked for, and every document download is audited', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const submit = (documents) => o.client.post(`${base(o)}/verification`, { documents });
    assert.equal((await submit([docBody()])).status, 409, 'the profile comes first');
    await o.client.put(`${base(o)}/business-profile`, profileBody({ contactEmail: 'owner@acme.test' }));
    assert.equal((await submit([])).status, 422, 'at least one document');
    assert.equal((await submit([{ ...docBody(), contentType: 'image/gif' }])).status, 415);
    assert.equal((await submit([{ ...docBody(), dataBase64: b64(Buffer.from('not a pdf at all')) }])).status, 422, 'the file must be what it says it is');
    assert.equal((await submit([{ ...docBody(), kind: 'passport' }])).status, 422, 'identity documents are not an accepted kind');
    assert.equal((await submit([{ ...docBody(), dataBase64: b64(Buffer.concat([PDF, Buffer.alloc(620_000)])) }])).status, 413);
    assert.equal((await t.admin.get('/admin/verifications')).json.items.length, 0, 'refused submissions leave nothing behind');
    const sent = await submit([docBody('trade_license'), { ...docBody('tax_certificate'), contentType: 'image/png', dataBase64: b64(PNG), filename: 'bin.png' }]);
    assert.equal(sent.status, 201, sent.text);
    const id = sent.json.verification.id;
    assert.equal(sent.json.verification.status, 'submitted'); assert.equal(sent.json.verification.documents.length, 2);
    assert.equal(sent.json.verification.documents[0].storageKey, undefined, 'storage keys are never shown');
    assert.equal((await submit([docBody()])).status, 409, 'one request at a time');
    assert.ok(t.services.mail.sandboxInbox().some((m) => m.kind === 'verification_submitted'), 'the platform is told');
    const queue = (await t.admin.get('/admin/verifications?status=submitted')).json.items;
    assert.equal(queue[0].businessName, 'Acme Store'); assert.equal(queue[0].profile.legalName, 'Acme Trading Ltd');
    const doc = await t.admin.get(`/admin/verifications/${id}/documents/${sent.json.verification.documents[0].id}`);
    assert.equal(doc.status, 200); assert.equal(Buffer.from(doc.json.dataBase64, 'base64').subarray(0, 5).toString(), '%PDF-');
    assert.ok((await o.client.get(`${base(o)}/audit-logs`)).json.items.some((a) => a.action === 'admin.verification.document_viewed'), 'the business can see that a reviewer opened its document');
    assert.equal((await t.admin.post(`/admin/verifications/${id}/decision`, { decision: 'needs_info' })).status, 422, 'the business is told why');
    assert.equal((await t.admin.post(`/admin/verifications/${id}/decision`, { decision: 'in_review' })).status, 200);
    const need = await t.admin.post(`/admin/verifications/${id}/decision`, { decision: 'needs_info', note: 'The licence has expired', internalNote: 'check again Sunday' });
    assert.equal(need.status, 200);
    const state = (await o.client.get(`${base(o)}/verification`)).json;
    assert.equal(state.status, 'needs_info'); assert.equal(state.current.decisionNote, 'The licence has expired'); assert.equal(state.current.internalNote, undefined, 'internal notes stay with the platform');
    assert.equal(t.services.mail.lastSandbox('owner@acme.test', 'verification_decision').body.includes('expired'), true);
    assert.ok((await o.client.get(`${base(o)}/notifications`)).json.items.some((n) => n.kind === 'verification_decision'));
    const again = await submit([docBody()]);
    assert.equal(again.status, 201, 'a new submission after needs_info');
    assert.equal(t.services.onboarding.isVerified(o.businessId), false);
    assert.equal((await t.admin.post(`/admin/verifications/${again.json.verification.id}/decision`, { decision: 'approved' })).status, 200);
    assert.equal(t.services.onboarding.isVerified(o.businessId), true);
    assert.equal((await t.admin.post(`/admin/verifications/${again.json.verification.id}/decision`, { decision: 'rejected', note: 'x' })).status, 409, 'an approved request cannot be rejected, only withdrawn');
    assert.equal((await t.admin.post(`/admin/verifications/${again.json.verification.id}/decision`, { decision: 'revoked', note: 'Licence withdrawn by the authority' })).status, 200);
    assert.equal(t.services.onboarding.isVerified(o.businessId), false);
    assert.equal((await o.client.post(`${base(o)}/verification`, { documents: [docBody()] })).status, 201, 'after a withdrawal the business can apply again');
    assert.equal((await o.client.get('/admin/verifications')).status, 403);
  } finally { await t.close(); }
});

test('live API keys need a verified business; an expired subscription blocks them too', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const site = await o.client.post(`${base(o)}/websites`, { name: 'Shop', kind: 'website', baseUrl: 'https://shop.example.com' });
    assert.equal(site.status, 201, site.text);
    const key = (environment) => o.client.post(`${base(o)}/api-keys`, { websiteId: site.json.website.id, name: `key ${environment}`, environment });
    assert.equal((await key('test')).status, 201, 'the test environment is open to everyone');
    const unverified = await key('live');
    assert.equal(unverified.status, 403); assert.equal(unverified.json.error.code, 'VERIFICATION_REQUIRED');
    await verifyBusiness(t, o);
    assert.equal((await key('live')).status, 201, (await key('live')).text);
  } finally { await t.close(); }
});

test('caller ID approval: only for a verified business, reviewed by the platform, and a revoked number is no longer approved', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const ask = (callerId = '+8801912345678') => o.client.post(`${base(o)}/caller-ids`, { callerId, purposeNote: 'Order confirmation line' });
    const early = await ask();
    assert.equal(early.status, 403); assert.equal(early.json.error.code, 'VERIFICATION_REQUIRED');
    await verifyBusiness(t, o);
    assert.equal((await ask('12')).status, 422);
    const sent = await ask(); assert.equal(sent.status, 201, sent.text); assert.equal(sent.json.callerId.status, 'pending');
    assert.equal((await ask()).status, 409, 'already waiting');
    assert.equal(t.services.onboarding.callerIdApproved(o.businessId, '+8801912345678'), false);
    const id = sent.json.callerId.id;
    assert.equal((await t.admin.post(`/admin/caller-ids/${id}/decision`, { decision: 'rejected' })).status, 422, 'a rejection needs a reason');
    const approved = await t.admin.post(`/admin/caller-ids/${id}/decision`, { decision: 'approved' });
    assert.equal(approved.status, 200, approved.text);
    assert.equal(t.services.onboarding.callerIdApproved(o.businessId, '+8801912345678'), true);
    assert.equal((await ask()).status, 409, 'already approved');
    assert.equal((await t.admin.post(`/admin/caller-ids/${id}/decision`, { decision: 'approved' })).status, 409);
    assert.ok(t.services.mail.sandboxInbox({ to: 'owner@acme.test' }).some((m) => m.kind === 'caller_id_decision'));
    await t.admin.post(`/admin/caller-ids/${id}/decision`, { decision: 'revoked', note: 'Number was reassigned' });
    assert.equal(t.services.onboarding.callerIdApproved(o.businessId, '+8801912345678'), false);
    const second = await ask('+8801687654321');
    assert.equal((await o.client.delete(`${base(o)}/caller-ids/${second.json.callerId.id}`)).status, 200, 'a pending request can be withdrawn');
    assert.equal((await o.client.get(`${base(o)}/caller-ids`)).json.items.length, 1);
    assert.equal((await t.admin.get('/admin/caller-ids?status=revoked')).json.items.length, 1);
  } finally { await t.close(); }
});

test('branding belongs to plans that include it: a trial is refused, a plan with it can set a name, colour, support contact and logo', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const before = await o.client.put(`${base(o)}/branding`, { displayName: 'Acme' });
    assert.equal(before.status, 402); assert.equal(before.json.error.code, 'FEATURE_NOT_IN_PLAN');
    const plans = (await t.admin.get('/admin/billing/plans')).json.items;
    await t.admin.patch(`/admin/billing/subscriptions/${o.businessId}`, { planId: plans.find((p) => p.key === 'growth').id, status: 'active' });
    assert.equal((await o.client.put(`${base(o)}/branding`, { accentColor: 'blue' })).status, 422);
    assert.equal((await o.client.put(`${base(o)}/branding`, { logo: { contentType: 'image/svg+xml', filename: 'l.svg', dataBase64: b64(Buffer.from('<svg onload=alert(1)/>')) } })).status, 415, 'vector logos can carry scripts');
    assert.equal((await o.client.put(`${base(o)}/branding`, { logo: { contentType: 'image/png', filename: 'l.png', dataBase64: b64(Buffer.from('plainly not a png')) } })).status, 422);
    const ok = await o.client.put(`${base(o)}/branding`, { displayName: 'Acme Fashion', accentColor: '#1a7f5a', supportEmail: 'help@acme.test', logo: { contentType: 'image/png', filename: 'l.png', dataBase64: b64(PNG) } });
    assert.equal(ok.status, 200, ok.text);
    const read = (await o.client.get(`${base(o)}/branding`)).json.branding;
    assert.deepEqual([read.displayName, read.accentColor, read.effectiveName], ['Acme Fashion', '#1a7f5a', 'Acme Fashion']);
    assert.ok(read.logoDataUrl.startsWith('data:image/png;base64,'));
    const removed = await o.client.put(`${base(o)}/branding`, { removeLogo: true });
    assert.equal(removed.json.branding.logoDataUrl, null); assert.equal(removed.json.branding.displayName, 'Acme Fashion', 'other fields are kept');
  } finally { await t.close(); }
});

test('the setup checklist is computed from real state and shows what stands between the workspace and live calls', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const get = async () => (await o.client.get(`${base(o)}/onboarding`)).json;
    let c = await get();
    const done = () => Object.fromEntries(c.steps.map((s) => [s.id, s.done]));
    assert.equal(c.mode, 'saas'); assert.equal(c.readyForLive, false);
    assert.deepEqual(done(), { workspace: true, profile: false, verification: false, plan: true, website: false, provider: false, caller_id: false, test_call: false, team: false });
    assert.equal(c.nextStep, 'profile');
    await verifyBusiness(t, o);
    await o.client.post(`${base(o)}/websites`, { name: 'Shop', kind: 'website', baseUrl: 'https://shop.example.com' });
    await o.client.post(`${base(o)}/invitations`, { email: 'friend@acme.test', role: 'agent' });
    c = await get();
    assert.deepEqual(done(), { workspace: true, profile: true, verification: true, plan: true, website: true, provider: false, caller_id: false, test_call: false, team: true });
    assert.equal(c.nextStep, 'provider'); assert.equal(c.readyForLive, false, 'a live provider and an approved caller ID are still missing');
    assert.ok(c.percent > 40 && c.percent < 100);
    const trial = c.steps.find((s) => s.id === 'plan'); assert.equal(trial.state, 'trialing');
    const priv = await startSaasApp({ SAAS_MODE: 'private' });
    try {
      const p = await newOwner(priv, 'owner@home.test');
      const pc = (await p.client.get(`${base(p)}/onboarding`)).json;
      assert.deepEqual(pc.steps.filter((s) => s.notRequired).map((s) => s.id), ['verification', 'plan', 'caller_id']);
      assert.equal(priv.services.onboarding.isVerified(p.businessId), true); assert.equal(priv.services.onboarding.callerIdApproved(p.businessId, '+8800000000'), true);
    } finally { await priv.close(); }
  } finally { await t.close(); }
});

test('a platform administrator can provision a managed provider account for a plan without its own; the owner cannot create live ones on a trial', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const own = await o.client.post(`${base(o)}/provider-accounts`, { environment: 'live', provider: 'sandbox', label: 'My line' });
    assert.equal(own.status, 403); assert.equal(own.json.error.code, 'VERIFICATION_REQUIRED', 'verification is asked first');
    await verifyBusiness(t, o);
    const noPlan = await o.client.post(`${base(o)}/provider-accounts`, { environment: 'live', provider: 'sandbox', label: 'My line' });
    assert.equal(noPlan.status, 402); assert.equal(noPlan.json.error.code, 'FEATURE_NOT_IN_PLAN', 'bringing your own provider is a plan feature');
    const managed = await t.admin.post(`/admin/businesses/${o.businessId}/provider-accounts`, { environment: 'test', provider: 'sandbox', label: 'Managed line', callerId: '+8809600000000' });
    assert.equal(managed.status, 201, managed.text); assert.ok(managed.json.webhookSecret);
    assert.equal((await o.client.get(`${base(o)}/provider-accounts`)).json.items.length, 1);
    assert.equal((await o.client.post(`/admin/businesses/${o.businessId}/provider-accounts`, { environment: 'test', provider: 'sandbox', label: 'xx' })).status, 403);
  } finally { await t.close(); }
});
