import test from 'node:test';
import assert from 'node:assert/strict';
import { BUSINESS_ROLES } from '../../packages/contracts/src/index.mjs';
import { PASSWORD, createOwner, startTestApp } from '../helpers/test-app.mjs';
import { mfaOff, phoneFor, setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';

async function membersOf(t, v) {
  const clients = { business_owner: v.owner.client };
  for (const role of BUSINESS_ROLES.filter((r) => r !== 'business_owner')) {
    const c = t.client();
    const email = `${role.replace('_', '-')}@example.com`;
    await c.register(email, role);
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/members`, { email, role })).status, 201, role);
    await c.refresh(); await c.post('/session/switch-business', { businessId: v.businessId });
    clients[role] = c;
  }
  return clients;
}

// ---- customers and consent

test('customers are listed with masked numbers, and opening one is recorded as access to personal data', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1);
    const list = await v.owner.client.get(`/businesses/${v.businessId}/customers`);
    assert.equal(list.status, 200); assert.equal(list.json.items.length, 1);
    assert.ok(!list.text.includes(phoneFor(1)), 'masked'); assert.equal(list.json.items[0].consent.transactional, 'granted'); assert.equal(list.json.items[0].consent.promotional, 'none');
    const detail = await v.owner.client.get(`/businesses/${v.businessId}/customers/${list.json.items[0].id}`);
    assert.equal(detail.status, 200); assert.equal(detail.json.consents[0].basis, 'order_relationship'); assert.equal(detail.json.timeline.length, 1);
    const audit = t.app.core.db.table('audit_logs').find((a) => a.action === 'pii.accessed');
    assert.ok(audit.some((a) => a.target_type === 'customer'), 'the access was logged');
    const search = await v.owner.client.get(`/businesses/${v.businessId}/customers?search=rahim`);
    assert.equal(search.json.items.length, 1);
    assert.equal((await v.owner.client.get(`/businesses/${v.businessId}/customers?search=nobody`)).json.items.length, 0);
  } finally { await t.close(); }
});

test('withdrawing consent from the dashboard blocks the next call; granting it again allows a new one', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1);
    const id = (await v.owner.client.get(`/businesses/${v.businessId}/customers`)).json.items[0].id;
    const off = await v.owner.client.post(`/businesses/${v.businessId}/customers/${id}/consent`, { purpose: 'transactional', granted: false, note: 'Asked on the phone' });
    assert.equal(off.status, 201); assert.equal(off.json.consent.status, 'withdrawn');
    await v.advance(61);
    assert.equal(v.calls()[0].holdReason, 'no_consent'); assert.equal(v.calls()[0].finalOutcome, 'blocked');
    await v.owner.client.post(`/businesses/${v.businessId}/customers/${id}/consent`, { purpose: 'transactional', granted: true });
    const restart = await v.owner.client.post(`/businesses/${v.businessId}/orders/${v.calls()[0].orderId}/confirmation-call`, {});
    assert.equal(restart.status, 201, restart.text);
    await v.drive();
    assert.equal(v.calls().find((c) => c.id === restart.json.call.id).finalOutcome, 'confirmed');
    const history = (await v.owner.client.get(`/businesses/${v.businessId}/customers/${id}`)).json.consents;
    assert.ok(history.length >= 3, 'consent history is kept, not overwritten');
  } finally { await t.close(); }
});

test('a customer can prefer a calling window, and a call outside it waits', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1);
    const id = (await v.owner.client.get(`/businesses/${v.businessId}/customers`)).json.items[0].id;
    const r = await v.owner.client.patch(`/businesses/${v.businessId}/customers/${id}/contact-window`, { start: '19:00', end: '21:00' });
    assert.equal(r.status, 200); assert.deepEqual(r.json.customer.preferredWindow, { start: '19:00', end: '21:00' });
    await v.advance(61); // 17:01 in Dhaka is 11:01Z
    assert.equal(v.calls()[0].holdReason, 'customer_window'); assert.equal(v.calls()[0].attemptCount, 0);
    await v.advance(125); // 19:06 Dhaka
    assert.equal(v.calls()[0].finalOutcome, 'confirmed');
  } finally { await t.close(); }
});

test('the opt-out list validates numbers, ignores repeats and can be filtered', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const base = `/businesses/${v.businessId}/suppression`;
    assert.equal((await v.owner.client.post(base, { phone: 'abc', reason: 'opt_out' })).status, 422);
    const one = await v.owner.client.post(base, { phone: '01712345671', reason: 'do_not_call' });
    assert.equal(one.status, 201); assert.equal(one.json.entry.phone.includes('01712345671'), false);
    await v.owner.client.post(base, { phone: '+8801712345671', reason: 'opt_out' });
    assert.equal((await v.owner.client.get(base)).json.items.length, 1, 'the same number twice is one entry');
    await v.owner.client.post(`${base}/${one.json.entry.id}/lift`, {});
    assert.equal((await v.owner.client.get(base)).json.items.length, 0);
    assert.equal((await v.owner.client.get(`${base}?status=lifted`)).json.items.length, 1);
    assert.equal((await v.owner.client.post(`${base}/${one.json.entry.id}/lift`, {})).status, 409);
  } finally { await t.close(); }
});

// ---- contact policy

test('the contact policy has safe defaults, validates changes and records who changed it', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const base = `/businesses/${v.businessId}/contact-policy`;
    const get = (await v.owner.client.get(base)).json;
    assert.equal(get.policy.quietStart, '23:00'); assert.equal(get.policy.quietEnd, '07:00'); assert.equal(get.policy.saved, false); assert.equal(get.policy.paused, false);
    assert.equal((await v.owner.client.patch(base, { quietStart: '25:00' })).status, 422);
    assert.equal((await v.owner.client.patch(base, { dailyCapPerCustomer: 5, weeklyCapPerCustomer: 3 })).status, 422, 'weekly cannot be below daily');
    assert.equal((await v.owner.client.patch(base, { workingHoursEnabled: true, workingStart: '18:00', workingEnd: '09:00' })).status, 422);
    assert.equal((await v.owner.client.patch(base, { holidays: ['16-12-2026'] })).status, 422);
    const ok = await v.owner.client.patch(base, { quietStart: '22:00', holidays: ['2026-12-16'], dailyBudgetMinor: 50000 });
    assert.equal(ok.status, 200); assert.equal(ok.json.policy.quietStart, '22:00'); assert.equal(ok.json.policy.saved, true); assert.deepEqual(ok.json.policy.holidays, ['2026-12-16']);
    assert.ok(t.app.core.db.table('audit_logs').find((a) => a.action === 'contact_policy.updated').length >= 1);
  } finally { await t.close(); }
});

test('a holiday keeps calls off that local day', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.owner.client.patch(`/businesses/${v.businessId}/contact-policy`, { holidays: ['2026-11-23'] });
    await v.place(1);
    await v.advance(61);
    assert.equal(v.calls()[0].holdReason, 'holiday'); assert.equal(v.calls()[0].attemptCount, 0);
    await v.advance(14 * 60); // past midnight in Dhaka and past the quiet hours that end at 07:00 (01:00Z)
    assert.equal(v.calls()[0].finalOutcome, 'confirmed');
  } finally { await t.close(); }
});

// ---- campaigns

test('each environment has a draft order confirmation campaign; activation needs a provider', async () => {
  const t = await startVoiceApp();
  try {
    const s = await setupVoice(t, { activate: false });
    const list = (await s.owner.client.get(`/businesses/${s.businessId}/campaigns`)).json.items;
    assert.deepEqual(list.map((c) => [c.environment, c.status]).sort(), [['live', 'draft'], ['test', 'draft']]);
    const test = list.find((c) => c.environment === 'test'); const live = list.find((c) => c.environment === 'live');
    assert.equal(test.delayMinutes, 60); assert.equal(test.maxAttempts, 3); assert.deepEqual(test.retryGaps, { no_answer: 30, busy: 15, no_input: 30, invalid_input: 30, hangup: 30 });
    assert.equal(test.readiness.ready, true);
    assert.equal(live.readiness.ready, false); assert.match(live.readiness.checks[0].text, /real-network/);
    const refused = await s.owner.client.post(`/businesses/${s.businessId}/campaigns/${live.id}/status`, { status: 'active' });
    assert.equal(refused.status, 409);
    assert.equal((await s.owner.client.post(`/businesses/${s.businessId}/campaigns/${test.id}/status`, { status: 'active' })).json.campaign.status, 'active');
  } finally { await t.close(); }
});

test('campaign settings are validated; the care number is normalised', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const url = `/businesses/${v.businessId}/campaigns/${v.campaign.id}`;
    assert.equal((await v.owner.client.patch(url, { transferNumber: 'call me' })).status, 422);
    assert.equal((await v.owner.client.patch(url, { retryGaps: { no_answer: 0 } })).status, 422);
    assert.equal((await v.owner.client.patch(url, { retryGaps: { unknown_reason: 10 } })).status, 422);
    assert.equal((await v.owner.client.patch(url, { maxAttempts: 11 })).status, 422);
    const ok = await v.owner.client.patch(url, { transferNumber: '01999000222', maxAttempts: 2, delayMinutes: 15, greeting: 'আসসালামু আলাইকুম', spokenName: 'অ্যাকমি স্টোর' });
    assert.equal(ok.status, 200); assert.equal(ok.json.campaign.transferNumber, '+8801999000222'); assert.equal(ok.json.campaign.maxAttempts, 2);
    await v.place(1);
    const said = (await (async () => { await v.advance(16); return t.app.core.db.table('call_events').find((e) => e.trigger === 'call.answered')[0].response.instructions.filter((i) => i.type === 'say').map((i) => i.text).join(' '); })());
    assert.match(said, /আসসালামু আলাইকুম/u); assert.match(said, /অ্যাকমি স্টোর/u, 'the greeting and the spoken business name come from the campaign');
  } finally { await t.close(); }
});

test('a test call with a sample order runs the whole call but touches no order and tells no website', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t, { activate: false });
    const url = `/businesses/${v.businessId}/campaigns/${v.campaign.id}/test-call`;
    assert.equal((await v.owner.client.post(url, { phone: 'x' })).status, 422);
    const r = await v.owner.client.post(url, { phone: '+8801712345670', scenario: 'confirm' });
    assert.equal(r.status, 201, r.text); assert.equal(r.json.call.purpose, 'test_call');
    await v.drive();
    const call = v.calls()[0];
    assert.equal(call.status, 'COMPLETED'); assert.equal(call.finalOutcome, 'confirmed'); assert.equal(call.orderId, null);
    assert.equal(t.app.core.db.table('outbox_events').find((e) => e.event_type.startsWith('call.') || e.event_type === 'order.confirmed').length, 0, 'a test call is not announced');
    assert.equal(t.app.core.db.table('orders').find(() => true).length, 0);
    const sandbox = v.sandbox().calls()[0]; assert.equal(sandbox.scenario, 'confirm', 'the chosen scenario overrides the phone number rule');
    const live = (await v.owner.client.get(`/businesses/${v.businessId}/campaigns`)).json.items.find((c) => c.environment === 'live');
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/campaigns/${live.id}/test-call`, { phone: '+8801712345671' })).status, 422, 'a live test call needs the confirmation that the number is yours');
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/campaigns/${live.id}/test-call`, { phone: '+8801712345671', ownNumber: true })).status, 409, 'and a live provider');
  } finally { await t.close(); }
});

// ---- provider accounts

test('provider accounts: the sandbox is for testing only, the secret is shown once and stored sealed', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t, { activate: false });
    const base = `/businesses/${v.businessId}/provider-accounts`;
    const live = await v.owner.client.post(base, { environment: 'live', provider: 'sandbox', label: 'Pretend live' });
    assert.equal(live.status, 422); assert.match(JSON.stringify(live.json), /never places real calls/);
    assert.equal((await v.owner.client.post(base, { environment: 'live', provider: 'acme-voice', label: 'Real' })).status, 422);
    assert.equal((await v.owner.client.post(base, { environment: 'test', provider: 'sandbox', label: 'Sandbox line' })).status, 409, 'duplicate name');
    assert.match(v.webhookSecret, /^whsec_/);
    const list = await v.owner.client.get(base);
    assert.ok(!list.text.includes(v.webhookSecret), 'never shown again'); assert.match(list.json.items[0].webhookUrl, /\/api\/v1\/provider-webhooks\/.+/);
    const row = t.app.core.db.table('provider_accounts').find(() => true)[0];
    assert.ok(!JSON.stringify(row).includes(v.webhookSecret), 'sealed at rest'); assert.match(row.webhook_secret_sealed, /^sb1\./);
    const rotated = await v.owner.client.post(`${base}/${v.account.id}/rotate-webhook-secret`, {});
    assert.equal(rotated.status, 201); assert.notEqual(rotated.json.webhookSecret, v.webhookSecret);
    const test = await v.owner.client.post(`${base}/${v.account.id}/test`, {});
    assert.equal(test.json.ok, true); assert.equal(test.json.capabilities.supportsDtmf, true);
    assert.equal((await v.owner.client.patch(`${base}/${v.account.id}`, { status: 'disabled' })).status, 200);
    assert.equal((await v.owner.client.get(base)).json.items.length, 0, 'a disabled account is gone from the list');
  } finally { await t.close(); }
});

test('after a secret rotation the old secret no longer signs callbacks', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    v.sandbox().setAutoplay(false);
    await v.place(1); await v.advance(61);
    const rotated = await v.owner.client.post(`/businesses/${v.businessId}/provider-accounts/${v.account.id}/rotate-webhook-secret`, {});
    const { computeSignature } = await import('../../packages/provider-sdk/src/index.mjs');
    const send = async (secret) => {
      const body = JSON.stringify({ event_id: `e_${secret.slice(-4)}`, type: 'call.ringing', call_id: 'x', client_reference: v.calls().length ? t.app.core.db.table('call_attempts').find(() => true)[0].client_reference : 'x', occurred_at: new Date().toISOString() });
      const ts = String(Math.floor(t.clock.nowMs() / 1000));
      return (await fetch(`${t.base}/api/v1/provider-webhooks/${v.account.id}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-provider-timestamp': ts, 'x-provider-signature': computeSignature(secret, body, ts) }, body })).status;
    };
    assert.equal(await send(v.webhookSecret), 401); assert.equal(await send(rotated.json.webhookSecret), 200);
  } finally { await t.close(); }
});

