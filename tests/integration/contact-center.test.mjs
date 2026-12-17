import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSignature } from '../../packages/provider-sdk/src/index.mjs';
import { setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';

const A1 = '+8801710000001'; const A2 = '+8801710000002'; const CARE = '+8801999000111';
const base = (v) => `/businesses/${v.businessId}`;
const cc = (v, path) => `${base(v)}/contact-center${path}`;

async function addAgent(v, name, phone, extra = {}) {
  const r = await v.owner.client.post(`${base(v)}/agents`, { name, phone, ...extra }); assert.equal(r.status, 201, r.text); return r.json.agent;
}
const control = (v, id, action) => v.owner.client.post(`${base(v)}/agents/${id}/presence`, { action });
const online = async (v, a) => { assert.equal((await control(v, a.id, 'online')).status, 200); return a; };
const roster = async (v) => (await v.owner.client.get(`${base(v)}/agents`)).json;
const transfers = async (v) => (await v.owner.client.get(`${base(v)}/agent-transfers`)).json.items.sort((a, b) => a.offeredAt.localeCompare(b.offeredAt) || a.position - b.position);
const patchSettings = (v, body) => v.owner.client.patch(cc(v, '/settings'), body);
const addSkill = (v, key, label = key) => v.owner.client.post(cc(v, '/skills'), { key, label });
const setSkills = (v, agentId, skills) => v.owner.client.put(`${base(v)}/agents/${agentId}/skills`, { skills });

/** A signed provider callback, as a provider would send it. */
async function post(t, v, payload) {
  const raw = JSON.stringify(payload); const ts = String(Math.floor(t.clock.nowMs() / 1000));
  const res = await fetch(`${t.base}/api/v1/provider-webhooks/${v.account.id}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-provider-timestamp': ts, 'x-provider-signature': computeSignature(v.webhookSecret, raw, ts) }, body: raw });
  const text = await res.text(); return { status: res.status, json: text ? JSON.parse(text) : null };
}
const event = (call, type, extra = {}) => ({ event_id: `e_${type}_${Math.random().toString(36).slice(2, 9)}`, type, call_id: call.id, client_reference: call.clientReference, occurred_at: new Date().toISOString(), ...extra });
const instructionsOf = (res) => res.json?.instructions ?? [];
const sayText = (instr) => JSON.stringify(instr);

/** An answered call whose customer pressed 2, played by hand. `busyAgents` are put into BUSY so nobody can take the call but they could soon. */
async function callerAsksForAgent(t, v, { digit = 1 } = {}) {
  v.sandbox().setAutoplay(false);
  await v.place(digit); await v.advance(61);
  const sandboxCall = v.sandbox().calls()[0];
  await post(t, v, event(sandboxCall, 'call.answered'));
  const press = await post(t, v, event(sandboxCall, 'dtmf.collected', { digits: '2' }));
  return { sandboxCall, press, call: () => v.calls()[0] };
}
const makeBusy = (t, v, agent) => t.app.core.db.transaction(async () => {
  const row = t.services.agents.getRow(v.businessId, agent.id);
  t.services.agents.presence.move(row, 'transfer_offered', { source: 'provider' }); t.services.agents.presence.move(row, 'transfer_connected', { source: 'provider' });
});
const queueRows = (t) => t.app.core.db.table('wait_queue_entries').find(() => true);

test('skills: catalog rules, agent skill sets, and a settings change that names a skill that does not exist', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t); const a = await addAgent(v, 'Nusrat', A1);
    assert.equal((await addSkill(v, 'billing', 'Billing questions')).status, 201);
    assert.equal((await addSkill(v, 'billing')).status, 409, 'a key is used once');
    assert.equal((await addSkill(v, 'Bad Key')).status, 422);
    assert.equal((await setSkills(v, a.id, [{ key: 'billing', level: 4 }])).status, 200);
    assert.equal((await setSkills(v, a.id, [{ key: 'nothing', level: 3 }])).status, 422);
    assert.equal((await setSkills(v, a.id, [{ key: 'billing', level: 9 }])).status, 422);
    assert.equal((await setSkills(v, a.id, [{ key: 'billing', level: 2 }, { key: 'billing', level: 3 }])).status, 422, 'listed twice');
    assert.equal((await setSkills(v, crypto.randomUUID(), [])).status, 404);
    const list = (await v.owner.client.get(cc(v, '/skills'))).json;
    assert.equal(list.items[0].agentCount, 1); assert.deepEqual(list.agents[0].skills.map((s) => [s.key, s.level]), [['billing', 4]]);
    assert.equal((await patchSettings(v, { defaultSkills: ['ghost'] })).status, 422);
    assert.equal((await patchSettings(v, { defaultSkills: ['billing'], skillMode: 'require' })).status, 200);
    const skillId = list.items[0].id;
    assert.equal((await v.owner.client.patch(cc(v, `/skills/${skillId}`), { archived: true })).json.skill.archived, true);
    assert.equal((await setSkills(v, a.id, [{ key: 'billing', level: 4 }])).status, 422, 'an archived skill cannot be given out');
    assert.equal((await patchSettings(v, { maxWaitSeconds: 5 })).status, 422); assert.equal((await patchSettings(v, { maxWaitSeconds: 30, announceEverySeconds: 60 })).status, 422);
    assert.equal((await patchSettings(v, { skillMode: 'sometimes' })).status, 422);
  } finally { await t.close(); }
});

test('skill routing: require sends the call only to agents with the skill, prefer puts them first, off ignores skills', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const plain = await online(v, await addAgent(v, 'Plain Agent', A1)); const skilled = await online(v, await addAgent(v, 'Billing Agent', A2));
    await addSkill(v, 'billing'); await setSkills(v, skilled.id, [{ key: 'billing', level: 4 }]);
    await patchSettings(v, { defaultSkills: ['billing'], skillMode: 'off' });
    await v.place(2); await v.advance(61);
    assert.equal((await transfers(v))[0].agentId, plain.id, 'with skills off the first agent in rotation takes it');
    await v.advance(10);
    await patchSettings(v, { skillMode: 'require' });
    await v.place(2); await v.advance(61);
    const log = (await transfers(v)).filter((x) => x.agentId); assert.equal(log.at(-1).agentId, skilled.id, 'only the agent with the skill is offered the call');
    // the agent with the skill goes offline: with require nobody qualifies, so the usual fallback (the customer care number) is used
    await control(v, skilled.id, 'offline'); await v.advance(10);
    await v.place(2); await v.advance(61);
    assert.equal((await transfers(v)).at(-1).targetKind, 'campaign_number');
    await patchSettings(v, { skillMode: 'prefer' });
    await v.advance(10); await v.place(2); await v.advance(61);
    assert.equal((await transfers(v)).at(-1).agentId, plain.id, 'prefer falls back to anyone when nobody with the skill is available');
  } finally { await t.close(); }
});

test('a customer who speaks English is offered to an agent with the lang_en skill', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const bn = await online(v, await addAgent(v, 'Bangla Agent', A1)); const en = await online(v, await addAgent(v, 'English Agent', A2));
    await addSkill(v, 'lang_en', 'English'); await setSkills(v, en.id, [{ key: 'lang_en', level: 5 }]);
    await patchSettings(v, { skillMode: 'require' });
    await v.place(2, { customer: { name: 'Sam Carter', phone: '+8801712345672', language: 'en' } }); await v.advance(61);
    assert.equal((await transfers(v))[0].agentId, en.id);
    await v.advance(10);
    await v.place(2, { customer: { name: 'Rahim Uddin', phone: '+8801712345682', language: 'bn' } }); await v.advance(61);
    const last = (await transfers(v)).filter((x) => x.agentId).at(-1);
    assert.ok([bn.id, en.id].includes(last.agentId), 'a Bangla speaker needs no language skill');
  } finally { await t.close(); }
});

test('wait queue: the caller hears the place and an estimate, a busy agent frees up and gets the call', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const agent = await online(v, await addAgent(v, 'Nusrat', A1)); await makeBusy(t, v, agent);
    await patchSettings(v, { queueEnabled: true, maxWaitSeconds: 120, announceEverySeconds: 20 });
    const { sandboxCall, press, call } = await callerAsksForAgent(t, v);
    assert.equal(call().status, 'TRANSFER_PENDING', 'the customer is held, the call is not failed');
    const first = instructionsOf(press); assert.equal(first[0].type, 'collect_dtmf'); assert.equal(first[0].timeoutSeconds, 20);
    assert.ok(sayText(first).includes('আনুমানিক অপেক্ষা'), 'the announcement carries an estimate'); assert.ok(sayText(first).includes('কলব্যাক'), 'and offers a callback key');
    const entry = queueRows(t)[0]; assert.equal(entry.status, 'waiting'); assert.equal(entry.position_at_entry, 1);
    const wall = (await v.owner.client.get(cc(v, '/wall'))).json; assert.equal(wall.waiting.length, 1); assert.equal(wall.counts.waiting, 1);
    // the first interval passes and the agent is still busy: the announcement repeats
    t.clock.advance(20_000);
    const again = await post(t, v, event(sandboxCall, 'dtmf.timeout'));
    assert.equal(instructionsOf(again)[0].type, 'collect_dtmf'); assert.equal(queueRows(t)[0].announcements, 2);
    // the agent finishes their call and becomes available: the next check hands the caller over
    await t.app.core.db.transaction(async () => { const row = t.services.agents.getRow(v.businessId, agent.id); t.services.agents.presence.move(row, 'call_ended', { source: 'provider' }); t.services.agents.presence.move(row, 'wrap_up_done', { source: 'platform' }); });
    t.clock.advance(20_000);
    const handed = await post(t, v, event(sandboxCall, 'dtmf.timeout'));
    const transfer = instructionsOf(handed).find((i) => i.type === 'transfer'); assert.ok(transfer, sayText(instructionsOf(handed))); assert.equal(transfer.to, A1);
    assert.equal(queueRows(t)[0].status, 'connected'); assert.ok(queueRows(t)[0].wait_seconds >= 40);
    await post(t, v, event(sandboxCall, 'transfer.connected'));
    assert.equal((await transfers(v))[0].agentId, agent.id);
    const stats = (await v.owner.client.get(cc(v, '/queue'))).json.stats; assert.equal(stats.entered, 1); assert.equal(stats.handedToAgent, 1); assert.equal(stats.abandoned, 0);
  } finally { await t.close(); }
});

test('wait queue: the caller can press 1 for a callback, and the usual callback request is created', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const agent = await online(v, await addAgent(v, 'Nusrat', A1)); await makeBusy(t, v, agent);
    await patchSettings(v, { queueEnabled: true });
    const { sandboxCall, call } = await callerAsksForAgent(t, v);
    const res = await post(t, v, event(sandboxCall, 'dtmf.collected', { digits: '1' }));
    assert.ok(instructionsOf(res).some((i) => i.type === 'hangup'), 'the call ends after the apology');
    assert.equal(queueRows(t)[0].status, 'callback_requested');
    const callbacks = (await v.owner.client.get(cc(v, '/callbacks'))).json.items; assert.equal(callbacks.length, 1);
    assert.match(callbacks[0].phone, /••••/, 'the supervisor list hides the number'); assert.ok(call().status !== 'TRANSFER_PENDING');
  } finally { await t.close(); }
});

test('wait queue: the longest wait ends in the fallback number when there is one, otherwise a callback; a hang-up is an abandon', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const agent = await online(v, await addAgent(v, 'Nusrat', A1)); await makeBusy(t, v, agent);
    await patchSettings(v, { queueEnabled: true, maxWaitSeconds: 60, announceEverySeconds: 20 });
    await v.owner.client.patch(`${base(v)}/routing-policy`, { fallbackNumber: CARE });
    const first = await callerAsksForAgent(t, v);
    t.clock.advance(61_000);
    const timeout = await post(t, v, event(first.sandboxCall, 'dtmf.timeout'));
    assert.equal(instructionsOf(timeout).find((i) => i.type === 'transfer').to, CARE, 'after the longest wait the call goes to the fallback number');
    assert.equal(queueRows(t)[0].status, 'timed_out'); assert.equal(queueRows(t)[0].outcome_reason, 'sent_to_fallback_number');
  } finally { await t.close(); }
  const t2 = await startVoiceApp();
  try {
    const v = await setupVoice(t2);
    const agent = await online(v, await addAgent(v, 'Nusrat', A1)); await makeBusy(t2, v, agent);
    await patchSettings(v, { queueEnabled: true });
    const { sandboxCall, call } = await callerAsksForAgent(t2, v);
    await post(t2, v, event(sandboxCall, 'call.ended', { reason: 'customer_hangup', duration_seconds: 20 }));
    assert.equal(queueRows(t2)[0].status, 'abandoned'); assert.equal((await v.owner.client.get(cc(v, '/queue'))).json.stats.abandonRate, 100);
    assert.ok(['TRANSFER_FAILED', 'COMPLETED', 'ABANDONED'].includes(call().status) || call().status !== 'TRANSFER_PENDING');
  } finally { await t2.close(); }
});

test('wait queue is off by default and is never used when nobody could take the call soon', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const agent = await online(v, await addAgent(v, 'Nusrat', A1)); await makeBusy(t, v, agent);
    const off = await callerAsksForAgent(t, v);
    assert.equal(queueRows(t).length, 0, 'switched off: the usual behaviour'); assert.ok(!instructionsOf(off.press).some((i) => i.type === 'collect_dtmf'));
  } finally { await t.close(); }
  const t2 = await startVoiceApp();
  try {
    const v = await setupVoice(t2); await addAgent(v, 'Offline Agent', A1); // never signed in
    await patchSettings(v, { queueEnabled: true });
    await callerAsksForAgent(t2, v);
    assert.equal(queueRows(t2).length, 0, 'nobody is signed in, so waiting would be pointless');
  } finally { await t2.close(); }
});

test('warm transfer: the agent hears the order number first, only when the workspace turned it on and the provider can do it', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await online(v, await addAgent(v, 'Nusrat', A1));
    const transferOf = async () => {
      const ev = t.app.core.db.table('call_events').find((e) => e.trigger === 'dtmf.collected').at(-1);
      return ev.response.instructions.find((i) => i.type === 'transfer');
    };
    await v.place(2); await v.advance(61);
    assert.equal((await transferOf()).whisper, undefined, 'off by default');
    await v.advance(10); await patchSettings(v, { warmTransfer: 'when_supported' });
    await v.place(2); await v.advance(61);
    const warm = await transferOf(); assert.equal(warm.warm, true); assert.match(warm.whisper, /অর্ডার নম্বর/);
    assert.ok(!/\d{6,}/.test(warm.whisper.replace(/[০-৯]/g, '')) && !warm.whisper.includes('+880'), 'no phone number in the whisper');
    const sandboxCall = v.sandbox().calls().at(-1);
    assert.equal(v.sandbox().whispersOf(sandboxCall.id).length, 1, 'the provider received it');
    await v.advance(10); await patchSettings(v, { whisperEnabled: false });
    await v.place(2); await v.advance(61); assert.equal((await transferOf()).whisper, undefined);
  } finally { await t.close(); }
});

test('dispositions and notes: an agent writes only about calls they took, codes can need a note, and card numbers are refused', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const agentUser = t.client(); await agentUser.register('agent1@example.com', 'Agent One');
    const added = await v.owner.client.post(`${base(v)}/members`, { email: 'agent1@example.com', role: 'agent' });
    await agentUser.refresh(); await agentUser.post('/session/switch-business', { businessId: v.businessId });
    const profile = await addAgent(v, 'Agent One', A1, { userId: added.json.member.userId ?? added.json.member.user?.id });
    await online(v, profile);
    await v.place(2); await v.advance(61);
    const call = v.calls()[0]; const me = `${base(v)}/agents/me`;
    const codes = (await agentUser.get(`${me}/dispositions`)).json.items; assert.ok(codes.length >= 6); assert.ok(codes.some((c) => c.code === 'follow_up' && c.requiresNote));
    assert.equal((await agentUser.post(`${me}/calls/${call.id}/disposition`, { code: 'follow_up' })).status, 422, 'this code needs a note');
    assert.equal((await agentUser.post(`${me}/calls/${call.id}/disposition`, { code: 'nonsense' })).status, 422);
    assert.equal((await agentUser.post(`${me}/calls/${call.id}/notes`, { body: 'Customer paid with 4111 1111 1111 1111 on the phone' })).status, 422, 'card numbers never go into notes');
    assert.equal((await agentUser.post(`${me}/calls/${call.id}/notes`, { body: '   ' })).status, 422);
    const note = await agentUser.post(`${me}/calls/${call.id}/notes`, { body: 'Wants delivery after Friday.' }); assert.equal(note.status, 201);
    const done = await agentUser.post(`${me}/calls/${call.id}/disposition`, { code: 'follow_up', note: 'Call back Saturday morning', followUpAt: new Date(t.clock.nowMs() + 86_400_000).toISOString() });
    assert.equal(done.status, 200, done.text); assert.equal(done.json.disposition.category, 'follow_up');
    assert.equal((await agentUser.post(`${me}/calls/${call.id}/disposition`, { code: 'resolved' })).json.disposition.code, 'resolved', 'the agent can correct their own record');
    // a call the agent never took is not theirs to write about
    const stranger = await agentUser.post(`${me}/calls/${crypto.randomUUID()}/notes`, { body: 'hello' }); assert.equal(stranger.status, 404);
    const ctx = (await agentUser.get(`${me}/calls/${call.id}/context`)).json;
    assert.equal(ctx.notes.length, 1); assert.equal(ctx.disposition.code, 'resolved');
    const summary = (await v.owner.client.get(cc(v, '/dispositions/summary'))).json; assert.equal(summary.recorded, 1); assert.equal(summary.withoutDisposition, 0);
    // a supervisor can record one for any call and a code can be turned off but never deleted
    const code = (await v.owner.client.get(cc(v, '/dispositions'))).json.items.find((c) => c.code === 'wrong_person');
    assert.equal((await v.owner.client.patch(cc(v, `/dispositions/${code.id}`), { active: false })).json.code.active, false);
    assert.equal((await v.owner.client.post(cc(v, `/calls/${call.id}/disposition`), { code: 'wrong_person' })).status, 422, 'a turned-off code cannot be used');
    assert.equal((await v.owner.client.post(cc(v, '/dispositions'), { code: 'vip', label: 'VIP customer', category: 'other' })).status, 201);
    assert.equal((await v.owner.client.post(cc(v, '/dispositions'), { code: 'vip', label: 'Again', category: 'other' })).status, 409);
  } finally { await t.close(); }
});

test('after-call work can be required: the agent stays in wrap-up until the call has a disposition, within a grace period', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const agentUser = t.client(); await agentUser.register('agent2@example.com', 'Agent Two');
    const added = await v.owner.client.post(`${base(v)}/members`, { email: 'agent2@example.com', role: 'agent' });
    await agentUser.refresh(); await agentUser.post('/session/switch-business', { businessId: v.businessId });
    const profile = await addAgent(v, 'Agent Two', A1, { userId: added.json.member.userId ?? added.json.member.user?.id });
    await online(v, profile); await patchSettings(v, { requireDisposition: true });
    await v.place(2); await v.advance(61);
    const stateOf = async () => (await roster(v)).items.find((a) => a.id === profile.id).state;
    assert.equal(await stateOf(), 'WRAP_UP');
    const refused = await agentUser.post(`${base(v)}/agents/me/availability`, { available: true });
    assert.equal(refused.status, 409); assert.match(refused.json.error.message, /how the last call ended/);
    t.clock.advance(5 * 60_000); await t.services.agents.tick();
    assert.equal(await stateOf(), 'WRAP_UP', 'the sweep waits for the disposition too');
    const call = v.calls()[0];
    assert.equal((await agentUser.post(`${base(v)}/agents/me/calls/${call.id}/disposition`, { code: 'resolved' })).status, 200);
    assert.equal((await agentUser.post(`${base(v)}/agents/me/availability`, { available: true })).json.agent.state, 'AVAILABLE');
    // the grace period: an agent who never records one is released after ten minutes, and the wall counts what is missing
    await v.advance(10); await v.place(2); await v.advance(61);
    t.clock.advance(20 * 60_000); await t.services.agents.tick();
    assert.equal(await stateOf(), 'AVAILABLE', 'nobody is held in wrap-up for ever');
    assert.equal((await v.owner.client.get(cc(v, '/dispositions/summary'))).json.withoutDisposition, 1);
  } finally { await t.close(); }
});

test('screen-pop: the customer, the order, the history and the open tickets of a call, without a phone number, and only for calls offered to the agent', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const agentUser = t.client(); await agentUser.register('agent3@example.com', 'Agent Three');
    const added = await v.owner.client.post(`${base(v)}/members`, { email: 'agent3@example.com', role: 'agent' });
    await agentUser.refresh(); await agentUser.post('/session/switch-business', { businessId: v.businessId });
    const profile = await addAgent(v, 'Agent Three', A1, { userId: added.json.member.userId ?? added.json.member.user?.id });
    await online(v, profile);
    await v.place(2, { customer: { name: 'Rahim Uddin', phone: '+8801712345672', language: 'bn' } }); await v.advance(61);
    const call = v.calls()[0];
    const ctx = await agentUser.get(`${base(v)}/agents/me/calls/${call.id}/context`); assert.equal(ctx.status, 200, ctx.text);
    assert.equal(ctx.json.customer.firstName, 'Rahim'); assert.ok(ctx.json.order.orderNumber); assert.deepEqual(ctx.json.fields, ['customer', 'order', 'history']);
    assert.ok(!JSON.stringify(ctx.json).includes('+88017123'), 'no phone number');
    assert.equal(ctx.json.tickets, undefined, 'tickets are not in the default screen-pop');
    assert.equal((await v.owner.client.patch(cc(v, '/settings'), { screenPopFields: ['customer', 'tickets'] })).status, 200);
    const narrow = (await agentUser.get(`${base(v)}/agents/me/calls/${call.id}/context`)).json; assert.equal(narrow.order, undefined); assert.ok(Array.isArray(narrow.tickets));
    assert.equal((await agentUser.get(`${base(v)}/agents/me/calls/${crypto.randomUUID()}/context`)).status, 404);
    assert.equal((await v.owner.client.get(cc(v, `/calls/${call.id}/context`))).status, 200, 'a supervisor can open it too');
    assert.equal((await patchSettings(v, { screenPopFields: ['phone'] })).status, 422);
  } finally { await t.close(); }
});

test('quality review: score against the scorecard, draft then submit, no self-review, the agent acknowledges', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const agentUser = t.client(); await agentUser.register('agent4@example.com', 'Agent Four');
    const added = await v.owner.client.post(`${base(v)}/members`, { email: 'agent4@example.com', role: 'agent' });
    await agentUser.refresh(); await agentUser.post('/session/switch-business', { businessId: v.businessId });
    const profile = await addAgent(v, 'Agent Four', A1, { userId: added.json.member.userId ?? added.json.member.user?.id });
    await online(v, profile); await v.place(2); await v.advance(61);
    const call = v.calls()[0]; const reviews = `${base(v)}/quality/reviews`;
    const before = (await v.owner.client.get(`${base(v)}/quality/summary`)).json;
    assert.equal(before.unreviewed.length, 1); assert.equal(before.scorecard.length, 5);
    assert.equal((await v.owner.client.post(reviews, { callId: crypto.randomUUID(), scores: {} })).status, 404);
    assert.equal((await v.owner.client.post(reviews, { callId: call.id, scores: { greeting: 9 } })).status, 422);
    assert.equal((await v.owner.client.post(reviews, { callId: call.id, scores: { nonsense: 3 } })).status, 422);
    assert.equal((await v.owner.client.post(reviews, { callId: call.id, scores: { greeting: 5 }, comment: 'Card 4111 1111 1111 1111' })).status, 422);
    const draft = await v.owner.client.post(reviews, { callId: call.id, scores: { greeting: 5, understanding: 4 }, comment: 'Good start' }); assert.equal(draft.status, 201, draft.text);
    assert.equal(draft.json.review.status, 'draft');
    const early = await v.owner.client.patch(`${reviews}/${draft.json.review.id}`, { submit: true }); assert.equal(early.status, 422, 'every criterion needs a score before submitting');
    const full = { greeting: 5, understanding: 4, accuracy: 5, tone: 5, closing: 3 };
    const sent = await v.owner.client.patch(`${reviews}/${draft.json.review.id}`, { scores: full, coachingNote: 'Close every call with the next step', submit: true });
    assert.equal(sent.status, 200, sent.text); assert.equal(sent.json.review.status, 'submitted'); assert.equal(sent.json.review.totalScore, Math.round(((5 * 1 + 4 * 2 + 5 * 2 + 5 * 1 + 3 * 1) / (7 * 5)) * 100));
    assert.equal((await v.owner.client.patch(`${reviews}/${draft.json.review.id}`, { comment: 'edit' })).status, 409, 'a submitted review is final');
    const mine = (await agentUser.get(`${base(v)}/agents/me/quality`)).json; assert.equal(mine.items.length, 1); assert.equal(mine.items[0].coachingNote, 'Close every call with the next step'); assert.equal(mine.items[0].reviewerUserId, undefined);
    assert.equal((await agentUser.get(reviews)).status, 403, 'an agent cannot read everyone\'s reviews');
    assert.equal((await agentUser.post(`${base(v)}/agents/me/quality/${draft.json.review.id}/acknowledge`, { note: 'Understood, thanks' })).json.review.status, 'acknowledged');
    assert.equal((await agentUser.post(`${base(v)}/agents/me/quality/${draft.json.review.id}/acknowledge`, {})).status, 409);
    const summary = (await v.owner.client.get(`${base(v)}/quality/summary`)).json; assert.equal(summary.agents[0].reviews, 1); assert.equal(summary.unreviewed.length, 0); assert.equal(summary.totals.awaitingAcknowledgement, 0);
    // an agent cannot review the calls they took themselves
    const own = await agentUser.post(reviews, { callId: call.id, scores: {} }); assert.equal(own.status, 403);
    assert.equal((await patchSettings(v, { scorecard: [{ key: 'clarity', label: 'Clear speech', weight: 2 }, { key: 'clarity', label: 'Again' }] })).status, 422);
    assert.equal((await patchSettings(v, { scorecard: [{ key: 'clarity', label: 'Clear speech', weight: 2 }] })).status, 200);
  } finally { await t.close(); }
});

test('softphone: available only when the workspace turned it on and the provider can issue a browser session; the session carries no audio in the sandbox', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const agentUser = t.client(); await agentUser.register('agent5@example.com', 'Agent Five');
    const added = await v.owner.client.post(`${base(v)}/members`, { email: 'agent5@example.com', role: 'agent' });
    await agentUser.refresh(); await agentUser.post('/session/switch-business', { businessId: v.businessId });
    const me = `${base(v)}/agents/me/softphone`;
    assert.equal((await agentUser.get(me)).json.available, false, 'no agent profile yet');
    await addAgent(v, 'Agent Five', A1, { userId: added.json.member.userId ?? added.json.member.user?.id });
    const off = (await agentUser.get(me)).json; assert.equal(off.available, false); assert.match(off.reason, /switched off/);
    await patchSettings(v, { softphoneEnabled: true });
    assert.equal((await agentUser.get(me)).json.available, true);
    const session = await agentUser.post(`${me}/session`, {}); assert.equal(session.status, 201, session.text);
    assert.equal(session.json.mode, 'simulated'); assert.equal(session.json.session.media, false); assert.match(session.json.session.id, /^sbx_softphone_/);
    const actions = t.app.core.db.table('audit_logs').find((e) => e.action === 'softphone.session_created'); assert.equal(actions.length, 1);
  } finally { await t.close(); }
});

test('the wall shows the roster, skills, waiting callers and today\'s numbers; permissions keep it to supervisors', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const a = await online(v, await addAgent(v, 'Nusrat', A1)); await addSkill(v, 'billing'); await setSkills(v, a.id, [{ key: 'billing', level: 3 }]);
    const wall = (await v.owner.client.get(cc(v, '/wall'))).json;
    assert.equal(wall.agents.length, 1); assert.deepEqual(wall.agents[0].skills, [{ key: 'billing', level: 3 }]); assert.equal(wall.agents[0].state, 'AVAILABLE');
    assert.equal(wall.counts.waiting, 0); assert.equal(wall.queueToday.entered, 0); assert.equal(wall.dispositionsToday.recorded, 0);
    const roles = { agent: 403, analyst: 403, developer: 403, campaign_manager: 403, supervisor: 200 };
    for (const [role, expected] of Object.entries(roles)) {
      const c = t.client(); const email = `${role}@example.com`; await c.register(email, role);
      assert.equal((await v.owner.client.post(`${base(v)}/members`, { email, role })).status, 201); await c.refresh(); await c.post('/session/switch-business', { businessId: v.businessId });
      assert.equal((await c.get(cc(v, '/wall'))).status, expected, `${role} reading the wall`);
      assert.equal((await c.patch(cc(v, '/settings'), { queueEnabled: true })).status, role === 'supervisor' ? 200 : 403, `${role} changing settings`);
      assert.equal((await c.get(`${base(v)}/provider-route?environment=test`)).status, role === 'supervisor' ? 200 : 403, `${role} reading the provider route`);
      assert.equal((await c.put(`${base(v)}/provider-route`, { environment: 'test', members: [{ accountId: v.account.id }] })).status, 403, `${role} changing the provider route`);
    }
  } finally { await t.close(); }
});

test('privacy: a customer export lists agent notes and dispositions, and erasing the customer deletes the notes and the free text of dispositions', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const agentUser = t.client(); await agentUser.register('agent6@example.com', 'Agent Six');
    const added = await v.owner.client.post(`${base(v)}/members`, { email: 'agent6@example.com', role: 'agent' });
    await agentUser.refresh(); await agentUser.post('/session/switch-business', { businessId: v.businessId });
    const profile = await addAgent(v, 'Agent Six', A1, { userId: added.json.member.userId ?? added.json.member.user?.id });
    await online(v, profile);
    await v.place(2, { customer: { name: 'Rahim Uddin', phone: '+8801712345672', language: 'bn' } }); await v.advance(61);
    const call = v.calls()[0]; const me = `${base(v)}/agents/me`;
    await agentUser.post(`${me}/calls/${call.id}/notes`, { body: 'Customer prefers delivery to the office.' });
    await agentUser.post(`${me}/calls/${call.id}/disposition`, { code: 'follow_up', note: 'Phone him after Eid' });
    const customerId = (await v.owner.client.get(`${base(v)}/customers`)).json.items[0].id;
    const exported = (await v.owner.client.get(`${base(v)}/customers/${customerId}/export`)).json;
    assert.equal(exported.contactCenter.notes.length, 1); assert.equal(exported.contactCenter.dispositions[0].note, 'Phone him after Eid');
    const erased = await v.owner.client.post(`${base(v)}/customers/${customerId}/erase`, { confirm: 'ERASE' }); assert.equal(erased.status, 200, erased.text);
    assert.equal(t.app.core.db.table('agent_notes').find(() => true).length, 0, 'the notes are gone');
    const row = t.app.core.db.table('call_dispositions').find(() => true)[0];
    assert.equal(row.code, 'follow_up'); assert.equal(row.note, null, 'the code stays for the counts, the free text is gone');
  } finally { await t.close(); }
});

test('a second workspace sees none of the first workspace\'s skills, codes, reviews, queue or routes, and cannot use their ids', async () => {
  const t = await startVoiceApp();
  try {
    const { createOwner } = await import('../helpers/test-app.mjs');
    const a = await setupVoice(t);
    const b = await createOwner(t, 'owner-b@example.com', { workspace: 'Beta Store' });
    const agent = await online(a, await addAgent(a, 'Alpha Agent', A1));
    await addSkill(a, 'billing'); await setSkills(a, agent.id, [{ key: 'billing', level: 3 }]);
    await a.place(2); await a.advance(61);
    const call = a.calls()[0];
    const review = (await a.owner.client.post(`${base(a)}/quality/reviews`, { callId: call.id, scores: { greeting: 4 } })).json.review;
    const skillId = (await a.owner.client.get(cc(a, '/skills'))).json.items[0].id;
    const codeId = (await a.owner.client.get(cc(a, '/dispositions'))).json.items[0].id;
    // another workspace's id in the path is a 404 for every Phase 8 read
    for (const path of ['/contact-center/wall', '/contact-center/queue', '/contact-center/skills', '/contact-center/settings', '/quality/reviews', '/provider-route?environment=test', '/provider-health']) {
      assert.equal((await b.client.get(`/businesses/${a.businessId}${path}`)).status, 404, path);
    }
    const own = `/businesses/${b.businessId}`;
    assert.equal((await b.client.get(`${own}/contact-center/skills`)).json.items.length, 0);
    assert.equal((await b.client.patch(`${own}/contact-center/skills/${skillId}`, { label: 'Taken' })).status, 404);
    assert.equal((await b.client.patch(`${own}/contact-center/dispositions/${codeId}`, { active: false })).status, 404);
    assert.equal((await b.client.get(`${own}/quality/reviews/${review.id}`)).status, 404);
    assert.equal((await b.client.post(`${own}/quality/reviews`, { callId: call.id, scores: {} })).status, 404);
    assert.equal((await b.client.post(`${own}/contact-center/calls/${call.id}/disposition`, { code: 'resolved' })).status, 404);
    assert.equal((await b.client.get(`${own}/contact-center/calls/${call.id}/context`)).status, 404);
    assert.equal((await b.client.put(`${own}/agents/${agent.id}/skills`, { skills: [] })).status, 404);
    assert.equal((await b.client.put(`${own}/provider-route`, { environment: 'test', members: [{ accountId: a.account.id }] })).status, 422, 'an account of another workspace cannot be a route member');
    assert.equal((await b.client.get(`${own}/contact-center/dispositions/summary`)).json.recorded, 0);
  } finally { await t.close(); }
});
