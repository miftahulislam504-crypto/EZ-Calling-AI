import test from 'node:test';
import assert from 'node:assert/strict';
import { setupWorkflows, startVoiceApp } from '../helpers/workflow-fixtures.mjs';
import { sendInbound, sign } from '../helpers/connector-fixtures.mjs';

const runsOf = (t, businessId) => t.app.core.db.table('workflow_executions').find((r) => r.business_id === businessId);

async function setup() {
  const t = await startVoiceApp();
  const w = await setupWorkflows(t);
  const made = await w.owner.client.post(`${w.base}/connectors`, { environment: 'test', name: 'CRM', profile: 'crm_generic', websiteId: w.websiteId });
  assert.equal(made.status, 201, made.text);
  const send = async (body) => { const raw = JSON.stringify(body); return sendInbound(t, made.json.connector, { raw, headers: { 'x-webhook-token': made.json.signingSecret } }); };
  return { t, w, connector: made.json.connector, send };
}

test('a connector request starts exactly the workflows that listen for its event name, and only for that connector', async () => {
  const { t, w, connector, send } = await setup();
  try {
    const listening = await w.create('customer_callback', { name: 'Deal won follow-up', mutate: (d) => { d.nodes.find((n) => n.type === 'trigger').config = { trigger: 'inbound_webhook', connectorId: connector.id, eventName: 'crm.event' }; } });
    await w.create('customer_callback', { name: 'Other connector', mutate: (d) => { d.nodes.find((n) => n.type === 'trigger').config = { trigger: 'inbound_webhook', connectorId: crypto.randomUUID(), eventName: 'crm.event' }; } });
    await w.create('customer_callback', { name: 'Other name', mutate: (d) => { d.nodes.find((n) => n.type === 'trigger').config = { trigger: 'inbound_webhook', eventName: 'billing.event' }; } });
    const r = await send({ id: 'crm-1', event: 'deal_won', contact: { name: 'Rahim Uddin', phone: '01711000001' } });
    assert.equal(r.status, 202, r.text); assert.equal(r.json.event.type, 'connector.event'); assert.equal(r.json.eventName, 'crm.event');
    await w.drive();
    const started = runsOf(t, w.businessId);
    assert.equal(started.length, 1, 'only the matching workflow started');
    assert.equal(started[0].definition_id, listening.id); assert.equal(started[0].trigger_type, 'inbound_webhook');
    // the same request again is a duplicate: no second run
    const again = await send({ id: 'crm-1', event: 'deal_won', contact: { name: 'Rahim Uddin', phone: '01711000001' } });
    assert.equal(again.json.status, 'duplicate'); await w.drive();
    assert.equal(runsOf(t, w.businessId).length, 1);
  } finally { await t.close(); }
});

test('a workflow that listens for a standard event also runs when a connector maps a request to it', async () => {
  const { t, w, send } = await setup();
  try {
    await w.create('customer_callback', { name: 'Callback', mutate: (d) => { d.nodes.find((n) => n.type === 'trigger').config = { trigger: 'api_event', eventType: 'callback.requested' }; } });
    const r = await send({ id: 'crm-2', event: 'callback_requested', contact: { name: 'Rahim Uddin', phone: '01711000002' }, note: 'after 5 pm' });
    assert.equal(r.status, 202, r.text); assert.equal(r.json.event.type, 'callback.requested');
    await w.drive();
    assert.equal(runsOf(t, w.businessId).length, 1);
  } finally { await t.close(); }
});

test('the workflow editor can list connectors and their event names', async () => {
  const { t, w } = await setup();
  try {
    const r = await w.owner.client.get(`${w.base}/connector-options?environment=test`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.items.map((x) => x.name), ['CRM']);
    assert.deepEqual(r.json.items[0].eventNames.sort(), ['callback_requested', 'crm.event']);
    assert.equal((await w.owner.client.get(`${w.base}/connector-options?environment=live`)).json.items.length, 0);
  } finally { await t.close(); }
});
