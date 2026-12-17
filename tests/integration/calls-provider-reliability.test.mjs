import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSignature } from '../../packages/provider-sdk/src/index.mjs';
import { orderStatus, setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';

const attemptRows = (t) => t.app.core.db.table('call_attempts').find(() => true);
const eventRows = (t, callId) => t.app.core.db.table('call_events').find((e) => e.call_id === callId);

/** Post a callback the way a provider would, signed with the account's webhook secret. */
async function post(t, v, payload, { secret = v.webhookSecret, timestamp = Math.floor(t.clock.nowMs() / 1000), signature, accountId = v.account.id } = {}) {
  const raw = JSON.stringify(payload);
  const headers = { 'content-type': 'application/json', 'x-provider-timestamp': String(timestamp) };
  if (signature !== null) headers['x-provider-signature'] = signature ?? computeSignature(secret, raw, String(timestamp));
  const res = await fetch(`${t.base}/api/v1/provider-webhooks/${accountId}`, { method: 'POST', headers, body: raw });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
const event = (call, type, extra = {}, id = null) => ({ event_id: id ?? `e_${type}_${Math.random().toString(36).slice(2, 8)}`, type, call_id: call.id, client_reference: call.clientReference, occurred_at: new Date().toISOString(), ...extra });

/** A call that has been dialed but is not played out: the test sends each callback itself. */
async function dialManually(t, digit = 1) {
  const v = await setupVoice(t);
  v.sandbox().setAutoplay(false);
  await v.place(digit);
  await v.advance(61);
  const sandboxCall = v.sandbox().calls()[0];
  return { v, sandboxCall, call: () => v.calls()[0] };
}

test('a callback must carry a valid signature, a fresh timestamp and name a real account', async () => {
  const t = await startVoiceApp();
  try {
    const { v, sandboxCall, call } = await dialManually(t);
    const body = event(sandboxCall, 'call.answered');
    assert.equal((await post(t, v, body, { signature: null })).status, 401, 'unsigned');
    assert.equal((await post(t, v, body, { signature: 'f'.repeat(64) })).status, 401, 'forged');
    assert.equal((await post(t, v, body, { secret: 'whsec_not_the_secret' })).status, 401, 'signed with another secret');
    assert.equal((await post(t, v, body, { timestamp: Math.floor(t.clock.nowMs() / 1000) - 3600 })).status, 401, 'an old callback is a replay');
    assert.equal((await post(t, v, body, { accountId: '00000000-0000-4000-8000-000000000000' })).status, 404);
    assert.equal(call().status, 'RINGING', 'none of these changed the call');
    assert.equal((await post(t, v, body)).status, 200);
    assert.equal(call().status, 'IN_PROGRESS');
  } finally { await t.close(); }
});

test('a callback can be repeated: the same event id gives the same answer and changes nothing twice', async () => {
  const t = await startVoiceApp();
  try {
    const { v, sandboxCall, call } = await dialManually(t);
    await post(t, v, event(sandboxCall, 'call.answered'));
    const press = event(sandboxCall, 'dtmf.collected', { digits: '1' }, 'e_press_one');
    const first = await post(t, v, press);
    const second = await post(t, v, press);
    assert.equal(first.status, 200); assert.deepEqual(second.json, first.json, 'the provider gets the same instructions again');
    assert.equal(call().finalOutcome, 'confirmed');
    assert.equal(eventRows(t, call().id).filter((e) => e.dedupe_key?.endsWith(':e_press_one')).length, 1);
    assert.equal(t.app.core.db.table('order_events').find((e) => e.event_type !== undefined && e.to_status === 'CONFIRMED').length, 1, 'the order was confirmed once');
    assert.equal(orderStatus(t, v.businessId, call().orderId), 'CONFIRMED');
  } finally { await t.close(); }
});

test('callbacks that arrive late or out of order are recorded and never move the call backwards', async () => {
  const t = await startVoiceApp();
  try {
    const { v, sandboxCall, call } = await dialManually(t);
    await post(t, v, event(sandboxCall, 'call.answered')); // arrives before ringing
    assert.equal(call().status, 'IN_PROGRESS');
    const late = await post(t, v, event(sandboxCall, 'call.ringing'));
    assert.equal(late.status, 200); assert.equal(call().status, 'IN_PROGRESS', 'ringing after answered is ignored');
    assert.equal((await post(t, v, event(sandboxCall, 'call.no_answer'))).status, 200); assert.equal(call().status, 'IN_PROGRESS', 'no answer after answered is ignored');
    await post(t, v, event(sandboxCall, 'transfer.connected')); assert.equal(call().status, 'IN_PROGRESS', 'a transfer that was never asked for is ignored');
    await post(t, v, event(sandboxCall, 'dtmf.collected', { digits: '1' }));
    assert.equal(call().status, 'COMPLETED');
    await post(t, v, event(sandboxCall, 'dtmf.collected', { digits: '3' })); // a second keypress after the decision
    assert.equal(call().finalOutcome, 'confirmed'); assert.equal(orderStatus(t, v.businessId, call().orderId), 'CONFIRMED', 'the later key did not turn it into a cancellation request');
    const ignored = eventRows(t, call().id).filter((e) => e.type === 'provider_event' && !e.applied).map((e) => e.trigger);
    assert.ok(ignored.includes('call.ringing') && ignored.includes('call.no_answer') && ignored.includes('transfer.connected'), ignored.join());
  } finally { await t.close(); }
});

test('a callback for a call the platform does not know changes nothing', async () => {
  const t = await startVoiceApp();
  try {
    const { v, call } = await dialManually(t);
    const r = await post(t, v, { event_id: 'e_x', type: 'call.answered', call_id: 'sbx_999999', client_reference: '11111111-1111-4111-8111-111111111111', occurred_at: new Date().toISOString() });
    assert.equal(r.status, 200); assert.deepEqual(r.json.instructions, []);
    assert.equal(call().status, 'RINGING');
  } finally { await t.close(); }
});

test('a provider timeout is reconciled, not retried: the call that was created is adopted and dialed only once', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    v.sandbox().failNext('timeout_created');
    await v.place(1);
    await v.advance(61);
    const call = v.calls()[0];
    assert.equal(call.finalOutcome, 'confirmed', JSON.stringify(v.detail(call.id).events.map((e) => [e.trigger, e.applied])));
    assert.equal(v.sandbox().calls().length, 1, 'exactly one call exists at the provider');
    assert.equal(attemptRows(t).length, 1); assert.equal(attemptRows(t)[0].submit_state, 'accepted'); assert.equal(call.attemptCount, 1);
  } finally { await t.close(); }
});

