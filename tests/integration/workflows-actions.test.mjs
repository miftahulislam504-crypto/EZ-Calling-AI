import test from 'node:test';
import assert from 'node:assert/strict';
import { phoneFor } from '../helpers/voice-fixtures.mjs';
import { sampleEvent } from '../helpers/integration-fixtures.mjs';
import { setupWorkflows, startVoiceApp } from '../helpers/workflow-fixtures.mjs';

/** Replace the boxes of a freshly made workflow (from the smallest template) with a custom flow. */
const flow = (nodes, edges) => (d) => { d.nodes = nodes.map((n) => ({ position: { x: 0, y: 0 }, label: n.id, config: {}, ...n })); d.edges = edges.map(([from, handle, to]) => ({ from, handle, to })); };
const trigger = (config = { trigger: 'api_event', eventType: 'order.created' }) => ({ id: 'start', type: 'trigger', config });
const end = (id, outcome) => ({ id, type: 'end', config: { outcome } });
const send = async (w, t, type, data) => { const r = await w.api.post('/events', sampleEvent(type, data, { event_id: `evt_${Math.random().toString(36).slice(2, 9)}`, occurred_at: new Date(t.clock.nowMs() - 5_000).toISOString() })); assert.equal(r.status, 202, r.text); };
const template = (w, body = 'অর্ডার {order_number} পাঠানো হচ্ছে। মোট {total_amount}', name = 'Order update') => w.call('post', '/message-templates', { channel: 'sms', name, body });

test('only an approved template can be used, and changing approved wording sends it back to draft', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const tpl = (await template(w)).json.template; assert.equal(tpl.status, 'draft'); assert.deepEqual(tpl.variables.sort(), ['order_number', 'total_amount']);
    assert.equal((await w.call('post', '/message-templates', { channel: 'sms', name: 'Bad', body: 'Hi {nope}' })).status, 422, 'unknown variables are refused');
    assert.equal((await template(w)).status, 409, 'the name is taken for this channel and language');
    const made = await w.call('post', '/workflows', { name: 'Messenger', environment: 'test', templateKey: 'customer_callback' });
    const id = made.json.workflow.id; const d = made.json.definition;
    flow([trigger(), { id: 'sms', type: 'send_message', config: { channel: 'sms', templateId: tpl.id } }, end('done', 'messaged')], [['start', 'next', 'sms'], ['sms', 'sent', 'done']])(d);
    await w.call('put', `/workflows/${id}/draft`, { revision: made.json.workflow.draftRevision, definition: d });
    const blocked = await w.call('post', `/workflows/${id}/checks`);
    assert.equal(blocked.json.ok, false); assert.ok(blocked.json.validation.issues.some((i) => i.code === 'template_not_approved'));
    assert.equal((await w.call('post', `/message-templates/${tpl.id}/approve`)).json.template.status, 'approved');
    assert.equal((await w.call('post', `/workflows/${id}/checks`)).json.ok, true);
    const edited = await w.call('patch', `/message-templates/${tpl.id}`, { body: 'অর্ডার {order_number} রওনা হয়েছে' });
    assert.equal(edited.json.template.status, 'draft'); assert.equal(edited.json.template.approvedAt, null);
    assert.equal((await w.call('post', `/message-templates/${tpl.id}/retire`)).json.template.status, 'retired');
    assert.equal((await w.call('post', `/message-templates/${tpl.id}/approve`)).status, 409, 'a retired template stays retired');
  } finally { await t.close(); }
});

test('a message is sent through the sandbox with the template filled in, and the log shows a masked number', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const tpl = (await template(w)).json.template; await w.call('post', `/message-templates/${tpl.id}/approve`);
    await w.create('customer_callback', { name: 'SMS', mutate: flow([trigger(), { id: 'sms', type: 'send_message', config: { channel: 'sms', templateId: tpl.id } }, end('done', 'messaged')], [['start', 'next', 'sms'], ['sms', 'sent', 'done']]) });
    const placed = await w.place(1); await w.drive();
    const run = w.runs()[0]; assert.equal(run.outcome, 'messaged', JSON.stringify(w.run(run.id).steps.slice(-3)));
    const log = await w.call('get', '/messages');
    assert.equal(log.json.items.length, 1); const m = log.json.items[0];
    assert.equal(m.status, 'sent'); assert.equal(m.provider, 'sandbox'); assert.match(m.phone, /\*/); assert.equal(m.executionId, run.id);
    const stored = t.app.core.db.table('messages').find((x) => x.id === m.id)[0];
    assert.match(stored.body, new RegExp(placed.orderId)); assert.match(stored.body, /1,200 BDT/);
  } finally { await t.close(); }
});

