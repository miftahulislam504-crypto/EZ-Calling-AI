// Renders the Connectors tab in Node against the real API with the small DOM shim: it draws with real data, opens a connector, and every tab shows what it should.
// Layout and colour still need the Playwright run (tests/e2e), which is skipped when Playwright is not installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { installDom } from '../helpers/dom-shim.mjs';
import { ROLE_PERMISSIONS } from '../../packages/contracts/src/permissions.mjs';
import { setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';
import { sendInbound, sign, wooDelivery, wooSample } from '../helpers/connector-fixtures.mjs';
import { createReceiver } from '../../infrastructure/scripts/phase2/webhook-receiver.mjs';

const dom = installDom();
globalThis.location = { origin: 'https://app.example.test' };
const assets = pathToFileURL(path.resolve('apps/dashboard/public/assets')).href;
const { connectorsTab } = await import(`${assets}/pages/connectors.js`);

const base = (v) => `/businesses/${v.businessId}`;
const realFetch = globalThis.fetch;
function actAs(t, client) {
  globalThis.fetch = async (url, init = {}) => {
    if (/^https?:/.test(url)) return realFetch(url, init);
    const headers = { ...(init.headers ?? {}) };
    if (client.state.cookie) headers.cookie = client.state.cookie;
    if (client.state.csrf && (init.method ?? 'GET') !== 'GET') headers['x-csrf-token'] = client.state.csrf;
    return realFetch(`${t.base}${url}`, { ...init, headers });
  };
}
const ctxFor = (v, role) => { const allowed = new Set(role === 'owner' ? ['*'] : ROLE_PERMISSIONS[role]); return { active: () => ({ businessId: v.businessId, timezone: 'Asia/Dhaka' }), can: (p) => allowed.has('*') || allowed.has(p) }; };
const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const draw = async (fn) => { const el = document.createElement('div'); el.__root = true; await fn(el); await wait(60); return el; };
const text = (el) => dom.text(el);
const button = (el, label) => el.querySelectorAll('button').find((b) => b.textContent.trim() === label);
const noBroken = (el, name) => { assert.ok(!text(el).includes('Something went wrong'), `${name}: ${text(el).slice(0, 300)}`); assert.equal(dom.toasts.querySelectorAll('.toast-bad').length, 0, `${name} raised an error toast`); };

test('the Connectors tab draws the list, opens a connector and shows rules, requests, deliveries and sending settings', async () => {
  const t = await startVoiceApp();
  const receiver = createReceiver({ nowMs: () => t.clock.nowMs() });
  try {
    const v = await setupVoice(t);
    const { url } = await receiver.start();
    const made = await v.owner.client.post(`${base(v)}/connectors`, { environment: 'test', name: 'Main store', profile: 'woocommerce', outbound: { enabled: true, url, auth: 'bearer', credential: 'tok_abcd1234' } });
    assert.equal(made.status, 201, made.text);
    receiver.setSecrets([made.json.signingSecret]);
    const ok = wooDelivery(made.json.signingSecret, wooSample(701)); assert.equal((await sendInbound(t, made.json.connector, { raw: ok.raw, headers: ok.headers })).status, 202);
    const bad = wooDelivery(made.json.signingSecret, wooSample(702, { billing: { first_name: 'No', last_name: 'Phone' } })); assert.equal((await sendInbound(t, made.json.connector, { raw: bad.raw, headers: bad.headers })).status, 422);
    await t.services.integrations.publish({ businessId: v.businessId, environment: 'test', type: 'order.confirmed', data: { order_id: '701', confirmed_by: 'customer', confirmed_at: '2026-12-15T10:00:00Z' } });
    await t.app.core.queue.idle();
    actAs(t, v.owner.client);
    const owner = ctxFor(v, 'owner');

    dom.reset();
    const list = await draw((root) => connectorsTab(owner, root, { base: base(v), tz: 'Asia/Dhaka', env: '' }));
    noBroken(list, 'list');
    for (const wanted of ['Connectors', 'Received', 'Needs attention', 'Sent', 'Main store', 'Store or website', 'Receives and sends', 'New connector']) assert.ok(text(list).includes(wanted), `list: missing "${wanted}" in ${text(list).slice(0, 500)}`);

    // the create dialog offers every starter profile and says which ones are unverified
    button(list, 'New connector').click(); await wait();
    const dialogText = text(document.body);
    for (const wanted of ['WooCommerce store', 'Shopify store', 'CRM', 'ERP', 'Payment system', 'Courier or shipping system', 'Team chat notices', 'Unverified starter', 'Connected system']) assert.ok(dialogText.includes(wanted), `create dialog: missing "${wanted}"`);
    document.body.querySelectorAll('button').find((b) => b.textContent.trim() === 'Cancel')?.click(); await wait();

    // open the connector
    button(list, 'Open').click(); await wait(120);
    noBroken(list, 'detail');
    const detail = text(list)
    for (const wanted of ['Main store', 'Receiving', 'Sending', 'Requests received', 'Deliveries sent', 'Address and authentication', `https://app.example.test/api/v1/connector-inbound/${made.json.connector.id}`, 'HMAC SHA-256', 'x-wc-webhook-signature', 'Rules', 'Order created', 'order.created', 'Unverified starter', 'Try a request', 'Try this request', 'Rotate secret', 'Edit authentication']) assert.ok(detail.includes(wanted), `receiving: missing "${wanted}"`);
    assert.ok(!detail.includes(made.json.signingSecret), 'the secret is never drawn');
    assert.equal(list.querySelectorAll('[data-testid="rule-row"]').length, 2);

    // try a sample request through the rules
    button(list, 'Try this request').click(); await wait(120);
    assert.ok(text(list).includes('Matched "Order created" and built a order.created event.'), text(list).slice(-600));
    assert.ok(text(list).includes('Rahim Uddin'));

    const tab = async (label) => { list.querySelectorAll('.tab').find((x) => x.textContent === label).click(); await wait(150); noBroken(list, label); return text(list); };
    const requests = await tab('Requests received');
    for (const wanted of ['Processed', 'Invalid', 'order.created', 'mapping failed']) assert.ok(requests.includes(wanted), `requests: missing "${wanted}"`);
    assert.equal(list.querySelectorAll('[data-testid="request-row"]').length, 2);
    const replay = list.querySelectorAll('button').filter((b) => b.textContent === 'Replay'); assert.ok(replay.length >= 1, 'a stored request can be replayed');
    list.querySelectorAll('button').find((b) => b.textContent === 'Details').click(); await wait(120);
    assert.ok(text(document.body).includes('phone numbers masked'), 'the detail view says the body is masked and the view recorded');
    assert.ok(!text(document.body).includes('01711000001'), 'no raw phone number in the detail view');
    document.body.querySelectorAll('button').find((b) => b.textContent.trim() === 'Close')?.click(); await wait();

    const sending = await tab('Sending');
    for (const wanted of ['Destination', 'Address to send to', 'Secret (saved ending 1234', 'What is sent', 'Order confirmed by the customer', 'order.confirmed', 'Send a test']) assert.ok(sending.includes(wanted), `sending: missing "${wanted}" in ${sending.slice(0, 500)}`);
    assert.ok(!sending.includes('tok_abcd1234'), 'the saved secret is never drawn');
    const deliveries = await tab('Deliveries sent');
    for (const wanted of ['order.confirmed', 'Delivered']) assert.ok(deliveries.includes(wanted), `deliveries: missing "${wanted}"`);
    assert.match(deliveries, /1 of \d+/);
    assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(text(list)), 'no emoji');
  } finally { await receiver.close(); await t.close(); }
});

test('a campaign manager sees connectors read-only; the management buttons are absent', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    assert.equal((await v.owner.client.post(`${base(v)}/connectors`, { environment: 'test', name: 'CRM', profile: 'crm_generic' })).status, 201);
    actAs(t, v.owner.client);
    dom.reset();
    const view = await draw((root) => connectorsTab(ctxFor(v, 'campaign_manager'), root, { base: base(v), tz: 'Asia/Dhaka', env: '' }));
    noBroken(view, 'read only list');
    assert.ok(text(view).includes('CRM'));
    assert.equal(button(view, 'New connector'), undefined, 'no create button without connectors.manage');
    button(view, 'Open').click(); await wait(120);
    assert.equal(button(view, 'Pause'), undefined); assert.equal(button(view, 'Archive'), undefined); assert.equal(button(view, 'Rotate secret'), undefined); assert.equal(button(view, 'Add rule'), undefined);
    assert.ok(button(view, 'Try this request'), 'trying a sample is allowed with read access');
  } finally { await t.close(); }
});