test('a timeout where no call was created is released after repeated checks and then tried again safely', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    v.sandbox().failNext('timeout_not_created');
    await v.place(1);
    await v.advance(61);
    let call = v.calls()[0];
    assert.equal(call.status, 'SCHEDULED'); assert.equal(call.attemptCount, 0, 'the lost attempt does not count'); assert.equal(call.holdReason, 'provider_unavailable');
    assert.equal(attemptRows(t)[0].submit_state, 'rejected'); assert.equal(attemptRows(t)[0].reconcile_checks, 3);
    await v.advance(3);
    call = v.calls()[0];
    assert.equal(call.finalOutcome, 'confirmed'); assert.equal(v.sandbox().calls().length, 1); assert.equal(call.attemptCount, 1); assert.equal(attemptRows(t).length, 2);
  } finally { await t.close(); }
});

test('a late callback for a released attempt is answered with hang-up and ignored', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    v.sandbox().setAutoplay(false);
    v.sandbox().failNext('timeout_not_created');
    await v.place(1);
    await v.advance(61);
    const released = attemptRows(t).find((a) => a.submit_state === 'rejected');
    await v.advance(3); // a second attempt is made
    const current = v.calls()[0];
    const late = await post(t, v, { event_id: 'e_late', type: 'call.answered', call_id: 'sbx_late', client_reference: released.client_reference, occurred_at: new Date().toISOString() });
    assert.deepEqual(late.json.instructions, [{ type: 'hangup' }]);
    assert.equal(v.calls()[0].status, current.status, 'the current attempt is untouched');
  } finally { await t.close(); }
});

test('when the provider is down the call waits without using an attempt, and goes through when it recovers', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    v.sandbox().failNext('unavailable');
    await v.place(1);
    await v.advance(61);
    let call = v.calls()[0];
    assert.equal(call.status, 'SCHEDULED'); assert.equal(call.attemptCount, 0); assert.equal(call.holdReason, 'provider_unavailable');
    assert.equal(Math.round((Date.parse(call.nextAttemptAt) - t.clock.nowMs()) / 1000), 120);
    await v.advance(1); assert.equal(v.calls()[0].attemptCount, 0, 'not yet');
    await v.advance(2);
    call = v.calls()[0];
    assert.equal(call.finalOutcome, 'confirmed'); assert.equal(call.attemptCount, 1);
  } finally { await t.close(); }
});

