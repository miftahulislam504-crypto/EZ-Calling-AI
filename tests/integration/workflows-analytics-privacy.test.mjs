import test from 'node:test';
import assert from 'node:assert/strict';
import { phoneFor } from '../helpers/voice-fixtures.mjs';
import { sampleEvent } from '../helpers/integration-fixtures.mjs';
import { setupWorkflows, startVoiceApp } from '../helpers/workflow-fixtures.mjs';

test('analytics counts runs, outcomes, calls and the step funnel of a workflow', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t); const { id } = await w.create('order_confirmation', { name: 'Measured' });
    await w.place(1, { customer: { name: 'A', phone: phoneFor(1), language: 'bn' } });
    await w.place(2, { customer: { name: 'B', phone: phoneFor(2), language: 'bn' } });
    await w.place(3, { customer: { name: 'C', phone: phoneFor(3), language: 'bn' } });
    await w.place(1, { customer: { name: 'D', phone: phoneFor(1, '+880181234567'), language: 'bn' } });
    await w.drive(); await w.advance(61); await w.advance(5);
    const a = (await w.call('get', `/workflows/${id}/analytics`)).json;
    assert.equal(a.summary.started, 4); assert.equal(a.summary.completed, 4); assert.equal(a.summary.failed, 0); assert.equal(a.summary.completionRate, 1);
    assert.deepEqual(a.summary.outcomes, { confirmed: 2, agent_transferred: 1, cancellation_requested: 1 });
    assert.equal(a.summary.topOutcome.outcome, 'confirmed'); assert.equal(a.summary.topOutcome.share, 0.5);
    assert.equal(a.summary.calls.placed, 4); assert.equal(a.summary.calls.answered, 4); assert.equal(a.summary.calls.answerRate, 1);
    assert.ok(a.summary.minutes.median >= 60);
    const node = (nodeId) => a.funnel.find((f) => f.nodeId === nodeId);
    assert.equal(node('hold').reached, 4); assert.equal(node('dial').reached, 4); assert.equal(node('menu').exits.key_1, 2); assert.equal(node('menu').exits.key_2, 1); assert.equal(node('menu').exits.key_3, 1);
    assert.equal(node('confirm').reached, 2); assert.equal(node('retry').reached, 0);
    assert.deepEqual(a.byVersion.map((v) => [v.version, v.started]), [[1, 4]]);
    const all = (await w.call('get', '/workflow-analytics')).json;
    assert.equal(all.totals.started, 4); assert.equal(all.workflows[0].name, 'Measured'); assert.equal(all.daily.reduce((n, d) => n + d.started, 0), 4); assert.equal(all.windowDays, 30);
    assert.equal((await w.call('get', `/workflows/${id}/analytics?days=0`)).status, 422);
  } finally { await t.close(); }
});

test('analytics of a failed run shows where it failed', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const { id } = await w.create('appointment_reminder', { name: 'Needs a date' });
    await w.api.post('/events', sampleEvent('appointment.upcoming', { customer: { name: 'A', phone: phoneFor(1), language: 'bn' }, reference: 'NO-DATE' }, { occurred_at: new Date(t.clock.nowMs() - 5000).toISOString() }));
    await w.drive();
    const run = w.runs()[0]; assert.equal(run.status, 'FAILED'); assert.equal(run.error, 'effect_error');
    const a = (await w.call('get', `/workflows/${id}/analytics`)).json;
    assert.equal(a.summary.failed, 1); assert.equal(a.failures[0].node, 'hold');
    const step = w.run(run.id).steps.at(-1); assert.match(step.detail.message, /does not contain a date and time at event.starts_at/);
    assert.ok(t.services.notifications.list({ businessId: w.businessId, userId: 'u', role: 'business_owner' }).items.some((n) => /failed/.test(n.title)), 'the owner is told');
  } finally { await t.close(); }
});

test('erasing a customer removes their details from runs, messages and tickets and stops runs still going', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    await w.create('delivery_feedback', { name: 'Feedback' });
    const placed = await w.place(3);
    await w.api.post('/events', sampleEvent('order.delivered', { order_id: placed.orderId }, { occurred_at: new Date(t.clock.nowMs()).toISOString() }));
    await w.drive(); await w.advance(125);
    const done = w.runs()[0]; assert.equal(done.status, 'COMPLETED');
    await w.place(1, { customer: { name: 'Rahim Uddin', phone: phoneFor(3), language: 'bn' } }); await w.drive();
    const customer = t.app.core.db.table('customers').find((c) => c.business_id === w.businessId)[0];
    assert.ok(t.app.core.db.table('workflow_executions').find((e) => e.customer_id === customer.id)[0].context.variables.spoken.customer_name, 'the name is kept while the person is a customer');
    const erased = await w.owner.client.post(`/businesses/${w.businessId}/customers/${customer.id}/erase`, { confirm: 'ERASE' });
    assert.equal(erased.status, 200, erased.text);
    const rows = t.app.core.db.table('workflow_executions').find((e) => e.business_id === w.businessId);
    assert.ok(rows.every((e) => e.context.redacted === true && e.customer_id === null), 'nothing personal is left on any run');
    assert.ok(rows.every((e) => ['COMPLETED', 'CANCELLED'].includes(e.status)), 'a run that was still going is stopped');
    assert.equal(JSON.stringify(rows).includes('Rahim'), false);
    const ticket = t.app.core.db.table('support_tickets').find((x) => x.business_id === w.businessId)[0];
    assert.equal(ticket.customer_id, null); assert.equal(ticket.description, null);
    const steps = t.app.core.db.table('workflow_steps').find((s) => s.business_id === w.businessId);
    assert.ok(steps.length > 0, 'the history of what happened stays');
  } finally { await t.close(); }
});

test('messages lose their number and text when the customer is erased but stay in the count', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const tpl = (await w.call('post', '/message-templates', { channel: 'sms', name: 'Hello', body: 'আপনার অর্ডার {order_number}' })).json.template; await w.call('post', `/message-templates/${tpl.id}/approve`);
    await w.create('customer_callback', { name: 'SMS', mutate: (d) => { d.nodes = [{ id: 'start', type: 'trigger', label: 'Start', config: { trigger: 'api_event', eventType: 'order.created' }, position: { x: 0, y: 0 } }, { id: 'sms', type: 'send_message', label: 'SMS', config: { channel: 'sms', templateId: tpl.id }, position: { x: 0, y: 0 } }, { id: 'done', type: 'end', label: 'End', config: { outcome: 'messaged' }, position: { x: 0, y: 0 } }]; d.edges = [{ from: 'start', handle: 'next', to: 'sms' }, { from: 'sms', handle: 'sent', to: 'done' }]; } });
    await w.place(1); await w.drive();
    const message = t.app.core.db.table('messages').find((m) => m.business_id === w.businessId)[0]; assert.ok(message.phone && message.body);
    const customer = t.app.core.db.table('customers').find((c) => c.business_id === w.businessId)[0];
    await w.owner.client.post(`/businesses/${w.businessId}/customers/${customer.id}/erase`, { confirm: 'ERASE' });
    const after = t.app.core.db.table('messages').get(message.id);
    assert.equal(after.phone, null); assert.equal(after.body, null); assert.equal(after.status, 'sent');
  } finally { await t.close(); }
});
