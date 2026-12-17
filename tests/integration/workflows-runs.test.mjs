import test from 'node:test';
import assert from 'node:assert/strict';
import { orderStatus, outboxEvents, outboxTypes, phoneFor } from '../helpers/voice-fixtures.mjs';
import { sampleEvent, sampleOrder } from '../helpers/integration-fixtures.mjs';
import { setupWorkflows, startVoiceApp } from '../helpers/workflow-fixtures.mjs';

const finish = async (w, minutes = 61) => { await w.drive(); await w.advance(minutes); return w.runs(); };
const only = (runs) => { assert.equal(runs.length, 1, `expected one run, got ${runs.length}`); return runs[0]; };

test('key 2 transfers the call to an agent and the run ends as agent_transferred', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t); await w.create('order_confirmation');
    await w.place(2);
    const run = only(await finish(w));
    assert.equal(run.status, 'COMPLETED'); assert.equal(run.outcome, 'agent_transferred');
    const [call] = w.calls(); assert.equal(call.status, 'TRANSFERRED'); assert.equal(call.finalOutcome, 'agent_transferred');
    assert.equal(orderStatus(t, w.businessId, run.orderId), 'CONFIRMATION_PENDING', 'an agent decides, the workflow does not');
    assert.ok(outboxTypes(t, w.businessId).includes('agent.requested'));
  } finally { await t.close(); }
});

test('key 3 records a cancellation request, not a cancellation', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t); await w.create('order_confirmation');
    await w.place(3);
    const run = only(await finish(w));
    assert.equal(run.outcome, 'cancellation_requested');
    assert.equal(orderStatus(t, w.businessId, run.orderId), 'CANCELLATION_REQUESTED');
    assert.ok(outboxTypes(t, w.businessId).includes('order.cancellation_requested'));
  } finally { await t.close(); }
});

test('nobody answering is retried by the Retry box, then the team is told and the run ends unreached', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t); await w.create('order_confirmation');
    await w.place(4);
    await finish(w);
    await w.advance(31); await w.advance(31);
    const run = only(w.runs());
    assert.equal(run.status, 'COMPLETED', JSON.stringify(w.run(run.id).steps.slice(-4))); assert.equal(run.outcome, 'unreached');
    assert.equal(w.calls().length, 3, 'one call plus two retries');
    assert.deepEqual(w.calls().map((c) => `${c.status}/${c.finalOutcome}`), ['FAILED/unreached', 'FAILED/unreached', 'FAILED/unreached'], 'each call is one dial try; the Retry box makes the next call');
    const inbox = t.services.notifications.list({ businessId: w.businessId, userId: 'u', role: 'business_owner' });
    assert.equal(inbox.items[0].title, 'Customer not reached'); assert.equal(inbox.items[0].severity, 'warning');
    assert.deepEqual(w.handlesOf(run.id).filter((s) => s.startsWith('retry')).length >= 2, true);
  } finally { await t.close(); }
});

test('an order cancelled by the website before the call stops the run and nothing is dialled', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t); await w.create('order_confirmation');
    const placed = await w.place(1); await w.drive();
    const cancelled = await w.api.post('/events', sampleEvent('order.cancelled', { order_id: placed.orderId }, { occurred_at: new Date(t.clock.nowMs()).toISOString() }));
    assert.equal(cancelled.status, 202);
    await w.advance(61);
    const run = only(w.runs());
    assert.equal(run.status, 'CANCELLED'); assert.equal(run.outcome, 'order_cancelled'); assert.equal(w.calls().length, 0);
  } finally { await t.close(); }
});

test('an order confirmed by an agent before the call also stops the run', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t); await w.create('order_confirmation');
    const placed = await w.place(1); await w.drive();
    // someone else moves the order along while the run waits: the platform starts confirmation and an agent confirms it
    await t.services.orders.transition({ businessId: w.businessId, orderId: placed.internalId, actor: 'platform', trigger: 'confirmation_workflow_started' });
    await t.services.orders.transition({ businessId: w.businessId, orderId: placed.internalId, actor: 'agent', trigger: 'agent_confirmed' });
    await w.advance(5);
    const run = only(w.runs());
    assert.equal(run.status, 'CANCELLED'); assert.equal(run.outcome, 'order_confirmed');
  } finally { await t.close(); }
});

test('the same event twice and two events for one order start one run; a second order starts its own', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t); await w.create('order_confirmation');
    const first = await w.place(1);
    await w.api.post('/events', sampleEvent('order.created', sampleOrder({ order_id: first.orderId, customer: { name: 'Rahim Uddin', phone: phoneFor(1), language: 'bn' } }), { event_id: 'evt_again_1' }));
    await w.drive();
    assert.equal(w.runs().length, 1, 'one run for one order');
    await w.place(1, {}); await w.drive();
    assert.equal(w.runs().length, 2);
  } finally { await t.close(); }
});