test('repeated provider failures open the circuit breaker, which is visible on the account and stops new calls', async () => {
  const t = await startVoiceApp({ PROVIDER_CIRCUIT_THRESHOLD: '2' });
  try {
    const v = await setupVoice(t);
    v.sandbox().failNext('unavailable'); v.sandbox().failNext('unavailable');
    await v.place(1);
    await v.place(1, { customer: { name: 'Karim', phone: '+8801812345671', language: 'bn' } });
    await v.advance(61);
    let account = (await v.owner.client.get(`/businesses/${v.businessId}/provider-accounts`)).json.items[0];
    assert.equal(account.consecutiveFailures, 2); assert.ok(account.circuitOpenUntil, 'the breaker is open');
    const pick = t.services.providers.select({ businessId: v.businessId, environment: 'test', usage: () => ({ active: 0, startedLastMinute: 0 }) });
    assert.equal(pick.ok, false); assert.equal(pick.reason, 'provider_unavailable'); assert.ok(pick.untilMs > t.clock.nowMs());
    assert.ok(v.calls().every((c) => c.attemptCount === 0 && c.status === 'SCHEDULED'), 'both calls wait without using an attempt');
    await v.advance(3);
    account = (await v.owner.client.get(`/businesses/${v.businessId}/provider-accounts`)).json.items[0];
    assert.equal(account.consecutiveFailures, 0, 'a success closes it'); assert.equal(account.circuitOpenUntil, null);
    assert.ok(v.calls().every((c) => c.finalOutcome === 'confirmed'));
  } finally { await t.close(); }
});

test('a call the provider refuses is stopped and sent to the failure queue; replaying it starts a new call', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    v.sandbox().failNext('rejected');
    await v.place(1);
    await v.advance(61);
    const call = v.calls()[0];
    assert.equal(call.status, 'FAILED'); assert.equal(call.finalOutcome, 'needs_review'); assert.equal(call.reviewReason, 'provider_rejected_call'); assert.equal(call.attemptCount, 0);
    const open = (await v.owner.client.get(`/businesses/${v.businessId}/dead-letters?status=open`)).json.items.find((d) => d.source === 'call');
    assert.ok(open, 'in the failure queue');
    const replay = await v.owner.client.post(`/businesses/${v.businessId}/dead-letters/${open.id}/replay`, {});
    assert.equal(replay.status, 200, replay.text);
    await v.advance(1);
    const calls = v.calls();
    assert.equal(calls.length, 2); assert.ok(calls.some((c) => c.finalOutcome === 'confirmed'));
  } finally { await t.close(); }
});

test('a call that goes silent is closed by reconciliation once the provider says it is over', async () => {
  const t = await startVoiceApp();
  try {
    const { v, sandboxCall, call } = await dialManually(t);
    await post(t, v, event(sandboxCall, 'call.ringing'));
    await post(t, v, event(sandboxCall, 'call.answered'));
    assert.equal(call().status, 'IN_PROGRESS');
    await v.advance(30); assert.equal(call().status, 'IN_PROGRESS', 'recent: left alone');
    v.sandbox().endSilently(sandboxCall.id);
    await v.advance(30);
    assert.equal(call().status, 'SCHEDULED', 'treated as a customer who hung up, so the retry policy applies'); assert.equal(call().customerResponse, 'hangup');
    assert.ok(attemptRows(t)[0].ended_at);
    assert.ok(eventRows(t, call().id).some((e) => e.detail?.note === 'closed_by_reconciliation'));
  } finally { await t.close(); }
});

test('cancelling a ringing call hangs up at the provider', async () => {
  const t = await startVoiceApp();
  try {
    const { v, sandboxCall, call } = await dialManually(t);
    assert.equal(call().status, 'RINGING');
    const r = await v.owner.client.post(`/businesses/${v.businessId}/calls/${call().id}/cancel`, {});
    assert.equal(r.status, 200, r.text);
    await v.drive();
    assert.equal(call().status, 'CANCELLED');
    assert.equal(v.sandbox().calls().find((c) => c.id === sandboxCall.id).ended, true, 'the provider call was ended');
    assert.ok(v.sandbox().calls()[0].log.some((l) => l.type === 'call.ended'), 'the provider was told to end the call');
    await post(t, v, event(sandboxCall, 'call.answered'));
    assert.equal(call().status, 'CANCELLED', 'a customer answering a cancelled call does not revive it');
  } finally { await t.close(); }
});
