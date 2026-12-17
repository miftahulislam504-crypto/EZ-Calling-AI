import test from 'node:test';
import assert from 'node:assert/strict';
import { sendInbound, setupConnectors, startConnectorApp, wooDelivery, wooSample } from '../helpers/connector-fixtures.mjs';
import { addMember } from '../helpers/saas-fixtures.mjs';

const ROLES = ['business_admin', 'campaign_manager', 'developer', 'supervisor', 'agent', 'analyst'];

test('roles: owners, admins and developers manage connectors; campaign managers only read; the rest have no access', async () => {
  const t = await startConnectorApp();
  try {
    const s = await setupConnectors(t);
    const { connector } = await s.create({ name: 'Shop', profile: 'woocommerce' });
    const people = {};
    for (const role of ROLES) people[role] = await addMember(t, s.owner, `${role.replace('_', '')}@acme.test`, role);
    const probe = async (c) => ({
      list: (await c.get(`${s.base}/connectors`)).status, requests: (await c.get(`${s.base}/connector-requests`)).status, catalog: (await c.get(`${s.base}/connector-catalog`)).status,
      create: (await c.post(`${s.base}/connectors`, { environment: 'test', name: `By ${Math.random().toString(36).slice(2, 6)}`, profile: 'custom_json' })).status,
      pause: (await c.patch(`${s.base}/connectors/${connector.id}`, { name: 'Shop' })).status, rotate: (await c.post(`${s.base}/connectors/${connector.id}/rotate-secret`, {})).status,
    });
    for (const role of ['business_admin', 'developer']) assert.deepEqual(await probe(people[role]), { list: 200, requests: 200, catalog: 200, create: 201, pause: 200, rotate: 200 }, role);
    assert.deepEqual(await probe(people.campaign_manager), { list: 200, requests: 200, catalog: 200, create: 403, pause: 403, rotate: 403 }, 'campaign_manager');
    for (const role of ['supervisor', 'agent', 'analyst']) assert.deepEqual(await probe(people[role]), { list: 403, requests: 403, catalog: 403, create: 403, pause: 403, rotate: 403 }, role);
    // the workflow editor needs connector names; anyone who can read workflows may list them
    assert.equal((await people.analyst.get(`${s.base}/connector-options`)).status, 200);
  } finally { await t.close(); }
});

test('another workspace cannot see, change or replay anything of a connector, and its public address does not reveal whose it is', async () => {
  const t = await startConnectorApp();
  try {
    const a = await setupConnectors(t, { email: 'a@one.test', workspace: 'One' });
    const b = await setupConnectors(t, { email: 'b@two.test', workspace: 'Two' });
    const { connector, secret } = await a.create({ name: 'Shop', profile: 'woocommerce' });
    const d = wooDelivery(secret, wooSample(1)); await sendInbound(t, connector, { raw: d.raw, headers: d.headers });
    const [row] = t.app.core.db.table('connector_requests').find(() => true);
    assert.equal((await b.owner.client.get(`${a.base}/connectors`)).status, 404, 'not a member of that workspace: the answer does not reveal it exists');
    assert.equal((await b.owner.client.get(`${b.base}/connectors/${connector.id}`)).status, 404);
    assert.equal((await b.owner.client.patch(`${b.base}/connectors/${connector.id}`, { name: 'xx' })).status, 404);
    assert.equal((await b.owner.client.get(`${b.base}/connector-requests/${row.id}`)).status, 404);
    assert.equal((await b.owner.client.post(`${b.base}/connector-requests/${row.id}/replay`, {})).status, 404);
    assert.equal((await b.owner.client.get(`${b.base}/connector-requests`)).json.items.length, 0);
    // the same signature on the other workspace's connector is worthless
    const other = await b.create({ name: 'Shop', profile: 'woocommerce' });
    const forged = await sendInbound(t, other.connector, { raw: d.raw, headers: d.headers });
    assert.equal(forged.status, 401);
  } finally { await t.close(); }
});

