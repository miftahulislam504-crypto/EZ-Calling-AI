import test from 'node:test';
import assert from 'node:assert/strict';
import { orderStatus, outboxTypes, phoneFor, sampleEvent, setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';

const attempts = (t) => t.app.core.db.table('call_attempts').find(() => true);
const later = (t, minutes = 0) => new Date(t.clock.nowMs() + minutes * 60_000).toISOString();

// ---- retry policy (owner decision OD-02: three attempts, thirty minutes apart)

test('no answer: retried 30 minutes later, three attempts in all, then the call ends as unreached and the order stays unconfirmed', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(4);
    await v.advance(61);
    let call = v.calls()[0];
    assert.equal(call.status, 'SCHEDULED'); assert.equal(call.attemptCount, 1); assert.equal(call.providerOutcome, 'no_answer');
    assert.equal(Math.round((Date.parse(call.nextAttemptAt) - t.clock.nowMs()) / 60_000), 30);
    await v.advance(29); assert.equal(v.calls()[0].attemptCount, 1, 'not before the gap has passed');
    await v.advance(2); assert.equal(v.calls()[0].attemptCount, 2);
    await v.advance(31);
    call = v.calls()[0];
    assert.equal(call.status, 'FAILED'); assert.equal(call.finalOutcome, 'unreached'); assert.equal(call.attemptCount, 3);
    assert.equal(orderStatus(t, v.businessId, call.orderId), 'CONFIRMATION_PENDING', 'owner decision OD-03: unreached stays unconfirmed');
    await v.advance(600); assert.equal(v.calls()[0].attemptCount, 3, 'no fourth attempt');
    const failed = t.app.core.db.table('outbox_events').find((e) => e.event_type === 'call.failed').map((e) => e.payload.data);
    assert.deepEqual(failed.map((f) => f.will_retry), [true, true, false]);
    assert.ok(outboxTypes(t, v.businessId).includes('workflow.completed'));
  } finally { await t.close(); }
});

test('busy waits a shorter time than no answer, never less than the contact policy minimum gap', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(5);
    await v.advance(61);
    const call = v.calls()[0];
    assert.equal(call.providerOutcome, 'busy');
    assert.equal(Math.round((Date.parse(call.nextAttemptAt) - t.clock.nowMs()) / 60_000), 15);
  } finally { await t.close(); }
});

test('an invalid key twice, a silent line and a hang-up are each retried, and the customer response is recorded apart from the provider outcome', async () => {
  for (const [digit, response] of [[6, 'invalid_input'], [7, 'no_input'], [8, 'hangup']]) {
    const t = await startVoiceApp();
    try {
      const v = await setupVoice(t);
      await v.place(digit);
      await v.advance(61);
      const call = v.calls()[0];
      assert.equal(call.status, 'SCHEDULED', response); assert.equal(call.providerOutcome, 'answered', 'the network answered'); assert.equal(call.customerResponse, response, 'but the customer did not decide');
      assert.equal(orderStatus(t, v.businessId, call.orderId), 'CONFIRMATION_PENDING');
    } finally { await t.close(); }
  }
});

test('a network failure while ringing is retried like no answer', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(9);
    await v.advance(61);
    const call = v.calls()[0];
    assert.equal(call.status, 'SCHEDULED'); assert.equal(call.providerOutcome, 'failed');
  } finally { await t.close(); }
});

// ---- one workflow per order, and website events stop the call

test('a duplicate event creates no second call, and a second manual start is refused while one is active', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const placed = await v.place(1);
    const again = await v.api.post('/events', sampleEvent('order.created', { order_id: placed.orderId, customer: { name: 'Rahim Uddin', phone: phoneFor(1), language: 'bn' }, items: [{ name: 'Product A', quantity: 2 }], total_amount: 1200, currency: 'BDT', status: 'PENDING' }, { event_id: 'evt_second_try', occurred_at: later(t, -1) }));
    assert.ok([200, 202].includes(again.status));
    assert.equal(v.calls().length, 1);
    const manual = await v.owner.client.post(`/businesses/${v.businessId}/orders/${v.calls()[0].orderId}/confirmation-call`, {});
    assert.equal(manual.status, 409); assert.match(manual.json.error.message, /already active/);
  } finally { await t.close(); }
});

