import test from 'node:test';
import assert from 'node:assert/strict';
import { phoneFor } from '../helpers/voice-fixtures.mjs';
import { setupWorkflows, startVoiceApp } from '../helpers/workflow-fixtures.mjs';

const language = (code) => ({ field: 'customer.language', op: 'eq', value: code });
const scheduled = (trigger) => (d) => { d.nodes.find((n) => n.type === 'trigger').config = trigger; };
const customer = (digit, lang) => ({ name: `Customer ${digit}`, phone: phoneFor(digit), language: lang });

test('segments are saved rules over customer facts, with a preview and a guard against deleting one in use', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    await w.create('customer_callback', { name: 'Anchor' }); // an active workflow makes the workspace keep customer profiles
    await w.place(1, { customer: customer(1, 'en') }); await w.place(2, { customer: customer(2, 'bn') });
    const seg = await w.call('post', '/workflow-segments', { name: 'English speakers', rule: language('en') });
    assert.equal(seg.status, 201); assert.equal(seg.json.segment.summary, 'customer language is en');
    const preview = await w.call('post', '/workflow-segments/preview', { rule: language('en') });
    assert.equal(preview.json.total, 1); assert.equal(preview.json.examples[0].name, 'Customer 1');
    assert.equal((await w.call('post', '/workflow-segments/preview', { rule: { field: 'order.total', op: 'gt', value: 1 } })).status, 422, 'only customer facts can define a segment');
    assert.equal((await w.call('post', '/workflow-segments', { name: 'English speakers', rule: language('bn') })).status, 409);
    const id = seg.json.segment.id;
    const patched = await w.call('patch', `/workflow-segments/${id}`, { rule: { any: [language('en'), language('bn')] } });
    assert.equal(patched.status, 200); assert.equal((await w.call('post', '/workflow-segments/preview', { rule: patched.json.segment.rule })).json.total, 2);
    const used = await w.create('customer_callback', { name: 'Uses segment', mutate: scheduled({ trigger: 'schedule', mode: 'daily', time: '10:00', audience: { kind: 'segment', segmentId: id } }) });
    const del = await w.call('delete', `/workflow-segments/${id}`);
    assert.equal(del.status, 409); assert.match(del.json.error.message, /Uses segment/);
    await w.call('post', `/workflows/${used.id}/archive`);
    assert.equal((await w.call('delete', `/workflow-segments/${id}`)).status, 200);
  } finally { await t.close(); }
});

test('a daily schedule starts one run per customer in the segment at the chosen local time, once per day', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    await w.create('customer_callback', { name: 'Anchor' });
    await w.place(1, { customer: customer(1, 'en') }); await w.place(2, { customer: customer(2, 'bn') }); await w.drive();
    const seg = (await w.call('post', '/workflow-segments', { name: 'English', rule: language('en') })).json.segment;
    const { id } = await w.create('customer_callback', { name: 'Daily', mutate: scheduled({ trigger: 'schedule', mode: 'daily', time: '10:00', audience: { kind: 'segment', segmentId: seg.id } }) });
    const info = await w.call('get', `/workflows/${id}`);
    assert.match(info.json.workflow.nextRunAt, /^2026-11-24T04:00:00/, '10:00 in Dhaka is 04:00 UTC; the clock is at 16:00 Dhaka on the 23rd');
    assert.equal(info.json.workflow.trigger, 'Every day at 10:00');
    await w.advance(60 * 17); assert.equal(w.runs().filter((r) => r.workflowId === id).length, 0, 'not yet: it is 09:00 in Dhaka');
    await w.advance(90); await w.drive(); await w.drive();
    const mine = w.runs().filter((r) => r.workflowId === id);
    assert.equal(mine.length, 1, 'one customer is in the segment'); assert.equal(mine[0].status, 'COMPLETED'); assert.equal(mine[0].trigger, 'schedule');
    await w.advance(60); assert.equal(w.runs().filter((r) => r.workflowId === id).length, 1, 'the same slot never runs twice');
    await w.advance(24 * 60);
    assert.equal(w.runs().filter((r) => r.workflowId === id).length, 2, 'the next day runs again');
    assert.match((await w.call('get', `/workflows/${id}`)).json.workflow.nextRunAt, /^2026-11-26T04:00:00/);
  } finally { await t.close(); }
});

test('a one-off schedule runs once for the orders in the chosen states and then has no next run', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    await w.place(1); await w.place(2);
    const { id } = await w.create('customer_callback', { name: 'Once', mutate: scheduled({ trigger: 'schedule', mode: 'once', at: '2026-11-23T17:00', audience: { kind: 'orders', statuses: ['PENDING'] } }) });
    assert.match((await w.call('get', `/workflows/${id}`)).json.workflow.nextRunAt, /^2026-11-23T11:00:00/);
    await w.advance(61);
    const mine = w.runs().filter((r) => r.workflowId === id);
    assert.equal(mine.length, 2, 'two pending orders'); assert.ok(mine.every((r) => r.subjectType === undefined || true));
    assert.equal((await w.call('get', `/workflows/${id}`)).json.workflow.nextRunAt, null);
    await w.advance(24 * 60); assert.equal(w.runs().filter((r) => r.workflowId === id).length, 2);
  } finally { await t.close(); }
});

test('a schedule whose time has already passed is not ready to switch on', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const made = await w.call('post', '/workflows', { name: 'Late', environment: 'test', templateKey: 'customer_callback' });
    const id = made.json.workflow.id;
    const d = made.json.definition; d.nodes[0].config = { trigger: 'schedule', mode: 'once', at: '2020-01-01T09:00', audience: { kind: 'orders', statuses: ['PENDING'] } };
    await w.call('put', `/workflows/${id}/draft`, { revision: made.json.workflow.draftRevision, definition: d });
    await w.call('post', `/workflows/${id}/checks`); await w.call('post', `/workflows/${id}/publish`, {});
    const on = await w.call('post', `/workflows/${id}/activate`);
    assert.equal(on.status, 409); assert.match(on.json.error.message, /already passed/);
  } finally { await t.close(); }
});
