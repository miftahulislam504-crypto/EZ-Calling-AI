// Browser end-to-end test of the Phase 2 dashboard pages against a real API, a real receiver and a real browser.
// Needs Playwright with Chromium; without it the test is skipped.
//   PLAYWRIGHT_PATH=/path/to/playwright/index.mjs npm test        CAPTURE_DIR=docs/phase-2/screenshots to save screenshots
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import { createDashboardServer } from '../../apps/dashboard/server.mjs';
import { startTestApp, createOwner, PASSWORD } from '../helpers/test-app.mjs';
import { integrationApi, mfaOff, sampleEvent, sampleOrder } from '../helpers/integration-fixtures.mjs';
import { createReceiver } from '../../infrastructure/scripts/phase2/webhook-receiver.mjs';

let playwright = null;
try { playwright = await import(process.env.PLAYWRIGHT_PATH ?? 'playwright'); } catch { /* not installed */ }

const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const until = async (fn, what, ms = 8000) => { const stop = Date.now() + ms; while (Date.now() < stop) { if (await fn()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error(`Timed out waiting for ${what}`); };

test('integrations and events: register a website, issue a key, add a webhook, send events, replay a failure', { skip: !playwright && 'Playwright is not installed', timeout: 180_000 }, async () => {
  const dashPort = await freePort();
  const origin = `http://127.0.0.1:${dashPort}`;
  const t = await startTestApp({ manualClock: false, env: { ...mfaOff, PUBLIC_URL: origin, DASHBOARD_PORT: String(dashPort), WEBHOOK_BACKOFF_BASE_MS: '300', WEBHOOK_MAX_ATTEMPTS: '2', WEBHOOK_TIMEOUT_MS: '2000' } });
  await createOwner(t, 'owner@acme.test', { workspace: 'Acme Store' });
  const dashboard = createDashboardServer({ apiBaseUrl: t.base });
  await new Promise((resolve) => dashboard.listen(dashPort, '127.0.0.1', resolve));
  const receiver = createReceiver();
  const { url: receiverUrl } = await receiver.start();
  const chromium = playwright.chromium ?? playwright.default.chromium;
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, colorScheme: 'light' });
  const page = await context.newPage();
  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  const dir = process.env.CAPTURE_DIR;
  if (dir) fs.mkdirSync(dir, { recursive: true });
  const shot = async (name) => { if (dir) { await page.waitForTimeout(450); await page.screenshot({ path: `${dir}/${name}.png` }); } };
  const nav = (name) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name });
  const dialog = () => page.getByRole('dialog');
  const secretText = async () => (await page.locator('[data-testid="one-time-secret"]').textContent()).trim();

  try {
    // sign in
    await page.goto(`${origin}/`);
    await page.getByRole('heading', { name: 'Welcome back' }).waitFor();
    await page.getByLabel('Email').fill('owner@acme.test');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('heading', { name: 'Welcome, owner' }).waitFor();
    await page.getByText('Register your website, issue an API key and add a webhook endpoint.').waitFor();

    // 1. Integrations starts empty and explains what to do
    await nav(/^Integrations/).click();
    await page.getByRole('heading', { name: 'Not connected yet' }).waitFor();
    await page.getByRole('heading', { name: 'Get connected in four steps' }).waitFor();
    await shot('20-integrations-empty');

    // 2. Register a website; its signing secret is shown once
    await page.getByRole('tab', { name: 'Websites and keys' }).click();
    await page.getByRole('button', { name: 'Register website' }).first().click();
    await dialog().getByLabel('Name').fill('Main store');
    await dialog().getByLabel('Address (optional)').fill('https://shop.example.com');
    await shot('21-register-website');
    await dialog().getByRole('button', { name: 'Register', exact: true }).click();
    await dialog().getByRole('heading', { name: 'Request signing secret' }).waitFor();
    assert.match(await secretText(), /^whsec_/);
    await shot('22-secret-once');
    await dialog().getByRole('button', { name: 'I have stored it' }).click();
    await page.getByRole('heading', { name: 'Main store' }).waitFor();

    // 3. Issue an API key
    await page.getByRole('button', { name: 'Issue API key' }).click();
    await dialog().getByLabel('Key name').fill('Order backend');
    await shot('23-issue-key');
    await dialog().getByRole('button', { name: 'Issue key' }).click();
    await dialog().getByRole('heading', { name: 'Your new API key' }).waitFor();
    const apiKey = await secretText();
    assert.match(apiKey, /^vap_test_[a-z2-9]{8}_/);
    await dialog().getByRole('button', { name: 'I have stored it' }).click();
    await page.getByText('Order backend').waitFor();
    await page.getByText(`${apiKey.slice(0, 17)}_...`).waitFor();
    assert.equal(await page.getByText(apiKey.slice(18)).count(), 0, 'the secret part of the key is not on the page after it was hidden');
    await shot('24-websites-and-keys');

    // 4. Add a webhook endpoint that points at the local receiver, then send a test event
    await page.getByRole('tab', { name: 'Webhooks' }).click();
    await page.getByRole('button', { name: 'Add endpoint' }).first().click();
    await dialog().getByLabel('Endpoint URL').fill(receiverUrl);
    await dialog().getByLabel('Description (optional)').fill('Local receiver');
    await shot('25-add-endpoint');
    await dialog().getByRole('button', { name: 'Add endpoint' }).click();
    await dialog().getByRole('heading', { name: 'Webhook signing secret' }).waitFor();
    const hookSecret = await secretText();
    receiver.setSecrets([hookSecret]);
    await dialog().getByRole('button', { name: 'I have stored it' }).click();
    await page.getByText('Local receiver').waitFor();
    await shot('26-webhooks');
    await page.getByRole('button', { name: 'Send test' }).click();
    await dialog().getByRole('button', { name: 'Send test event' }).click();
    await dialog().getByText('Delivered.').waitFor();
    await shot('27-test-event');
    assert.equal(receiver.received.length, 1);
    assert.equal(receiver.received[0].signatureValid, true, 'the test event is signed with the secret the person copied');
    assert.equal(receiver.received[0].json.test, true);
    await dialog().getByRole('button', { name: 'Close' }).click();

    // 5. The website sends events with the key; the platform tells the website back
    const api = integrationApi(t, apiKey);
    const now = () => new Date().toISOString();
    assert.equal((await api.post('/orders', sampleOrder(), { headers: { 'idempotency-key': 'e2e-order-1' } })).status, 201);
    assert.equal((await api.post('/orders', sampleOrder({ order_id: 'ORD-10002', customer: { name: 'Salma Akter', phone: '01812345678' }, total_amount: 2450 }))).status, 201);
    assert.equal((await api.post('/orders', sampleOrder({ order_id: 'ORD-10003', customer: { name: 'Karim Hossain', phone: '1234' }, total_amount: 780 }))).status, 201);
    assert.equal((await api.post('/events', sampleEvent('payment.due', { entity_id: 'INV-77', amount: 540 }, { occurred_at: now() }))).status, 202);
    assert.equal((await api.post('/events', sampleEvent('order.created', { order_id: 'ORD-BAD', customer: { name: 'No Phone' } }, { occurred_at: now() }))).status, 422);
    assert.equal((await api.post('/events', sampleEvent('order.updated', { order_id: 'ORD-MISSING', total_amount: 5 }, { occurred_at: now() }))).status, 409);
    const first = (await owner(t)).orderId;
    await t.services.orders.transition({ businessId: first.businessId, orderId: first.id, actor: 'platform', trigger: 'confirmation_workflow_started' });
    await t.services.orders.transition({ businessId: first.businessId, orderId: first.id, actor: 'customer_ivr', trigger: 'dtmf_1' });
    await until(() => receiver.received.some((r) => r.json?.type === 'order.confirmed'), 'the order.confirmed webhook');
    const confirmed = receiver.received.find((r) => r.json?.type === 'order.confirmed');
    assert.equal(confirmed.signatureValid, true);
    assert.equal(confirmed.json.data.order_id, 'ORD-10001');

    // 6. A webhook that keeps failing is retried, then listed as needing attention
    receiver.setBehavior({ status: 503 });
    await t.services.integrations.publish({ businessId: first.businessId, environment: 'test', type: 'call.failed', data: { order_id: 'ORD-10002', call_id: 'call_9', provider_outcome: 'no_answer', will_retry: true } });
    await until(() => t.app.core.db.table('webhook_deliveries').find((d) => d.event_type === 'call.failed' && d.status === 'dead').length === 1, 'the failing delivery to be dead-lettered', 12_000);
    receiver.setBehavior({ status: 200 });

    // 7. Overview shows the state of the connection
    await page.getByRole('tab', { name: 'Overview' }).click();
    await page.getByRole('heading', { name: 'API requests, last 24 hours' }).waitFor();
    await page.getByText('Health checks').waitFor();
    await page.getByText('Needs attention').first().waitFor();
    await shot('28-integrations-overview');

    // 8. Deliveries: filter, open the details, see every attempt
    await page.getByRole('tab', { name: 'Deliveries' }).click();
    await page.getByRole('cell', { name: /order\.confirmed/ }).first().waitFor();
    await page.getByRole('cell', { name: /call\.failed/ }).first().waitFor();
    await shot('29-deliveries');
    await page.getByRole('row', { name: /call\.failed/ }).getByRole('button', { name: 'Details' }).click();
    await dialog().getByText('Attempt 2').waitFor();
    await dialog().getByText(/HTTP 503/).first().waitFor();
    await shot('30-delivery-details');
    await dialog().getByRole('button', { name: 'Close' }).click();

    // 9. Developer guide
    await page.getByRole('tab', { name: 'Developer guide' }).click();
    await page.getByRole('heading', { name: 'Verify every webhook' }).waitFor();
    await shot('31-developer-guide');

    // 10. Orders and events
    await nav(/^Orders and Events/).click();
    await page.getByRole('heading', { name: 'Orders and events' }).waitFor();
    await page.getByRole('cell', { name: /order\.created/ }).first().waitFor();
    await page.getByRole('cell', { name: /Rejected/ }).first().waitFor();
    await shot('32-event-log');
    await page.getByRole('row', { name: /Rejected/ }).getByRole('button', { name: 'View' }).click();
    await dialog().getByText('The event was not valid.').waitFor();
    await dialog().getByText('data.customer.phone').waitFor();
    await shot('33-rejected-event');
    await dialog().getByRole('button', { name: 'Close' }).click();
    await page.getByRole('row', { name: /order\.updated/ }).getByRole('button', { name: 'View' }).click();
    await dialog().getByText('Processing failed:').waitFor();
    await dialog().getByRole('button', { name: 'Close' }).click();

    await page.getByRole('tab', { name: 'Orders' }).click();
    await page.getByText('ORD-10002').waitFor();
    assert.equal(await page.getByText('01812345678').count(), 0, 'phone numbers are masked in the list');
    await page.getByText('Phone needs fixing').waitFor();
    await shot('34-orders');
    await page.getByRole('row', { name: /ORD-10001/ }).getByRole('button', { name: 'View' }).click();
    await dialog().getByRole('heading', { name: 'Order ORD-10001' }).waitFor();
    await dialog().getByText('Confirmed', { exact: true }).first().waitFor();
    await dialog().getByText('order.created: New to Pending').waitFor();
    await shot('35-order-details');
    await dialog().getByRole('button', { name: 'Close' }).click();

    // 11. Needs attention: replay the dead-lettered delivery
    await page.getByRole('tab', { name: 'Needs attention' }).click();
    await page.getByText('Webhook delivery').waitFor();
    await shot('36-needs-attention');
    const before = receiver.received.length;
    await page.getByRole('row', { name: /call\.failed/ }).getByRole('button', { name: 'Replay' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Replay' }).click();
    await until(() => receiver.received.length > before && receiver.received.at(-1).json?.type === 'call.failed', 'the replayed webhook');
    assert.equal(receiver.received.at(-1).signatureValid, true);
    await page.getByRole('row', { name: /call\.failed/ }).waitFor({ state: 'detached' });
    // The update for an unknown order is still waiting. The person decides it is not needed and dismisses it.
    await page.getByText('Incoming event', { exact: true }).waitFor();
    await page.getByRole('row', { name: /order\.updated/ }).getByRole('button', { name: 'Dismiss' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Dismiss' }).click();
    await page.getByRole('heading', { name: 'Nothing needs attention' }).waitFor();

    // 12. Dark mode and a phone-sized screen stay usable
    await nav(/^Integrations/).click();
    await page.getByRole('heading', { name: 'Integrations' }).first().waitFor();
    await page.getByRole('button', { name: 'Toggle dark mode' }).click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    await shot('37-integrations-dark');
    await page.getByRole('tab', { name: 'Websites and keys' }).click();
    await page.getByRole('heading', { name: 'Main store' }).waitFor();
    await shot('37b-websites-dark');
    await page.getByRole('button', { name: 'Toggle dark mode' }).click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('tab', { name: 'Webhooks' }).click();
    await page.getByText('Local receiver').waitFor();
    await shot('38-webhooks-mobile');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, `the page does not scroll sideways on a phone (overflow ${overflow}px)`);
    await page.setViewportSize({ width: 1360, height: 900 });

    // the audit trail records who did what, without any secret
    const audit = t.app.core.db.table('audit_logs').find(() => true).map((a) => a.action);
    for (const action of ['website.created', 'apikey.created', 'webhook_endpoint.created', 'webhook_endpoint.test_sent', 'webhook.delivery_replayed', 'deadletter.replayed', 'deadletter.dismissed']) assert.ok(audit.includes(action), action);
    assert.ok(!JSON.stringify(t.app.core.db.table('audit_logs').find(() => true)).includes(apiKey.slice(18)));
    assert.deepEqual(problems.filter((p) => !/40[139]|409|422|429/.test(p)), []);
  } finally {
    await browser.close();
    await receiver.close();
    await new Promise((resolve) => dashboard.close(resolve));
    await t.close();
  }

  async function owner(app) {
    const order = app.app.core.db.table('orders').find((o) => o.external_order_id === 'ORD-10001')[0];
    return { orderId: { id: order.id, businessId: order.business_id } };
  }
});