test('the website cancelling the order before the call stops the call and nothing is dialed', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const placed = await v.place(1);
    await v.advance(20);
    const r = await v.api.post('/events', sampleEvent('order.cancelled', { order_id: placed.orderId }, { occurred_at: later(t) }));
    assert.equal(r.status, 202, r.text);
    const call = v.calls()[0];
    assert.equal(call.status, 'CANCELLED'); assert.equal(call.finalOutcome, 'cancelled'); assert.equal(call.holdReason, 'order_cancelled');
    await v.advance(60);
    assert.equal(attempts(t).length, 0, 'no attempt was ever made');
  } finally { await t.close(); }
});

test('the order changing state while a retry waits cancels the retry', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const placed = await v.place(4);
    await v.advance(61);
    assert.equal(v.calls()[0].status, 'SCHEDULED');
    const r = await v.api.post('/events', sampleEvent('order.cancellation_requested', { order_id: placed.orderId }, { occurred_at: later(t) }));
    assert.equal(r.status, 202, r.text);
    assert.equal(v.calls()[0].status, 'CANCELLED');
    await v.advance(120); assert.equal(attempts(t).length, 1);
  } finally { await t.close(); }
});

test('an order with no valid phone number is never dialed and is flagged for a person', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1, { customer: { name: 'No Phone', phone: '12345', language: 'bn' } });
    const call = v.calls()[0];
    assert.equal(call.status, 'FAILED'); assert.equal(call.reviewReason, 'invalid_number'); assert.equal(call.phone, null);
    await v.advance(120); assert.equal(attempts(t).length, 0);
    const open = (await v.owner.client.get(`/businesses/${v.businessId}/dead-letters?status=open`)).json.items;
    assert.ok(open.some((d) => d.source === 'call'), 'the call is in the failure queue');
  } finally { await t.close(); }
});

// ---- quiet hours, pause, emergency stop

test('quiet hours: a call due at night waits until 07:00 business time', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t, { campaign: { delayMinutes: 420 } }); // placed 10:00Z = 16:00 Dhaka, due 17:00Z = 23:00 Dhaka
    await v.place(1);
    await v.advance(421);
    let call = v.calls()[0];
    assert.equal(call.attemptCount, 0, 'held'); assert.equal(call.holdReason, 'quiet_hours');
    assert.equal(call.nextAttemptAt, '2026-11-24T01:00:00.000Z');
    await v.advance(7 * 60); // 00:30Z
    assert.equal(v.calls()[0].attemptCount, 0);
    await v.advance(70); // 01:11Z = 07:11 Dhaka
    call = v.calls()[0];
    assert.equal(call.finalOutcome, 'confirmed');
    assert.equal(call.holdReason, null);
  } finally { await t.close(); }
});

test('a business pause holds every call until it is resumed', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1);
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/contact-policy/pause`, { reason: 'Stock count' })).status, 200);
    await v.advance(70);
    let call = v.calls()[0];
    assert.equal(call.attemptCount, 0); assert.equal(call.holdReason, 'business_paused');
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/contact-policy/resume`, {})).status, 200);
    await v.advance(2);
    call = v.calls()[0];
    assert.equal(call.finalOutcome, 'confirmed');
  } finally { await t.close(); }
});

test('the global emergency stop holds calls in every workspace', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1);
    const on = await v.owner.client.post('/admin/emergency-stop', { enabled: true, reason: 'Provider incident' });
    assert.equal(on.status, 200, on.text);
    await v.advance(70);
    assert.equal(v.calls()[0].attemptCount, 0); assert.equal(v.calls()[0].holdReason, 'emergency_stop');
    await v.owner.client.post('/admin/emergency-stop', { enabled: false });
    await v.advance(2);
    assert.equal(v.calls()[0].finalOutcome, 'confirmed');
  } finally { await t.close(); }
});

test('a draft or paused campaign never dials, and a provider that is paused holds the call', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1);
    await v.owner.client.post(`/businesses/${v.businessId}/campaigns/${v.campaign.id}/status`, { status: 'paused' });
    await v.advance(70);
    assert.equal(v.calls()[0].holdReason, 'campaign_paused'); assert.equal(v.calls()[0].attemptCount, 0);
    await v.owner.client.post(`/businesses/${v.businessId}/campaigns/${v.campaign.id}/status`, { status: 'active' });
    await v.owner.client.patch(`/businesses/${v.businessId}/provider-accounts/${v.account.id}`, { status: 'paused' });
    await v.advance(5);
    assert.equal(v.calls()[0].holdReason, 'no_provider'); assert.equal(v.calls()[0].attemptCount, 0);
    await v.owner.client.patch(`/businesses/${v.businessId}/provider-accounts/${v.account.id}`, { status: 'active' });
    await v.advance(5);
    assert.equal(v.calls()[0].finalOutcome, 'confirmed');
  } finally { await t.close(); }
});