test('a message is blocked without consent, in quiet hours and when the sandbox rejects the number', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const tpl = (await template(w)).json.template; await w.call('post', `/message-templates/${tpl.id}/approve`);
    await w.create('customer_callback', { name: 'SMS', mutate: flow([trigger({ trigger: 'api_event', eventType: 'booking.created' }), { id: 'sms', type: 'send_message', config: { channel: 'sms', templateId: tpl.id } }, end('sent', 'messaged'), end('no', 'not_sent')], [['start', 'next', 'sms'], ['sms', 'sent', 'sent'], ['sms', 'failed', 'no'], ['sms', 'blocked', 'no']]) });
    // the template uses order values, so use a template without them for contact events
    const plain = (await template(w, 'আপনার বুকিং নিশ্চিত করা হয়েছে', 'Plain')).json.template; await w.call('post', `/message-templates/${plain.id}/approve`);
    const body = (id) => ({ customer: { name: 'A', phone: phoneFor(1, '+880171234560'), language: 'bn', consent: { transactional: false, source: 'form', text_version: 'v1' } }, reference: id });
    await send(w, t, 'booking.created', body('B-1')); await w.drive();
    const reason = (n) => t.app.core.db.table('messages').find((x) => x.business_id === w.businessId).sort((a, b) => a.created_at.localeCompare(b.created_at))[n]?.reason;
    assert.equal(reason(0), 'no_consent');
    const contact = (phone) => t.app.core.db.transaction(async () => t.services.customers.upsertContact({ businessId: w.businessId, name: 'B', phone, language: 'bn', source: 'test' }));
    const direct = async (phone, hour) => { t.clock.set(`2026-11-24T${hour}:00:00.000Z`); const c = await contact(phone); return t.services.messaging.send({ businessId: w.businessId, environment: 'test', templateId: plain.id, customer: c, variables: {}, purpose: 'transactional' }); };
    assert.equal((await direct('+8801812345671', '17')).reason, 'quiet_hours', '23:00 in Dhaka');
    assert.equal((await direct('+8801812340000', '05')).handle, 'failed', 'the sandbox rejects numbers ending in 0000');
    assert.equal((await direct('+8801812345672', '05')).handle, 'sent');
    t.services.messaging.registerAdapter('live', null);
    const live = await t.services.messaging.send({ businessId: w.businessId, environment: 'live', templateId: plain.id, customer: await contact('+8801812345673'), variables: {}, purpose: 'transactional' });
    assert.equal(live.reason, 'no_live_messaging_provider', 'nothing pretends to be sent when no live provider is connected');
  } finally { await t.close(); }
});

test('a ticket from a workflow carries the order and the customer and can be worked through its statuses', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    await w.create('delivery_feedback', { name: 'Feedback' });
    const placed = await w.place(3);
    await w.api.post('/events', sampleEvent('order.delivered', { order_id: placed.orderId }, { occurred_at: new Date(t.clock.nowMs()).toISOString() }));
    await w.drive(); await w.advance(125);
    const list = await w.call('get', '/tickets');
    assert.equal(list.status, 200); assert.equal(list.json.items.length, 1); assert.equal(list.json.counts.open, 1);
    const id = list.json.items[0].id;
    const detail = await w.call('get', `/tickets/${id}`);
    assert.equal(detail.json.ticket.externalOrderId, placed.orderId); assert.match(detail.json.customer.phone, /\*/); assert.equal(detail.json.customer.name, 'Rahim Uddin');
    assert.ok(t.app.core.db.table('audit_logs').find((a) => a.business_id === w.businessId && a.action.includes('pii')).length >= 1, 'looking at the customer is recorded');
    const resolved = await w.call('patch', `/tickets/${id}`, { status: 'resolved', resolution: 'Called the customer' });
    assert.equal(resolved.json.ticket.status, 'resolved'); assert.ok(resolved.json.ticket.resolvedAt);
    assert.equal((await w.call('patch', `/tickets/${id}`, { status: 'open' })).json.ticket.resolvedAt, null);
    assert.equal((await w.call('get', '/tickets?status=resolved')).json.items.length, 0);
    const manual = await w.call('post', '/tickets', { environment: 'test', title: 'Phone call from a customer', priority: 'urgent' });
    assert.equal(manual.status, 201); assert.equal(manual.json.ticket.source, 'manual');
  } finally { await t.close(); }
});

