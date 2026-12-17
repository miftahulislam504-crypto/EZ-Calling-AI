import test from 'node:test';
import assert from 'node:assert/strict';
import { orderStatus, outboxEvents, outboxTypes, phoneFor, setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';

const finalOf = async (v, minutes = 61) => { await v.advance(minutes); return v.calls()[0]; };

test('an order creates a waiting call 60 minutes later and the order moves to confirmation pending', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const placed = await v.place(1);
    const [call] = v.calls();
    assert.equal(orderStatus(t, v.businessId, call.orderId), 'CONFIRMATION_PENDING', 'the workflow started with the order');
    assert.equal(call.externalOrderId, placed.orderId);
    assert.equal(call.status, 'SCHEDULED'); assert.equal(call.attemptCount, 0); assert.equal(call.purpose, 'order_confirmation');
    assert.equal(Date.parse(call.scheduledFor) - t.clock.nowMs(), 60 * 60_000 - 30_000, 'placed 30 seconds ago, so due 60 minutes after the order was placed');
    await v.advance(30);
    assert.equal(v.calls()[0].attemptCount, 0, 'nothing is dialed early');
    assert.ok(outboxTypes(t, v.businessId).includes('call.scheduled'));
  } finally { await t.close(); }
});

test('key 1: the order is confirmed, the call completes and the website is told', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const placed = await v.place(1);
    const call = await finalOf(v);
    assert.equal(call.status, 'COMPLETED'); assert.equal(call.finalOutcome, 'confirmed'); assert.equal(call.customerResponse, 'confirm'); assert.equal(call.providerOutcome, 'answered'); assert.equal(call.attemptCount, 1);
    assert.equal(orderStatus(t, v.businessId, call.orderId), 'CONFIRMED');
    const types = outboxTypes(t, v.businessId);
    for (const type of ['call.scheduled', 'call.started', 'order.confirmed', 'call.completed', 'workflow.completed']) assert.ok(types.includes(type), `${type} in ${types}`);
    const completed = outboxEvents(t, v.businessId, 'call.completed')[0].payload.data;
    assert.equal(completed.order_id, placed.orderId); assert.equal(completed.customer_response, 'confirm'); assert.ok(completed.duration_seconds > 0);
    const detail = v.detail(call.id);
    assert.equal(detail.attempts.length, 1); assert.equal(detail.attempts[0].providerOutcome, 'answered'); assert.equal(detail.attempts[0].customerResponse, 'confirm');
    assert.deepEqual(detail.events.filter((e) => e.type === 'state_change' && e.applied).map((e) => e.to), ['SCHEDULED', 'QUEUED', 'SUBMITTING', 'RINGING', 'ANSWERED', 'IN_PROGRESS', 'COMPLETED']);
  } finally { await t.close(); }
});

test('the prompts and order details are pinned when the call is queued', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1);
    const call = await finalOf(v);
    const { pinned } = v.detail(call.id);
    assert.equal(pinned.flow.id, 'fixed-order-confirmation'); assert.equal(pinned.prompts.menu.version, 1); assert.equal(pinned.order.items, 1);
    assert.ok(pinned.prompts.intro && pinned.prompts.order_summary && pinned.prompts.goodbye);
    // what the customer was told: the spoken text of the introduction and summary in Bangla
    const row = t.app.core.db.table('call_events').find((e) => e.call_id === call.id && e.trigger === 'call.answered')[0];
    const said = row.response.instructions.filter((i) => i.type === 'say').map((i) => i.text).join(' ');
    assert.match(said, /অর্ডার নম্বর/u);
    assert.match(said, /মোট মূল্য/u);
    const menu = row.response.instructions.find((i) => i.type === 'collect_dtmf');
    assert.equal(menu.timeoutSeconds, 8); assert.equal(menu.digits, 1);
    assert.match(menu.prompt[0].text, /এক চাপুন/u);
  } finally { await t.close(); }
});

test('key 2: the call is transferred to customer care and the order stays unconfirmed', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(2);
    const call = await finalOf(v);
    assert.equal(call.status, 'TRANSFERRED'); assert.equal(call.finalOutcome, 'agent_transferred'); assert.equal(call.customerResponse, 'agent');
    assert.equal(orderStatus(t, v.businessId, call.orderId), 'CONFIRMATION_PENDING');
    const event = outboxEvents(t, v.businessId, 'agent.requested')[0].payload.data;
    assert.equal(event.transfer_result, 'transferred');
    const row = t.app.core.db.table('call_events').find((e) => e.call_id === call.id && e.trigger === 'dtmf.collected')[0];
    const transfer = row.response.instructions.find((i) => i.type === 'transfer');
    assert.equal(transfer.to, '+8801999000111'); assert.equal(transfer.timeoutSeconds, 25);
  } finally { await t.close(); }
});

test('key 2 when nobody answers the transfer: apology, a callback request, and the order is untouched', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(0);
    const call = await finalOf(v);
    assert.equal(call.status, 'COMPLETED'); assert.equal(call.finalOutcome, 'agent_callback');
    assert.equal(orderStatus(t, v.businessId, call.orderId), 'CONFIRMATION_PENDING');
    const callbacks = t.services.calls.listCallbacks(v.businessId, { status: 'open' });
    assert.equal(callbacks.length, 1); assert.equal(callbacks[0].reason, 'agent_unavailable');
    assert.equal(outboxEvents(t, v.businessId, 'agent.requested')[0].payload.data.transfer_result, 'failed');
    assert.ok(outboxEvents(t, v.businessId, 'callback.scheduled').length === 1);
    const failed = t.app.core.db.table('call_events').find((e) => e.call_id === call.id && e.trigger === 'transfer.failed')[0];
    assert.match(failed.response.instructions.find((i) => i.type === 'say').text, /উপলব্ধ নেই/u);
  } finally { await t.close(); }
});

test('key 2 without a customer care number goes to the callback route at once', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t, { transferNumber: '' });
    await v.place(2);
    const call = await finalOf(v);
    assert.equal(call.finalOutcome, 'agent_callback'); assert.equal(t.services.calls.listCallbacks(v.businessId, { status: 'open' }).length, 1);
  } finally { await t.close(); }
});

test('key 3 records a cancellation request; the order is not cancelled', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(3);
    const call = await finalOf(v);
    assert.equal(call.finalOutcome, 'cancellation_requested');
    assert.equal(orderStatus(t, v.businessId, call.orderId), 'CANCELLATION_REQUESTED', 'a request, not a cancellation');
    assert.ok(outboxTypes(t, v.businessId).includes('order.cancellation_requested'));
    assert.ok(!outboxTypes(t, v.businessId).includes('order.confirmed'));
  } finally { await t.close(); }
});

test('open callbacks can be completed from the API', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(0);
    await v.advance(61);
    const list = await v.owner.client.get(`/businesses/${v.businessId}/callbacks?status=open`);
    assert.equal(list.json.items.length, 1);
    const done = await v.owner.client.post(`/businesses/${v.businessId}/callbacks/${list.json.items[0].id}/complete`, {});
    assert.equal(done.status, 200); assert.equal(done.json.callback.status, 'done');
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/callbacks/${list.json.items[0].id}/complete`, {})).status, 409);
  } finally { await t.close(); }
});

test('the customer sees nothing but their own number masked in the API', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1);
    await v.advance(61);
    const r = await v.owner.client.get(`/businesses/${v.businessId}/calls`);
    assert.equal(r.status, 200);
    assert.ok(!r.text.includes(phoneFor(1)), 'the full number is never in a call list');
    assert.match(r.json.items[0].phone, /\*/);
  } finally { await t.close(); }
});
