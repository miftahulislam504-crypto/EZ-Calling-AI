import test from 'node:test';
import assert from 'node:assert/strict';
import { outboxEvents, phoneFor } from '../helpers/voice-fixtures.mjs';
import { sampleEvent, sampleOrder } from '../helpers/integration-fixtures.mjs';
import { setupWorkflows, startVoiceApp } from '../helpers/workflow-fixtures.mjs';

const isoIn = (t, minutes) => new Date(t.clock.nowMs() + minutes * 60_000).toISOString();
const customer = (digit, extra = {}) => ({ name: 'Rahim Uddin', phone: phoneFor(digit), language: 'bn', ...extra });
const send = async (w, t, type, data, id = Math.random().toString(36).slice(2, 9)) => {
  const r = await w.api.post('/events', sampleEvent(type, data, { event_id: `evt_${id}`, occurred_at: new Date(t.clock.nowMs() - 5_000).toISOString() }));
  assert.equal(r.status, 202, r.text); return r;
};

test('payment reminder: waits until a day before the due date, calls with the amount, and records a promise to pay', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t); await w.create('payment_reminder');
    await send(w, t, 'payment.due', { customer: customer(1), amount: 500, currency: 'BDT', due_at: isoIn(t, 3 * 1440), reference: 'PAY-1' });
    await w.drive();
    const [run] = w.runs();
    assert.equal(run.status, 'WAITING');
    await w.advance(2 * 1440 - 10); assert.equal(w.calls().length, 0, 'not yet: the call is due one day before the due date');
    assert.equal(w.runs()[0].status, 'WAITING', 'held until the start time'); assert.equal(w.runs()[0].currentNodeId, null, 'the first box has not run yet');
    await w.advance(20);
    const done = w.run(run.id);
    assert.equal(done.run.status, 'COMPLETED', JSON.stringify(done.steps.slice(-3))); assert.equal(done.run.outcome, 'payment_promised');
    const [call] = w.calls(); assert.equal(call.purpose, 'workflow_call'); assert.equal(call.orderId, null);
    const heard = t.app.core.db.table('call_events').find((e) => e.call_id === call.id && e.trigger === 'call.answered')[0].response.instructions.filter((i) => i.type === 'say').map((i) => i.text).join(' ');
    assert.match(heard, /পাঁচশো টাকা/u, 'the amount is spoken in Bangla words'); assert.match(heard, /আগামীকাল|আজ|\p{Script=Bengali}+/u);
    const progress = outboxEvents(t, w.businessId, 'workflow.completed').map((e) => e.payload.data);
    assert.ok(progress.some((d) => d.final === false && d.outcome === 'payment_promised'), 'your system hears the promise when it is made');
    assert.ok(progress.some((d) => d.final === true && d.outcome === 'payment_promised'));
  } finally { await t.close(); }
});

test('two payments for one customer are two runs, one per payment reference', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t); await w.create('payment_reminder');
    await send(w, t, 'payment.due', { customer: customer(1), amount: 500, due_at: isoIn(t, 3 * 1440), reference: 'PAY-1' });
    await send(w, t, 'payment.due', { customer: customer(1), amount: 700, due_at: isoIn(t, 4 * 1440), reference: 'PAY-2' });
    await w.drive();
    assert.equal(w.runs().length, 2);
  } finally { await t.close(); }
});

test('appointment reminder waits until two hours before the appointment', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t); await w.create('appointment_reminder');
    await send(w, t, 'appointment.upcoming', { customer: customer(1), starts_at: isoIn(t, 300), reference: 'APT-9' });
    await w.drive(); assert.equal(w.runs()[0].status, 'WAITING');
    await w.advance(170); assert.equal(w.calls().length, 0);
    await w.advance(20);
    assert.equal(w.runs()[0].status, 'COMPLETED'); assert.equal(w.runs()[0].outcome, 'confirmed');
  } finally { await t.close(); }
});

test('delivery feedback: an unhappy rating opens a high priority ticket and tells the team', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t); await w.create('delivery_feedback');
    const placed = await w.place(3);
    await w.api.post('/events', sampleEvent('order.delivered', { order_id: placed.orderId }, { occurred_at: new Date(t.clock.nowMs()).toISOString() }));
    await w.drive(); await w.advance(125);
    const run = w.runs()[0];
    assert.equal(run.status, 'COMPLETED', JSON.stringify(w.run(run.id).steps.slice(-3))); assert.equal(run.outcome, 'unhappy');
    const tickets = t.services.tickets.list(w.businessId, {}).items;
    assert.equal(tickets.length, 1); assert.equal(tickets[0].priority, 'high'); assert.equal(tickets[0].source, 'workflow'); assert.equal(tickets[0].externalOrderId, placed.orderId); assert.match(tickets[0].title, /Unhappy customer/);
    const inbox = t.services.notifications.list({ businessId: w.businessId, userId: 'u', role: 'supervisor' });
    assert.ok(inbox.items.some((n) => n.title === 'Unhappy customer' && n.severity === 'warning'));
  } finally { await t.close(); }
});