// ---- who may do what

test('roles can only use the voice features their permissions allow', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1);
    const c = await membersOf(t, v);
    const b = `/businesses/${v.businessId}`;
    const status = async (role, method, path, body) => (await c[role][method](`${b}${path}`, body)).status;
    // read access
    for (const [role, calls, reports, usage, customers, policy, providers, voice, campaigns] of [
      ['business_admin', 200, 200, 200, 200, 200, 200, 200, 200], ['campaign_manager', 200, 200, 403, 403, 200, 403, 200, 200], ['developer', 403, 403, 403, 403, 403, 200, 403, 403],
      ['supervisor', 200, 200, 403, 403, 403, 403, 403, 403], ['agent', 403, 403, 403, 403, 403, 403, 403, 403], ['analyst', 403, 200, 403, 403, 403, 403, 403, 200],
    ]) {
      assert.equal(await status(role, 'get', '/calls'), calls, `${role} calls`);
      assert.equal(await status(role, 'get', '/reports/calls'), reports, `${role} reports`);
      assert.equal(await status(role, 'get', '/usage'), usage, `${role} usage`);
      assert.equal(await status(role, 'get', '/customers'), customers, `${role} customers`);
      assert.equal(await status(role, 'get', '/contact-policy'), policy, `${role} contact policy`);
      assert.equal(await status(role, 'get', '/provider-accounts'), providers, `${role} providers`);
      assert.equal(await status(role, 'get', '/voice/prompts'), voice, `${role} voice`);
      assert.equal(await status(role, 'get', '/campaigns'), campaigns, `${role} campaigns`);
    }
    // changes
    const callId = v.calls()[0].id;
    assert.equal(await status('analyst', 'patch', `/campaigns/${v.campaign.id}`, { greeting: 'x' }), 403);
    assert.equal(await status('campaign_manager', 'patch', `/campaigns/${v.campaign.id}`, { greeting: 'হ্যালো' }), 200);
    assert.equal(await status('campaign_manager', 'post', '/provider-accounts', { environment: 'test', provider: 'sandbox', label: 'Mine' }), 403);
    assert.equal(await status('developer', 'post', '/provider-accounts', { environment: 'test', provider: 'sandbox', label: 'Second line' }), 201);
    assert.equal(await status('campaign_manager', 'patch', '/contact-policy', { minGapMinutes: 5 }), 403);
    assert.equal(await status('campaign_manager', 'post', `/calls/${callId}/cancel`, {}), 403);
    assert.equal(await status('campaign_manager', 'post', '/voice/prompts', { slot: 'goodbye', text: 'ধন্যবাদ।' }), 201);
    assert.equal(await status('supervisor', 'post', `/calls/${callId}/cancel`, {}), 200);
    assert.equal(await status('agent', 'post', `/calls/${callId}/cancel`, {}), 403);
    assert.equal(await status('business_admin', 'patch', '/contact-policy', { minGapMinutes: 5 }), 200);
    assert.equal(await status('analyst', 'post', '/suppression', { phone: '+8801712345671', reason: 'opt_out' }), 403);
    assert.equal(await status('business_admin', 'post', '/suppression', { phone: '+8801712345671', reason: 'opt_out' }), 201);
    const anon = await fetch(`${t.base}/api/v1/businesses/${v.businessId}/calls`);
    assert.equal(anon.status, 401);
  } finally { await t.close(); }
});

