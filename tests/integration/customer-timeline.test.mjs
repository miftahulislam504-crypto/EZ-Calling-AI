// Plan 2.2 and 4.4: one customer interaction timeline that brings calls, messages, tickets and workflow runs together.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupWorkflows, startVoiceApp } from '../helpers/workflow-fixtures.mjs';

test('a customer has one timeline with calls, messages, tickets and workflow runs, newest first', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    await w.create('order_confirmation', { name: 'Order confirmation' });
    await w.place(1); await w.drive(); await w.advance(61);
    const list = (await w.owner.client.get(`/businesses/${w.businessId}/customers`)).json;
    const customer = list.items[0];
    // a ticket and a message for the same customer, and one ticket for nobody
    await t.app.core.db.transaction(async () => {
      t.services.tickets.create({ businessId: w.businessId, environment: 'test', customerId: customer.id, title: 'Ask about the delivery address', priority: 'high', source: 'manual' });
      t.services.tickets.create({ businessId: w.businessId, environment: 'test', title: 'Not this customer', source: 'manual' });
    });
    const real = t.app.core.db.table('customers').find((c) => c.id === customer.id)[0];
    await t.services.messaging.send({ businessId: w.businessId, environment: 'test', templateId: 'missing', customer: real, variables: {}, purpose: 'transactional' });

    const detail = (await w.owner.client.get(`/businesses/${w.businessId}/customers/${customer.id}`)).json;
    const kinds = detail.interactions.map((e) => e.kind);
    for (const kind of ['call', 'message', 'ticket', 'workflow_run']) assert.ok(kinds.includes(kind), `${kind} in ${kinds}`);
    assert.equal(detail.interactions.filter((e) => e.kind === 'ticket').length, 1, 'only this customer\'s ticket');
    const times = detail.interactions.map((e) => e.at);
    assert.deepEqual(times, [...times].sort().reverse(), 'newest first');
    for (const e of detail.interactions) assert.ok(e.id && e.title && e.status, JSON.stringify(e));
    assert.ok(!JSON.stringify(detail.interactions).includes(real.phone), 'no full phone number in the timeline');
    assert.equal(detail.timeline.length, 1, 'the call table is unchanged');

    // another workspace's customer never shows up, and an unknown customer has an empty timeline
    assert.deepEqual(t.services.customers.interactions('other-business', customer.id), []);
  } finally { await t.close(); }
});