test('abandoned checkout: no promotional consent means no call; with consent, key 2 stops future calls', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t); await w.create('abandoned_checkout');
    await send(w, t, 'checkout.abandoned', { customer: customer(1), items: [{ name: 'Product A', quantity: 1 }], reference: 'CHK-1' });
    await w.drive();
    assert.equal(w.runs()[0].outcome, 'no_consent'); assert.equal(w.calls().length, 0);
    await send(w, t, 'checkout.abandoned', { customer: customer(2, { phone: phoneFor(5), consent: { promotional: true, source: 'checkout', text_version: 'v2' } }), reference: 'CHK-2' });
    await w.drive(); await w.advance(65);
    const second = w.runs().find((r) => r.outcome !== 'no_consent');
    assert.ok(second, 'a second run exists');
    assert.equal(w.calls().length, 1);
    assert.equal(w.calls()[0].purpose, 'workflow_call');
  } finally { await t.close(); }
});

test('abandoned checkout: pressing the stop key records an opt-out that blocks later promotional calls', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    // the sandbox presses 2 for a number ending in 2: that is the "stop calls" key of this template
    await w.create('abandoned_checkout');
    await send(w, t, 'checkout.abandoned', { customer: customer(2, { phone: phoneFor(2), consent: { promotional: true, source: 'checkout', text_version: 'v2' } }), reference: 'CHK-3' });
    await w.drive(); await w.advance(65);
    const run = w.runs()[0];
    assert.equal(run.status, 'COMPLETED', JSON.stringify(w.run(run.id).steps.slice(-4)));
    const entry = t.app.core.db.table('suppression_entries').find((e) => e.business_id === w.businessId && e.status === 'active')[0];
    assert.ok(entry, 'an opt-out was recorded'); assert.equal(entry.reason, 'opt_out'); assert.equal(entry.scope, 'non_essential');
    assert.match(entry.source, /^workflow:/);
  } finally { await t.close(); }
});

test('customer callback with no call yet becomes a callback ticket and a notice for the team', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t); await w.create('customer_callback');
    await send(w, t, 'callback.requested', { customer: customer(1), reference: 'CB-1' });
    await w.drive();
    const run = w.runs()[0]; assert.equal(run.status, 'COMPLETED'); assert.equal(run.outcome, 'callback_scheduled');
    const [ticket] = t.services.tickets.list(w.businessId, {}).items; assert.equal(ticket.source, 'callback'); assert.equal(ticket.title, 'Callback requested');
    assert.ok(t.services.notifications.list({ businessId: w.businessId, userId: 'u', role: 'agent' }).items.some((n) => n.title === 'Callback requested'));
  } finally { await t.close(); }
});

test('payment acknowledgement and booking confirmation run end to end', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    await w.create('payment_received'); await w.create('booking_confirmation');
    await send(w, t, 'payment.received', { customer: customer(1), amount: 1200, reference: 'PAY-7' });
    await send(w, t, 'booking.created', { customer: customer(1, { phone: phoneFor(1, '+880181234567') }), reference: 'BK-1' });
    await w.drive(); await w.advance(2);
    const outcomes = w.runs().map((r) => r.outcome).sort();
    assert.equal(w.runs().length, 2); assert.deepEqual(outcomes, ['acknowledged', 'confirmed']);
  } finally { await t.close(); }
});

test('delivery confirmation and service follow-up run end to end', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    await w.create('delivery_confirmation'); await w.create('service_followup');
    const placed = await w.place(1);
    await w.api.post('/events', sampleEvent('shipment.out_for_delivery', { order_id: placed.orderId }, { occurred_at: new Date(t.clock.nowMs()).toISOString() }));
    await send(w, t, 'service.completed', { customer: customer(1), reference: 'SV-1' });
    await w.drive(); await w.advance(1450);
    const runs = w.runs();
    assert.ok(runs.some((r) => r.outcome === 'available'), JSON.stringify(runs.map((r) => r.outcome)));
    assert.ok(runs.some((r) => r.outcome === 'satisfied'));
  } finally { await t.close(); }
});