test('platform-wide controls need platform permission', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const c = await membersOf(t, v);
    assert.equal((await c.business_admin.post('/admin/emergency-stop', { enabled: true })).status, 403);
    assert.equal((await c.business_admin.get('/admin/emergency-stop')).status, 403);
    assert.equal((await v.owner.client.get('/admin/emergency-stop')).status, 200);
  } finally { await t.close(); }
});

// ---- tenant isolation

test('another workspace sees nothing of these calls, customers, providers, prompts or callbacks', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(0); await v.advance(61);
    const intruder = await createOwner(t, 'intruder@example.com', { workspace: 'Other Co' });
    const call = v.calls()[0];
    const customer = (await v.owner.client.get(`/businesses/${v.businessId}/customers`)).json.items[0];
    const callback = t.services.calls.listCallbacks(v.businessId, {})[0];
    const own = `/businesses/${intruder.businessId}`; const theirs = `/businesses/${v.businessId}`;
    for (const path of ['/calls', '/customers', '/provider-accounts', '/voice/prompts', '/voice/audio', '/callbacks', '/campaigns', '/suppression', '/contact-policy', '/reports/calls', '/usage']) {
      assert.equal((await intruder.client.get(`${theirs}${path}`)).status, 404, `cross-workspace ${path}`);
    }
    assert.equal((await intruder.client.get(`${own}/calls/${call.id}`)).status, 404);
    assert.equal((await intruder.client.get(`${own}/customers/${customer.id}`)).status, 404);
    assert.equal((await intruder.client.post(`${own}/calls/${call.id}/cancel`, {})).status, 404);
    assert.equal((await intruder.client.post(`${own}/callbacks/${callback.id}/complete`, {})).status, 404);
    assert.equal((await intruder.client.patch(`${own}/provider-accounts/${v.account.id}`, { status: 'disabled' })).status, 404);
    assert.equal((await intruder.client.post(`${own}/provider-accounts/${v.account.id}/rotate-webhook-secret`, {})).status, 404);
    assert.equal((await intruder.client.patch(`${own}/campaigns/${v.campaign.id}`, { greeting: 'x' })).status, 404);
    assert.equal((await intruder.client.post(`${own}/campaigns/${v.campaign.id}/test-call`, { phone: '+8801712345671' })).status, 404);
    for (const path of ['/calls', '/customers', '/provider-accounts', '/callbacks']) assert.equal((await intruder.client.get(`${own}${path}`)).json.items.length, 0, `own ${path} is empty`);
    assert.equal(t.services.customers.findByPhone(intruder.businessId, '+8801712345670'), null, 'the same number in another workspace is a different, unrelated customer');
    for (const name of ['customers', 'contact_consents', 'calls', 'call_attempts', 'call_jobs', 'call_events', 'provider_accounts', 'campaigns', 'voice_scripts', 'callback_requests', 'usage_records']) {
      for (const row of t.app.core.db.table(name).find(() => true)) assert.equal(row.business_id, v.businessId, `${name} row belongs to its workspace`);
    }
  } finally { await t.close(); }
});

