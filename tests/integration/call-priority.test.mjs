// Plan section 9, campaign priority: when several calls are due at the same moment and there is room for one, the higher priority goes first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupWorkflows, startVoiceApp } from '../helpers/workflow-fixtures.mjs';

const N = (id, type, config) => ({ id, type, label: id, config, position: { x: 0, y: 0 } });
const E = (from, handle, to) => ({ from, handle, to });
/** Calls the customer as soon as an order arrives, says who is calling, and ends. */
const simple = (priority) => (d) => {
  d.settings = { ...(d.settings ?? {}), ...(priority ? { callPriority: priority } : {}) };
  d.nodes = [
    N('start', 'trigger', { trigger: 'api_event', eventType: 'order.created' }),
    N('dial', 'place_call', { greeting: '', spokenName: '', callerId: '', providerAccountId: '', phoneField: '' }),
    N('intro', 'voice_prompt', { text: '{greeting}। আমরা {business_name} থেকে স্বয়ংক্রিয়ভাবে কল করছি।' }),
    N('hangup', 'end_call', { goodbye: '' }),
    N('done', 'end', { outcome: 'spoken' }),
    N('missed', 'end', { outcome: 'unreached' }),
  ];
  d.edges = [E('start', 'next', 'dial'), E('dial', 'answered', 'intro'), E('dial', 'no_answer', 'missed'), E('dial', 'busy', 'missed'), E('dial', 'failed', 'missed'), E('intro', 'next', 'hangup'), E('hangup', 'next', 'done')];
};

test('an unknown call priority cannot be saved in a workflow', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const made = await w.call('post', '/workflows', { name: 'Priority check', environment: 'test', templateKey: 'order_confirmation' });
    const id = made.json.workflow.id;
    const loaded = (await w.call('get', `/workflows/${id}`)).json; const definition = structuredClone(loaded.definition); simple('urgent')(definition);
    const saved = await w.call('put', `/workflows/${id}/draft`, { revision: loaded.workflow.draftRevision, definition });
    const issues = (await w.call('get', `/workflows/${id}`)).json.validation?.issues ?? saved.json.validation?.issues ?? [];
    assert.ok(JSON.stringify([saved.json, issues]).includes('call_priority'), saved.text);
  } finally { await t.close(); }
});

test('a high priority workflow gets the free slot before a low one that became due at the same time', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    await w.create('order_confirmation', { name: 'Low priority notice', mutate: simple('low') });
    await w.create('order_confirmation', { name: 'High priority notice', mutate: simple('high') });
    await w.place(1);
    await t.services.workflows.tick(); await t.app.core.queue.idle();
    const calls = t.app.core.db.table('calls').find(() => true);
    assert.equal(calls.length, 2, 'both workflows asked for a call');
    const byPriority = Object.fromEntries(calls.map((c) => [c.snapshot.priority, c]));
    assert.ok(byPriority.high && byPriority.low, JSON.stringify(calls.map((c) => c.snapshot.priority)));
    await t.services.calls.tick({ limit: 1 }); await t.app.core.queue.idle();
    const after = Object.fromEntries(t.app.core.db.table('calls').find(() => true).map((c) => [c.snapshot.priority, c.status]));
    assert.notEqual(after.high, 'SCHEDULED', 'the high priority call was taken first');
    assert.equal(after.low, 'SCHEDULED', 'the low priority call waits for the next free slot');
    // the same customer is never called twice inside the minimum gap (15 minutes), so the second call is moved by the contact policy and not lost
    await w.drive(12);
    assert.equal(t.app.core.db.table('calls').find((c) => c.snapshot.priority === 'low')[0].hold_reason, 'minimum_gap');
    await w.advance(16);
    assert.ok(t.app.core.db.table('calls').find(() => true).every((c) => c.status !== 'SCHEDULED'), 'the low priority call goes out once the gap has passed');
  } finally { await t.close(); }
});

test('a campaign can be given a priority without losing its other settings, and a call without one is normal', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const campaigns = (await w.owner.client.get(`/businesses/${w.businessId}/campaigns`)).json.items;
    const test = campaigns.find((c) => c.environment === 'test');
    assert.equal(test.priority, 'normal');
    const patch = await w.owner.client.patch(`/businesses/${w.businessId}/campaigns/${test.id}`, { playTestNotice: true });
    assert.equal(patch.status, 200, patch.text);
    const next = await w.owner.client.patch(`/businesses/${w.businessId}/campaigns/${test.id}`, { priority: 'high' });
    assert.equal(next.status, 200, next.text);
    assert.equal(next.json.campaign?.priority ?? next.json.priority, 'high');
    assert.equal((next.json.campaign ?? next.json).settings.playTestNotice, true, 'the earlier setting is kept');
    const bad = await w.owner.client.patch(`/businesses/${w.businessId}/campaigns/${test.id}`, { priority: 'urgent' });
    assert.equal(bad.status, 422);
  } finally { await t.close(); }
});
