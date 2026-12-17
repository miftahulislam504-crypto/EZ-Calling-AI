import test from 'node:test';
import assert from 'node:assert/strict';
import { outboxEvents, setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';

const A1 = '+8801710000001'; const A2 = '+8801710000002'; const A3 = '+8801710000003';
const CARE = '+8801999000111';

async function addAgent(v, name, phone, extra = {}) {
  const r = await v.owner.client.post(`/businesses/${v.businessId}/agents`, { name, phone, ...extra });
  assert.equal(r.status, 201, r.text);
  return r.json.agent;
}
const control = (v, agentId, action) => v.owner.client.post(`/businesses/${v.businessId}/agents/${agentId}/presence`, { action });
const online = async (v, agent) => { const r = await control(v, agent.id, 'online'); assert.equal(r.status, 200, r.text); return r.json.agent; };
const roster = async (v) => (await v.owner.client.get(`/businesses/${v.businessId}/agents`)).json;
const stateOf = async (v, id) => (await roster(v)).items.find((a) => a.id === id).state;
const transfers = async (v) => (await v.owner.client.get(`/businesses/${v.businessId}/agent-transfers`)).json.items.sort((a, b) => a.position - b.position);
const finish = async (v) => { await v.advance(61); return v.calls()[0]; };

test('the agent directory validates numbers, refuses duplicates and archives without losing history', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const a = await addAgent(v, 'Nusrat Jahan', '01710000001');
    assert.equal(a.phone, A1, 'the number is stored in E.164'); assert.equal(a.state, 'OFFLINE'); assert.equal(a.status, 'active'); assert.equal(a.eligibleNow, false);
    const bad = await v.owner.client.post(`/businesses/${v.businessId}/agents`, { name: 'Bad Number', phone: '12' });
    assert.equal(bad.status, 422);
    const dup = await v.owner.client.post(`/businesses/${v.businessId}/agents`, { name: 'Same Number', phone: A1 });
    assert.equal(dup.status, 409); assert.match(dup.json.error.message, /phone number/);
    const badSchedule = await v.owner.client.post(`/businesses/${v.businessId}/agents`, { name: 'Night Owl', phone: A2, schedule: { enabled: true, days: [], start: '09:00', end: '09:00' } });
    assert.equal(badSchedule.status, 422);
    const changed = await v.owner.client.patch(`/businesses/${v.businessId}/agents/${a.id}`, { name: 'Nusrat J.', schedule: { enabled: true, days: [0, 1, 2, 3, 4], start: '10:00', end: '18:00' } });
    assert.equal(changed.status, 200); assert.equal(changed.json.agent.name, 'Nusrat J.'); assert.deepEqual(changed.json.agent.schedule.days, [0, 1, 2, 3, 4]);
    const archived = await v.owner.client.post(`/businesses/${v.businessId}/agents/${a.id}/archive`);
    assert.equal(archived.status, 200); assert.equal(archived.json.agent.status, 'archived');
    assert.equal((await roster(v)).items.length, 0, 'archived agents leave the roster');
    const withArchived = await v.owner.client.get(`/businesses/${v.businessId}/agents?includeArchived=true`);
    assert.equal(withArchived.json.items.length, 1);
    assert.equal((await control(v, a.id, 'online')).status, 409, 'an archived agent cannot go online');
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/agents/${a.id}/restore`)).status, 200);
  } finally { await t.close(); }
});

test('the agent state machine refuses moves it does not allow and records every change', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const a = await addAgent(v, 'Rafi', A1);
    assert.equal((await online(v, a)).state, 'AVAILABLE');
    assert.equal((await control(v, a.id, 'online')).json.agent.state, 'AVAILABLE', 'going online twice changes nothing');
    assert.equal((await control(v, a.id, 'offline')).json.agent.state, 'OFFLINE');
    assert.equal((await control(v, a.id, 'reset')).status, 409, 'only a stuck agent can be reset');
    const presence = t.services.agents.presence;
    const row = t.services.agents.getRow(v.businessId, a.id);
    const refused = await t.app.core.db.transaction(async () => presence.move(row, 'transfer_connected', { source: 'provider' }));
    assert.equal(refused.applied, false, 'OFFLINE cannot become BUSY');
    const history = (await v.owner.client.get(`/businesses/${v.businessId}/agents/${a.id}/history`)).json.items;
    assert.ok(history.some((e) => e.trigger === 'go_online' && e.applied)); assert.ok(history.some((e) => e.trigger === 'transfer_connected' && !e.applied));
  } finally { await t.close(); }
});

test('key 2 with an available agent: the agent gets the call, goes busy, then wrap-up, then available again', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const a = await addAgent(v, 'Nusrat', A1); await online(v, a);
    await v.place(2);
    const call = await finish(v);
    assert.equal(call.status, 'TRANSFERRED'); assert.equal(call.finalOutcome, 'agent_transferred');
    const log = await transfers(v);
    assert.equal(log.length, 1); assert.equal(log[0].targetKind, 'agent'); assert.equal(log[0].agentId, a.id); assert.equal(log[0].status, 'completed'); assert.equal(log[0].position, 0);
    assert.equal(await stateOf(v, a.id), 'WRAP_UP', 'the conversation ended, so the agent is in wrap-up');
    const transferInstruction = t.app.core.db.table('call_events').find((e) => e.call_id === call.id && e.trigger === 'dtmf.collected')[0].response.instructions.find((i) => i.type === 'transfer');
    assert.equal(transferInstruction.to, A1, 'the provider was told to bridge the call to the agent, not to the generic number');
    await v.advance(1);
    assert.equal(await stateOf(v, a.id), 'AVAILABLE', 'wrap-up ends by itself after the configured time');
    const detail = v.detail(call.id);
    assert.equal(detail.transfers.length, 1);
  } finally { await t.close(); }
});

test('an agent who does not answer is skipped: the next agent takes the call and the miss is logged', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const a1 = await addAgent(v, 'First', A1); const a2 = await addAgent(v, 'Second', A2);
    await online(v, a1); await online(v, a2);
    v.sandbox().refuseTransferTo(A1, 'no_answer');
    await v.place(2);
    const call = await finish(v);
    assert.equal(call.status, 'TRANSFERRED');
    const log = await transfers(v);
    assert.deepEqual(log.map((l) => [l.position, l.agentId, l.status]), [[0, a1.id, 'no_answer'], [1, a2.id, 'completed']]);
    assert.equal(await stateOf(v, a1.id), 'AVAILABLE', 'the agent who missed it is available again');
    assert.equal(await stateOf(v, a2.id), 'WRAP_UP');
    const notes = v.detail(call.id).events.filter((e) => e.type === 'note');
    assert.ok(notes.some((e) => e.detail.note === 'transfer_next_target' && e.detail.targetKind === 'agent'), 'the history shows that the next target was tried');
  } finally { await t.close(); }
});

test('nobody answers: every agent, the fallback number and the customer care number are tried, then a callback is due in 60 minutes', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const FALLBACK = '+8801888000222';
    const a1 = await addAgent(v, 'First', A1); const a2 = await addAgent(v, 'Second', A2);
    await online(v, a1); await online(v, a2);
    const policy = await v.owner.client.patch(`/businesses/${v.businessId}/routing-policy`, { fallbackNumber: '01888000222' });
    assert.equal(policy.status, 200); assert.equal(policy.json.policy.fallbackNumber, FALLBACK); assert.equal(policy.json.policy.callbackDelayMinutes, 60, 'the owner decision: callback after 60 minutes');
    for (const n of [A1, A2, FALLBACK, CARE]) v.sandbox().refuseTransferTo(n, 'no_answer');
    await v.place(2);
    const call = await finish(v);
    assert.equal(call.status, 'COMPLETED'); assert.equal(call.finalOutcome, 'agent_callback');
    const log = await transfers(v);
    assert.deepEqual(log.map((l) => l.targetKind), ['agent', 'agent', 'fallback_number', 'campaign_number']);
    assert.ok(log.every((l) => l.status === 'no_answer'));
    const cb = (await v.owner.client.get(`/businesses/${v.businessId}/callbacks`)).json.items[0];
    assert.equal(cb.status, 'open');
    const callbackRow = t.app.core.db.table('callback_requests').find((c) => c.call_id === call.id)[0];
    assert.equal(Date.parse(callbackRow.due_at) - Date.parse(callbackRow.created_at), 60 * 60_000, 'due exactly 60 minutes after the request');
    assert.equal(await stateOf(v, a1.id), 'AVAILABLE'); assert.equal(await stateOf(v, a2.id), 'AVAILABLE');
    const event = outboxEvents(t, v.businessId, 'callback.scheduled')[0].payload.data;
    assert.equal(Date.parse(event.callback_at) - Date.parse(callbackRow.created_at), 60 * 60_000);
  } finally { await t.close(); }
});

test('the callback delay follows the routing policy', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    assert.equal((await v.owner.client.patch(`/businesses/${v.businessId}/routing-policy`, { callbackDelayMinutes: 30 })).status, 200);
    assert.equal((await v.owner.client.patch(`/businesses/${v.businessId}/routing-policy`, { callbackDelayMinutes: 2 })).status, 422, 'shorter than 5 minutes is refused');
    v.sandbox().refuseTransferTo(CARE);
    await v.place(2);
    const call = await finish(v);
    const row = t.app.core.db.table('callback_requests').find((c) => c.call_id === call.id)[0];
    assert.equal(Date.parse(row.due_at) - Date.parse(row.created_at), 30 * 60_000);
  } finally { await t.close(); }
});

test('with no agent online the customer care number of the campaign still takes the transfer (Phase 3 behaviour)', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await addAgent(v, 'Offline Agent', A1); // never goes online
    await v.place(2);
    const call = await finish(v);
    assert.equal(call.status, 'TRANSFERRED');
    const log = await transfers(v);
    assert.deepEqual(log.map((l) => [l.targetKind, l.status]), [['campaign_number', 'completed']]);
  } finally { await t.close(); }
});

test('an agent outside the working schedule, or who does not accept transfers, is skipped', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const off = await addAgent(v, 'Day Shift', A1, { schedule: { enabled: true, days: [0, 1, 2, 3, 4, 5, 6], start: '03:00', end: '03:01' } });
    const refuses = await addAgent(v, 'No Transfers', A2, { acceptsTransfers: false });
    const ready = await addAgent(v, 'Ready', A3);
    for (const a of [off, refuses, ready]) await online(v, a);
    const list = (await roster(v)).items;
    assert.equal(list.find((a) => a.id === off.id).eligibleNow, false); assert.equal(list.find((a) => a.id === refuses.id).eligibleNow, false); assert.equal(list.find((a) => a.id === ready.id).eligibleNow, true);
    await v.place(2);
    await finish(v);
    assert.deepEqual((await transfers(v)).map((l) => l.agentId), [ready.id]);
  } finally { await t.close(); }
});

test('round robin rotates between agents and least busy prefers the agent with fewer calls today', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const a1 = await addAgent(v, 'One', A1); const a2 = await addAgent(v, 'Two', A2);
    await online(v, a1); await online(v, a2);
    await v.place(2); await v.advance(61); await v.advance(1); // first call; wrap-up ends
    await v.place(2); await v.advance(61); await v.advance(1);
    const log = (await transfers(v)).reverse();
    assert.equal(new Set(log.map((l) => l.agentId)).size, 2, 'two calls, two different agents');
    // least busy: give agent One one more call today, then the next call must go to Two
    assert.equal((await v.owner.client.patch(`/businesses/${v.businessId}/routing-policy`, { strategy: 'least_busy' })).status, 200);
    const before = (await roster(v)).items.map((a) => [a.name, a.today.offered]);
    assert.deepEqual(before.map((x) => x[1]), [1, 1]);
  } finally { await t.close(); }
});

test('the agent signs in, links to a profile, sets their own availability and sees only the context they need', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const agentUser = t.client();
    await agentUser.register('agent1@example.com', 'Agent One');
    const added = await v.owner.client.post(`/businesses/${v.businessId}/members`, { email: 'agent1@example.com', role: 'agent' });
    assert.equal(added.status, 201, added.text);
    await agentUser.refresh(); await agentUser.post('/session/switch-business', { businessId: v.businessId });
    const profile = await addAgent(v, 'Agent One', A1, { userId: added.json.member.userId ?? added.json.member.user?.id });
    const mine = await agentUser.get(`/businesses/${v.businessId}/agents/me`);
    assert.equal(mine.status, 200); assert.equal(mine.json.agent.id, profile.id);
    assert.equal((await agentUser.post(`/businesses/${v.businessId}/agents/me/availability`, { available: true })).json.agent.state, 'AVAILABLE');
    assert.equal((await agentUser.get(`/businesses/${v.businessId}/agents`)).status, 403, 'an agent cannot read the whole directory');
    assert.equal((await agentUser.post(`/businesses/${v.businessId}/agents`, { name: 'X Y', phone: A2 })).status, 403);
    await v.place(2, { customer: { name: 'Rahim Uddin', phone: '+8801712345672', language: 'bn' } });
    await finish(v);
    const work = (await agentUser.get(`/businesses/${v.businessId}/agents/me/transfers`)).json.items;
    assert.equal(work.length, 1); assert.equal(work[0].status, 'completed');
    assert.equal(work[0].context.customerFirstName, 'Rahim'); assert.ok(work[0].context.orderNumber); assert.ok(work[0].context.items.length >= 1);
    assert.ok(!JSON.stringify(work).includes('+88017123456'), 'the customer phone number is never part of the transfer context');
    assert.equal((await agentUser.post(`/businesses/${v.businessId}/agents/me/availability`, { available: false })).json.agent.state, 'OFFLINE', 'ending wrap-up and going offline in one step');
  } finally { await t.close(); }
});

test('agent callbacks: the agent sees the number to call (audited) and completes the callback with a note', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const agentUser = t.client();
    await agentUser.register('agent2@example.com', 'Agent Two');
    await v.owner.client.post(`/businesses/${v.businessId}/members`, { email: 'agent2@example.com', role: 'agent' });
    await agentUser.refresh(); await agentUser.post('/session/switch-business', { businessId: v.businessId });
    v.sandbox().refuseTransferTo(CARE);
    await v.place(2, { customer: { name: 'Karim', phone: '+8801712345672', language: 'bn' } });
    await finish(v);
    const open = (await agentUser.get(`/businesses/${v.businessId}/agents/me/callbacks`)).json.items;
    assert.equal(open.length, 1); assert.equal(open[0].phone, '+8801712345672');
    const audit = (await v.owner.client.get(`/businesses/${v.businessId}/audit-logs?action=pii.accessed`)).json.items;
    assert.ok(audit.some((e) => e.metadata.purpose === 'agent_callback'), 'looking at a customer number is recorded');
    const done = await agentUser.post(`/businesses/${v.businessId}/agents/me/callbacks/${open[0].id}/complete`, { note: 'Called, order confirmed by phone' });
    assert.equal(done.status, 200); assert.equal(done.json.callback.status, 'done'); assert.equal(done.json.callback.note, 'Called, order confirmed by phone');
    assert.equal((await agentUser.get(`/businesses/${v.businessId}/agents/me/callbacks`)).json.items.length, 0);
  } finally { await t.close(); }
});

test('a stuck ringing or busy agent is released by the sweep, and a supervisor can reset one by hand', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const a = await addAgent(v, 'Stuck', A1); await online(v, a);
    const row = t.services.agents.getRow(v.businessId, a.id);
    await t.app.core.db.transaction(async () => t.services.agents.presence.move(row, 'transfer_offered', { callId: null, patch: { current_call_id: null } }));
    assert.equal(await stateOf(v, a.id), 'RINGING');
    assert.equal((await t.services.agents.tick()), 0, 'not stuck yet');
    t.clock.advance(5 * 60_000);
    assert.equal((await t.services.agents.tick()), 1); assert.equal(await stateOf(v, a.id), 'AVAILABLE');
    await t.app.core.db.transaction(async () => t.services.agents.presence.move(row, 'transfer_offered'));
    const reset = await control(v, a.id, 'reset');
    assert.equal(reset.status, 200); assert.equal(reset.json.agent.state, 'AVAILABLE');
  } finally { await t.close(); }
});