// ---- consent and suppression

test('an opt-out stops a waiting call at once and blocks later calls to the number', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1);
    const add = await v.owner.client.post(`/businesses/${v.businessId}/suppression`, { phone: phoneFor(1), reason: 'opt_out' });
    assert.equal(add.status, 201, add.text);
    let call = v.calls()[0];
    assert.equal(call.status, 'CANCELLED'); assert.equal(call.finalOutcome, 'blocked'); assert.equal(call.holdReason, 'suppressed');
    await v.advance(120); assert.equal(attempts(t).length, 0);
    // a new order from the same number is blocked when its call comes due
    await v.place(1);
    await v.advance(61);
    assert.equal(v.calls().every((c) => c.finalOutcome === 'blocked'), true); assert.equal(attempts(t).length, 0);
    // lifting the entry lets a person start the call again
    const list = (await v.owner.client.get(`/businesses/${v.businessId}/suppression`)).json.items;
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/suppression/${list[0].id}/lift`, {})).status, 200);
    const restart = await v.owner.client.post(`/businesses/${v.businessId}/orders/${v.calls()[0].orderId}/confirmation-call`, {});
    assert.equal(restart.status, 201, restart.text);
  } finally { await t.close(); }
});

test('consent the customer refused at checkout blocks the call', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1, { customer: { name: 'Rahim', phone: phoneFor(1), language: 'bn', consent: { transactional: false, source: 'checkout', text_version: 'v1' } } });
    await v.advance(61);
    const call = v.calls()[0];
    assert.equal(call.status, 'CANCELLED'); assert.equal(call.finalOutcome, 'blocked'); assert.equal(call.holdReason, 'no_consent'); assert.equal(attempts(t).length, 0);
  } finally { await t.close(); }
});

test('consent given at checkout is recorded with its source; the order itself is the default basis', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1, { customer: { name: 'Rahim', phone: phoneFor(1), language: 'bn', consent: { transactional: true, promotional: false, source: 'checkout', text_version: 'v2' } } });
    await v.place(2);
    const rows = t.app.core.db.table('contact_consents').find(() => true);
    const explicit = rows.find((r) => r.basis === 'explicit_checkout' && r.purpose === 'transactional');
    assert.equal(explicit.status, 'granted'); assert.match(explicit.source, /^checkout:ORD-/); assert.match(explicit.note, /v2/);
    assert.equal(rows.find((r) => r.purpose === 'promotional').status, 'withdrawn');
    assert.ok(rows.some((r) => r.basis === 'order_relationship'), 'no consent data: the order relationship is recorded as the basis');
  } finally { await t.close(); }
});

test('with explicit consent required, the order relationship alone is not enough', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    assert.equal((await v.owner.client.patch(`/businesses/${v.businessId}/contact-policy`, { requireExplicitConsent: true })).status, 200);
    await v.place(1);
    await v.place(2, { customer: { name: 'Karim', phone: phoneFor(2), language: 'bn', consent: { transactional: true, source: 'checkout' } } });
    await v.advance(61);
    const byPhone = Object.fromEntries(v.calls().map((c) => [c.externalOrderId, c]));
    assert.equal(byPhone['ORD-20001'].holdReason, 'no_consent');
    assert.ok(byPhone['ORD-20002'].finalOutcome, 'explicit consent: dialed');
    assert.notEqual(byPhone['ORD-20002'].holdReason, 'no_consent');
  } finally { await t.close(); }
});

// ---- contact limits and budget

test('the daily contact limit holds a second call to the same customer', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.owner.client.patch(`/businesses/${v.businessId}/contact-policy`, { dailyCapPerCustomer: 1, weeklyCapPerCustomer: 5, minGapMinutes: 0 });
    await v.place(4);
    await v.advance(61);
    assert.equal(v.calls()[0].attemptCount, 1);
    await v.advance(31);
    const call = v.calls()[0];
    assert.equal(call.attemptCount, 1, 'the retry waits for the limit'); assert.equal(call.holdReason, 'daily_contact_cap');
    assert.ok(Date.parse(call.nextAttemptAt) - t.clock.nowMs() > 22 * 3_600_000);
  } finally { await t.close(); }
});

test('a daily budget stops further calls until the next local day', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.owner.client.patch(`/businesses/${v.businessId}/provider-accounts/${v.account.id}`, { attemptFeeMinor: 500, ratePerMinuteMinor: 600 });
    await v.owner.client.patch(`/businesses/${v.businessId}/contact-policy`, { dailyBudgetMinor: 600 });
    await v.place(4); await v.place(4, { customer: { name: 'Karim', phone: phoneFor(4, '+880181234567'), language: 'bn' } });
    await v.advance(61);
    const calls = v.calls();
    assert.equal(calls.filter((c) => c.attemptCount > 0).length >= 1, true);
    await v.advance(31);
    assert.ok(v.calls().some((c) => c.holdReason === 'daily_budget_reached'), JSON.stringify(v.calls().map((c) => [c.attemptCount, c.holdReason])));
    const night = Date.parse(v.calls().find((c) => c.holdReason === 'daily_budget_reached').nextAttemptAt);
    assert.equal(night, Date.parse('2026-11-23T18:00:00Z'), 'next local midnight in Dhaka');
  } finally { await t.close(); }
});

test('the contact policy engine reports which rule held a call', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const base = { businessId: v.businessId, timeZone: 'Asia/Dhaka', nowMs: Date.parse('2026-11-23T10:00:00Z'), attemptTimesMs: [], activeCalls: 0, spentTodayMinor: 0 };
    const policy = t.services.contactPolicy;
    assert.deepEqual(policy.evaluate(base), { ok: true });
    assert.equal(policy.evaluate({ ...base, activeCalls: 5 }).reason, 'concurrency_limit');
    assert.equal(policy.evaluate({ ...base, attemptTimesMs: [base.nowMs - 5 * 60_000] }).reason, 'minimum_gap');
    assert.equal(policy.evaluate({ ...base, attemptTimesMs: [1, 2, 3, 4].map((n) => base.nowMs - n * 3_600_000) }).reason, 'daily_contact_cap');
    assert.equal(policy.evaluate({ ...base, nowMs: Date.parse('2026-11-23T20:00:00Z') }).check, 'E-06');
    assert.equal(policy.evaluate({ ...base, campaignPaused: true }).check, 'E-10');
  } finally { await t.close(); }
});

// ---- prompt versions are pinned per call

test('publishing a new prompt version affects the next call, not the one already pinned', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1);
    await v.advance(61);
    const first = v.detail(v.calls()[0].id);
    assert.equal(first.pinned.prompts.confirmed.version, 1);
    const draft = await v.owner.client.post(`/businesses/${v.businessId}/voice/prompts`, { slot: 'confirmed', text: 'আপনার অর্ডার নিশ্চিত হয়েছে। ধন্যবাদ।' });
    assert.equal(draft.status, 201, draft.text);
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/voice/prompts/${draft.json.prompt.id}/publish`, {})).status, 200);
    await v.place(1);
    await v.advance(61);
    const newest = v.calls().sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    assert.equal(v.detail(newest.id).pinned.prompts.confirmed.version, 2);
    assert.equal(v.detail(v.calls().find((c) => c.id === first.call.id).id).pinned.prompts.confirmed.version, 1, 'the earlier call keeps its version');
  } finally { await t.close(); }
});

// ---- manual controls

test('a person can cancel a waiting call, start it now, or start a new one for a waiting order', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1);
    const [call] = v.calls();
    const now = await v.owner.client.post(`/businesses/${v.businessId}/calls/${call.id}/start-now`, {});
    assert.equal(now.status, 200, now.text);
    await v.drive();
    assert.equal(v.calls()[0].finalOutcome, 'confirmed', 'dialed without waiting an hour');
    await v.place(2);
    const next = v.calls().find((c) => c.status === 'SCHEDULED');
    const cancel = await v.owner.client.post(`/businesses/${v.businessId}/calls/${next.id}/cancel`, {});
    assert.equal(cancel.status, 200); assert.equal(cancel.json.call.status, 'CANCELLED');
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/calls/${next.id}/cancel`, {})).status, 409, 'a finished call cannot be cancelled');
    const restart = await v.owner.client.post(`/businesses/${v.businessId}/orders/${next.orderId}/confirmation-call`, {});
    assert.equal(restart.status, 201, restart.text);
    await v.drive();
    assert.ok(['SCHEDULED', 'COMPLETED', 'TRANSFERRED'].includes(v.calls().find((c) => c.id === restart.json.call.id).status), 'the restarted call ran');
  } finally { await t.close(); }
});