test('the inbox is per role, does not repeat a notice, and keeps read state per person', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t); const n = t.services.notifications; const b = w.businessId;
    const first = await n.notify({ businessId: b, kind: 'system', severity: 'info', title: 'Hello', roles: ['supervisor', 'business_owner'], sourceType: 'x', sourceRef: '1' });
    const again = await n.notify({ businessId: b, kind: 'system', severity: 'info', title: 'Hello', roles: ['supervisor', 'business_owner'], sourceType: 'x', sourceRef: '1' });
    assert.equal(again.id, first.id, 'the same notice within an hour is one notice');
    await n.notify({ businessId: b, kind: 'system', severity: 'info', title: 'Only agents', roles: ['agent'] });
    assert.equal(n.list({ businessId: b, userId: 'u1', role: 'supervisor' }).items.length, 1);
    assert.equal(n.list({ businessId: b, userId: 'u1', role: 'agent' }).items[0].title, 'Only agents');
    assert.equal(n.list({ businessId: b, userId: 'u1', role: 'analyst' }).items.length, 0);
    assert.equal(n.unreadCount({ businessId: b, userId: 'u1', role: 'supervisor' }), 1);
    const owner = await w.call('get', '/notifications'); assert.equal(owner.json.unread, 1);
    assert.equal((await w.call('post', '/notifications/read', {})).json.unread, 0);
    assert.equal(n.unreadCount({ businessId: b, userId: 'someone-else', role: 'business_owner' }), 1, 'read state belongs to the person');
    assert.equal((await w.call('get', '/notifications/unread-count')).json.unread, 0);
  } finally { await t.close(); }
});

test('an incident opened by an alert or by hand reaches the inbox of operations roles', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const open = await w.call('post', '/incidents', { title: 'Provider looks slow', severity: 'critical', summary: 'Answer rate dropped' });
    assert.equal(open.status, 201);
    const mine = (role) => t.services.notifications.list({ businessId: w.businessId, userId: 'u', role }).items;
    assert.equal(mine('supervisor')[0].title, 'Provider looks slow'); assert.equal(mine('supervisor')[0].severity, 'critical'); assert.equal(mine('supervisor')[0].link, '#/live-monitor');
    assert.equal(mine('campaign_manager').length, 0);
  } finally { await t.close(); }
});

test('copies go to the numbers staff chose, are masked on screen, and need valid numbers', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    assert.equal((await w.call('patch', '/notification-settings', { sms: { enabled: true, numbers: [] } })).status, 422, 'copies need a number');
    assert.equal((await w.call('patch', '/notification-settings', { sms: { numbers: ['abc'] } })).status, 422);
    const saved = await w.call('patch', '/notification-settings', { minSeverityForCopies: 'critical', sms: { enabled: true, numbers: ['+8801712345699', '01712345699'] } });
    assert.equal(saved.status, 200); assert.equal(saved.json.settings.sms.count, 1, 'the same number twice is one number'); assert.match(saved.json.settings.sms.numbers[0], /\*/);
    assert.equal(saved.json.settings.liveMessagingAvailable, false);
    await t.services.notifications.notify({ businessId: w.businessId, kind: 'workflow', severity: 'info', title: 'Low importance', roles: ['business_owner'], environment: 'test' });
    assert.equal(t.app.core.db.table('messages').count((m) => m.purpose === 'staff'), 0, 'below the chosen importance nothing is copied');
    await t.services.notifications.notify({ businessId: w.businessId, kind: 'workflow', severity: 'critical', title: 'Very important', roles: ['business_owner'], environment: 'test' });
    const copies = t.app.core.db.table('messages').find((m) => m.purpose === 'staff');
    assert.equal(copies.length, 1); assert.equal(copies[0].status, 'sent'); assert.match(copies[0].body, /Very important/);
    assert.equal((await w.call('get', '/notification-settings')).json.settings.sms.count, 1);
  } finally { await t.close(); }
});

test('a workflow notify box can also send a copy to staff on request', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    await w.call('patch', '/notification-settings', { whatsapp: { enabled: true, numbers: ['+8801712345698'] } });
    await w.create('customer_callback', { name: 'Notify', mutate: flow([trigger(), { id: 'n', type: 'notify_staff', config: { title: 'Look at {customer_name}', body: 'Please call.', severity: 'info', roles: ['business_owner'], alsoSend: true } }, end('done', 'told')], [['start', 'next', 'n'], ['n', 'next', 'done']]) });
    await w.place(1); await w.drive();
    assert.equal(w.runs()[0].outcome, 'told');
    const copy = t.app.core.db.table('messages').find((m) => m.purpose === 'staff')[0];
    assert.equal(copy.channel, 'whatsapp'); assert.match(copy.body, /Look at Rahim Uddin/);
  } finally { await t.close(); }
});