test('call history and the usage ledger cannot be rewritten', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1); await v.advance(61);
    const events = t.app.core.db.table('call_events'); const usage = t.app.core.db.table('usage_records');
    const e = events.find(() => true)[0]; const u = usage.find(() => true)[0];
    await assert.rejects(() => t.app.core.db.transaction(async () => events.update(e.id, { detail: {} })), /append-only/);
    await assert.rejects(() => t.app.core.db.transaction(async () => events.delete(e.id)), /append-only/);
    await assert.rejects(() => t.app.core.db.transaction(async () => usage.update(u.id, { cost_minor: 0 })), /append-only/);
  } finally { await t.close(); }
});

// ---- reports and usage

test('reports and usage show answer, confirmation and cost figures, with test calls left out', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.owner.client.patch(`/businesses/${v.businessId}/provider-accounts/${v.account.id}`, { attemptFeeMinor: 50, ratePerMinuteMinor: 600, billingIncrementSeconds: 60 });
    await v.place(1); await v.place(3); await v.place(4);
    await v.owner.client.post(`/businesses/${v.businessId}/campaigns/${v.campaign.id}/test-call`, { phone: '+8801712345671' });
    await v.advance(61);
    const r = (await v.owner.client.get(`/businesses/${v.businessId}/reports/calls?environment=test&days=7`)).json;
    assert.equal(r.totals.calls, 3, 'the test call is not counted'); assert.equal(r.totals.attempts, 3); assert.equal(r.totals.confirmed, 1); assert.equal(r.totals.cancellationRequested, 1); assert.equal(r.totals.stillOpen, 1);
    assert.equal(r.rates.confirmationRate, 0.5); assert.equal(r.rates.noAnswerRate, 0.333); assert.equal(r.rates.answerRate, 0.667);
    assert.ok(r.averages.callDurationSeconds > 0); assert.equal(r.averages.attemptsPerCall, 1);
    assert.ok(r.cost.totalMinor >= 150 + 2 * 600 / 60 * 6, 'attempt fee plus connected time rounded up to the minute');
    assert.ok(r.cost.perConfirmedOrderMinor > 0); assert.equal(r.byDay.length, 7); assert.equal(r.byDay.at(-1).confirmed, 1);
    assert.equal(r.byProvider[0].attempts, 3);
    const u = (await v.owner.client.get(`/businesses/${v.businessId}/usage?environment=test&days=3`)).json;
    assert.equal(u.totals.attempts, 4, 'the ledger counts the test call too: it costs money'); assert.ok(u.totals.connectedMinutes > 0); assert.equal(u.today.dailyBudgetMinor, null);
    const none = (await v.owner.client.get(`/businesses/${v.businessId}/reports/calls?environment=live`)).json;
    assert.equal(none.totals.calls, 0); assert.equal(none.rates.answerRate, null);
  } finally { await t.close(); }
});

test('the overview counts what needs attention', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1); await v.place(0); await v.place(4);
    let o = (await v.owner.client.get(`/businesses/${v.businessId}/calls/overview?environment=test`)).json;
    assert.equal(o.scheduled, 3); assert.equal(o.inProgress, 0);
    await v.advance(61);
    o = (await v.owner.client.get(`/businesses/${v.businessId}/calls/overview?environment=test`)).json;
    assert.equal(o.today.confirmed, 1); assert.equal(o.today.agentTransfers, 1); assert.equal(o.retryQueue, 1); assert.equal(o.openCallbacks, 1); assert.equal(o.paused, false); assert.equal(o.providers.active, 1);
  } finally { await t.close(); }
});

void PASSWORD; void startTestApp; void mfaOff;