test('a run keeps the version it started on when a newer version is published', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t); const { id } = await w.create('order_confirmation', { name: 'Pinned' });
    await w.place(1); await w.drive();
    const loaded = await w.call('get', `/workflows/${id}`);
    const definition = structuredClone(loaded.json.definition);
    definition.nodes.find((n) => n.id === 'hold').config.minutes = 5; // v2 waits only 5 minutes
    await w.call('put', `/workflows/${id}/draft`, { revision: loaded.json.workflow.draftRevision, definition });
    assert.equal((await w.call('post', `/workflows/${id}/checks`)).json.ok, true);
    const v2 = await w.call('post', `/workflows/${id}/publish`, { note: 'faster' });
    assert.equal(v2.json.version.version, 2);
    await w.advance(6);
    assert.equal(w.calls().length, 0, 'the running order still waits the full 60 minutes of version 1');
    await w.place(1); await w.advance(6);
    const runs = w.runs().sort((a, b) => a.version - b.version);
    assert.deepEqual(runs.map((r) => r.version), [1, 2]);
    assert.equal(w.calls().length, 1, 'the order placed after publishing used version 2');
    await w.advance(60);
    assert.equal(w.runs().every((r) => r.status === 'COMPLETED'), true);
  } finally { await t.close(); }
});

test('pausing a workflow holds waiting runs and resuming lets them continue', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t); const { id } = await w.create('order_confirmation', { name: 'Pausable' });
    await w.place(1); await w.drive();
    assert.equal((await w.call('post', `/workflows/${id}/pause`)).status, 200);
    await w.advance(90);
    assert.equal(w.calls().length, 0); assert.equal(only(w.runs()).status, 'WAITING');
    assert.equal((await w.call('post', `/workflows/${id}/activate`)).status, 200);
    await w.drive();
    assert.equal(only(w.runs()).status, 'COMPLETED');
  } finally { await t.close(); }
});

test('archiving a workflow stops its runs', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t); const { id } = await w.create('order_confirmation', { name: 'Archivable' });
    await w.place(1); await w.drive();
    const r = await w.call('post', `/workflows/${id}/archive`);
    assert.equal(r.json.runsStopped, 1);
    assert.equal(only(w.runs()).status, 'CANCELLED');
    await w.advance(90); assert.equal(w.calls().length, 0);
  } finally { await t.close(); }
});

test('a customer who did not agree to calls is not called and the run ends blocked', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t); await w.create('order_confirmation');
    await w.place(1, { customer: { name: 'Rahim Uddin', phone: phoneFor(1), language: 'bn', consent: { transactional: false, source: 'checkout', text_version: 'v1' } } });
    await w.drive(); await w.advance(61);
    const run = only(w.runs());
    assert.equal(run.status, 'COMPLETED'); assert.equal(run.outcome, 'blocked');
    assert.equal(w.calls()[0]?.status, 'CANCELLED'); assert.equal(w.calls()[0]?.attemptCount, 0);
  } finally { await t.close(); }
});

test('a person can start a run for an order by hand and stop a run', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t); const { id } = await w.create('order_confirmation', { name: 'Manual' });
    const placed = await w.place(1);
    await w.drive();
    const started = await w.call('post', `/workflows/${id}/runs`, { orderId: placed.internalId });
    assert.equal(started.status, 409, 'the order already has a run from its event, so a second one is refused'); assert.match(started.json.error.message, /already has a run/);
    await w.drive();
    const runs = w.runs();
    assert.equal(runs.length, 1);
    const cancel = await w.call('post', `/workflow-runs/${runs[0].id}/cancel`);
    assert.equal(cancel.status, 200); assert.equal(cancel.json.run.status, 'CANCELLED');
    assert.equal((await w.call('post', `/workflow-runs/${runs[0].id}/cancel`)).status, 409);
  } finally { await t.close(); }
});

test('every step a run takes is recorded in order with the exit it used', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t); await w.create('order_confirmation');
    await w.place(1); await finish(w);
    const run = only(w.runs()); const steps = w.run(run.id).steps;
    assert.deepEqual(steps.map((s) => s.seq), steps.map((_, i) => i + 1));
    const path = w.handlesOf(run.id);
    for (const expected of ['start:next', 'hold:next', 'check:true', 'begin:done', 'dial:answered', 'menu:key_1', 'confirm:done']) assert.ok(path.includes(expected), `${expected} in ${path}`);
    assert.equal(steps.find((s) => s.nodeId === 'hold' && s.status === 'waiting').detail.until.length > 10, true);
  } finally { await t.close(); }
});

test('the built-in confirmation campaign and a confirming workflow cannot both be active', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t); await w.create('order_confirmation', { name: 'Confirms' });
    const legacy = (await w.owner.client.get(`/businesses/${w.businessId}/campaigns`)).json.items.find((c) => c.environment === 'test' && c.kind === 'order_confirmation');
    const on = await w.owner.client.post(`/businesses/${w.businessId}/campaigns/${legacy.id}/status`, { status: 'active' });
    assert.equal(on.status, 409); assert.match(on.json.error.message, /workflow/i);
    const hidden = (await w.owner.client.get(`/businesses/${w.businessId}/campaigns`)).json.items.find((c) => c.kind === 'workflow');
    const patch = await w.owner.client.post(`/businesses/${w.businessId}/campaigns/${hidden.id}/status`, { status: 'paused' });
    assert.equal(patch.status, 409, 'a workflow campaign is controlled from the workflow');
  } finally { await t.close(); }
});