test('a stored request body is shown with phone numbers masked, every view is recorded, and secrets never appear in any answer', async () => {
  const t = await startConnectorApp();
  try {
    const s = await setupConnectors(t);
    const { connector, secret } = await s.create({ name: 'Shop', profile: 'woocommerce', outbound: { enabled: false, url: 'http://127.0.0.1:9/x', auth: 'bearer', credential: 'tok_very_secret_9876' } });
    const d = wooDelivery(secret, wooSample(21)); assert.equal((await sendInbound(t, connector, { raw: d.raw, headers: d.headers })).status, 202);
    const list = await s.owner.client.get(`${s.base}/connector-requests`);
    const id = list.json.items[0].id;
    assert.equal(JSON.stringify(list.json).includes('01711000001'), false, 'the list carries no body');
    const detail = await s.owner.client.get(`${s.base}/connector-requests/${id}`);
    assert.equal(detail.status, 200);
    const text = JSON.stringify(detail.json);
    assert.equal(text.includes('01711000001'), false); assert.ok(/\*\*\*/.test(detail.json.payload.billing.phone), detail.json.payload.billing.phone);
    assert.equal(detail.json.headers['x-wc-webhook-signature'], undefined, 'credentials are not kept with the request');
    const audit = await s.owner.client.get(`${s.base}/audit-logs?action=pii.access`);
    assert.ok(t.app.core.db.table('audit_logs').find((a) => a.business_id === s.businessId && /pii/.test(a.action)).length >= 1 || audit.json.items.length >= 1);
    for (const path of ['/connectors', `/connectors/${connector.id}`, '/connector-requests', '/connector-catalog']) {
      const body = JSON.stringify((await s.owner.client.get(`${s.base}${path}`)).json);
      assert.equal(body.includes(secret), false, path); assert.equal(body.includes('tok_very_secret_9876'), false, path);
    }
    const stored = JSON.stringify(t.app.core.db.table('connectors').get(connector.id));
    assert.equal(stored.includes(secret), false, 'sealed at rest'); assert.equal(stored.includes('tok_very_secret_9876'), false);
    assert.ok(t.app.core.db.table('audit_logs').find((a) => a.action === 'connector.created').length === 1);
  } finally { await t.close(); }
});

test('erasing a customer blanks the stored bodies that mention their number; retention blanks old ones; both leave the log lines', async () => {
  const t = await startConnectorApp({ SESSION_IDLE_MINUTES: '2000000' });
  try {
    const s = await setupConnectors(t);
    const { connector, secret } = await s.create({ name: 'Shop', profile: 'woocommerce' });
    const send = async (id, phone) => { const d = wooDelivery(secret, wooSample(id, { billing: { first_name: 'Rahim', last_name: 'Uddin', phone } })); return sendInbound(t, connector, { raw: d.raw, headers: d.headers }); };
    assert.equal((await send(31, '01711000031')).status, 202); assert.equal((await send(32, '01711000032')).status, 202);
    const customer = await t.app.core.db.transaction(async () => t.services.customers.upsertContact({ businessId: s.businessId, name: 'Rahim Uddin', phone: '+8801711000031', language: 'bn', consent: null, source: 'test', requireExplicitConsent: false }));
    const erased = await s.owner.client.post(`${s.base}/customers/${customer.id}/erase`, { confirm: 'ERASE' });
    assert.equal(erased.status, 200, erased.text);
    const rows = () => t.app.core.db.table('connector_requests').find(() => true).sort((a, b) => a.received_at.localeCompare(b.received_at));
    assert.deepEqual(rows().map((r) => Boolean(r.payload?.redacted)), [true, false], 'only the erased customer\'s request body is blanked');
    assert.equal(rows().length, 2, 'the log lines stay');
    // retention: the second one is older than the event payload period
    assert.equal((await s.owner.client.patch(`${s.base}/privacy/retention`, { enabled: true })).status, 200);
    const preview = await s.owner.client.get(`${s.base}/privacy/retention`);
    assert.equal(preview.json.preview.connectorPayloads, 0, 'nothing is old enough yet');
    t.clock.advance(120 * 86_400_000);
    await t.app.core.db.transaction(async () => { for (const x of t.app.core.db.table('sessions').find(() => true)) t.app.core.db.table('sessions').update(x.id, { expires_at: '2100-01-01T00:00:00.000Z' }); });
    assert.equal((await s.owner.client.get(`${s.base}/privacy/retention`)).json.preview.connectorPayloads, 1);
    const run = await s.owner.client.post(`${s.base}/privacy/retention/run`);
    assert.equal(run.status, 200, run.text); assert.equal(run.json.summary.connectorPayloads, 1);
    assert.deepEqual(rows().map((r) => Boolean(r.payload?.redacted)), [true, true]);
    const replay = await s.owner.client.post(`${s.base}/connector-requests/${rows()[1].id}/replay`, {});
    assert.equal(replay.status, 409, 'a blanked request cannot be replayed');
  } finally { await t.close(); }
});
