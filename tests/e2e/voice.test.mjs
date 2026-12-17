// Browser end-to-end test of the Phase 3 voice pages against a real API and a real browser: provider, campaign, test call, calls, prompts,
// recordings, customers, opt-out, contact policy, analytics and usage. Needs Playwright with Chromium; without it the test is skipped.
//   PLAYWRIGHT_PATH=/path/to/playwright/index.mjs npm test        CAPTURE_DIR=docs/phase-3/screenshots to save screenshots
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createDashboardServer } from '../../apps/dashboard/server.mjs';
import { startTestApp, createOwner, PASSWORD } from '../helpers/test-app.mjs';
import { integrationApi, mfaOff, sampleEvent, sampleOrder, setupIntegration } from '../helpers/integration-fixtures.mjs';
import { makeWav } from '../helpers/audio-fixtures.mjs';

let playwright = null;
try { playwright = await import(process.env.PLAYWRIGHT_PATH ?? 'playwright'); } catch { /* not installed */ }
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const until = async (fn, what, ms = 10000) => { const stop = Date.now() + ms; while (Date.now() < stop) { if (await fn()) return; await new Promise((r) => setTimeout(r, 60)); } throw new Error(`Timed out waiting for ${what}`); };
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}]/u;

test('voice pages: provider, campaign, test call, calls, prompts, recordings, customers, policy, analytics, usage', { skip: !playwright && 'Playwright is not installed', timeout: 240_000 }, async () => {
  const dashPort = await freePort();
  const origin = `http://127.0.0.1:${dashPort}`;
  const t = await startTestApp({ manualClock: false, env: { ...mfaOff, PUBLIC_URL: origin, DASHBOARD_PORT: String(dashPort), CALL_SCHEDULER_INTERVAL_MS: '250', CALL_RECONCILE_AFTER_SECONDS: '0' } });
  const s = await setupIntegration(t, { environment: 'test' });
  // This test runs on the wall clock. Move quiet hours half a day away from now so the result does not depend on the time of day (the default 23:00 to 07:00 would hold the test call at night).
  const zone = (await s.owner.client.get(`/businesses/${s.businessId}`)).json.business.timezone;
  const hourNow = Number(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
  const away = String((hourNow + 12) % 24).padStart(2, '0');
  const moved = await s.owner.client.patch(`/businesses/${s.businessId}/contact-policy`, { quietStart: `${away}:00`, quietEnd: `${away}:30` });
  assert.equal(moved.status, 200);
  const dashboard = createDashboardServer({ apiBaseUrl: t.base });
  await new Promise((resolve) => dashboard.listen(dashPort, '127.0.0.1', resolve));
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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vap-e2e-'));

  try {
    await page.goto(`${origin}/`);
    await page.getByLabel('Email').fill(s.owner.email ?? 'owner@acme.test');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('heading', { name: /^Welcome,/ }).waitFor();
    await page.getByText('Add a sandbox account to test').waitFor();
    assert.equal(await nav(/^Calls/).locator('.soon').count(), 0, 'live areas carry no coming-soon tag');
    await shot('30-overview-before');

    // 1. A voice provider account in Integrations
    await nav(/^Integrations/).click();
    await page.getByRole('tab', { name: 'Voice providers' }).click();
    await page.getByRole('heading', { name: 'No voice provider yet' }).waitFor();
    await page.getByRole('button', { name: 'Add account' }).first().click();
    await dialog().getByLabel('Name').fill('Sandbox line');
    await dialog().getByLabel('Caller ID').fill('+8809600000000');
    await dialog().getByRole('button', { name: 'Add account' }).click();
    await dialog().getByRole('heading', { name: 'Callback signing secret' }).waitFor();
    assert.match((await page.locator('[data-testid="one-time-secret"]').textContent()).trim(), /^whsec_/);
    await dialog().getByRole('button', { name: 'I have stored it' }).click();
    await page.getByTestId('provider-account').getByRole('heading', { name: 'Sandbox line' }).waitFor();
    await page.getByRole('button', { name: 'Test connection' }).click();
    await page.getByText('The provider answered').first().waitFor();
    await shot('31-voice-providers');

    // 2. Campaign: settings, activation, test call
    await nav(/^Campaigns/).click();
    const live = page.getByTestId('campaign-live'); const testCard = page.getByTestId('campaign-test');
    await testCard.waitFor();
    await live.getByText('The live environment needs a real voice provider').waitFor();
    assert.equal(await live.getByRole('button', { name: 'Activate' }).isDisabled(), true, 'a live campaign cannot be activated without a live provider');
    await testCard.getByRole('button', { name: 'Edit settings' }).click();
    await dialog().getByLabel('Start after (minutes)').fill('0');
    await dialog().getByLabel('Customer care number').fill('+8801999000111');
    await dialog().getByLabel('Greeting (Bangla)').fill('আসসালামু আলাইকুম');
    await dialog().getByRole('button', { name: 'Save settings' }).click();
    await page.getByText('Settings saved').waitFor();
    await testCard.getByText('0 minutes after the order is placed').waitFor();
    await testCard.getByRole('button', { name: 'Activate' }).click();
    await testCard.getByText('Active', { exact: true }).waitFor();
    await shot('32-campaigns');
    await testCard.getByRole('button', { name: 'Place a test call' }).click();
    await dialog().getByLabel('Phone number to call').fill('+8801712345670');
    await dialog().getByLabel('What the simulated customer does').selectOption('confirm');
    await shot('33-test-call');
    await dialog().getByRole('button', { name: 'Place test call' }).click();

    // 3. Calls: the test call finishes and its history is visible
    await page.getByRole('heading', { name: 'Calls', exact: true }).waitFor();
    await until(async () => (await page.getByTestId('calls-table').getByText('Confirmed').count()) > 0 || (await page.getByRole('button', { name: 'Refresh' }).click().then(() => false)), 'the test call to finish');
    await page.getByTestId('calls-table').getByText('Test call').waitFor();
    await page.getByRole('button', { name: 'Details' }).first().click();
    await dialog().getByTestId('call-timeline').getByText('Menu started').waitFor();
    await dialog().getByTestId('call-timeline').getByText('Customer decided').waitFor();
    await dialog().getByText('fixed-order-confirmation v1').waitFor();
    await shot('34-call-details');
    await dialog().getByRole('button', { name: 'Close' }).click();

    // 4. A real order creates a confirmation call that runs by itself (start after 0 minutes)
    const api = integrationApi(t, s.apiKey);
    const placed = await api.post('/events', sampleEvent('order.created', sampleOrder({ order_id: 'ORD-30001', customer: { name: 'Rahim Uddin', phone: '+8801712345671', language: 'bn' } }), { occurred_at: new Date().toISOString() }));
    assert.equal(placed.status, 202, placed.text);
    await page.getByRole('button', { name: 'Refresh' }).click();
    await until(async () => { await page.getByRole('button', { name: 'Refresh' }).click(); return (await page.getByTestId('calls-table').getByText('ORD-30001').count()) > 0 && (await page.getByTestId('calls-table').locator('tr', { hasText: 'ORD-30001' }).getByText('Confirmed').count()) > 0; }, 'the order call to confirm', 15000);
    await page.getByPlaceholder('Search by order number').fill('ORD-30001');
    await page.waitForTimeout(500);
    assert.equal(await page.getByTestId('calls-table').locator('tbody tr').count(), 1, 'the search narrows the list');
    await shot('35-calls');

    // 5. Voice Studio: prompts, a new published version, a recording, a pronunciation entry
    await nav(/^Voice Studio/).click();
    await page.getByText('Review the wording.').waitFor();
    const goodbye = page.getByTestId('prompt-goodbye');
    await goodbye.getByText('Version 1').waitFor();
    await shot('36-voice-prompts');
    await goodbye.getByRole('button', { name: 'New version' }).click();
    await dialog().getByLabel('Prompt wording').fill('ধন্যবাদ। আপনার দিনটি শুভ হোক।');
    await dialog().getByText('As spoken, with sample values').waitFor();
    await shot('37-voice-editor');
    await dialog().getByRole('button', { name: 'Save and publish' }).click();
    await goodbye.getByText('Version 2').waitFor();
    await page.getByRole('tab', { name: 'Recordings' }).click();
    const wav = path.join(tmp, 'menu.wav'); fs.writeFileSync(wav, makeWav({ seconds: 2 }));
    await page.getByTestId('audio-file').setInputFiles(wav);
    await page.getByTestId('recordings-table').getByText('menu').waitFor();
    await page.getByTestId('recordings-table').getByText('Valid WAV file').waitFor();
    await shot('38-voice-recordings');
    await page.getByRole('tab', { name: 'Pronunciation' }).click();
    await page.getByLabel('Word or name as written').fill('Acme Store');
    await page.getByLabel('How it should be spoken (Bangla spelling)').fill('অ্যাকমি স্টোর');
    await page.getByRole('button', { name: 'Add entry' }).click();
    await page.getByRole('cell', { name: 'acme store' }).waitFor();

    // 6. Customers, opt-out list and contact policy
    await nav(/^Customers/).click();
    await page.getByTestId('customers-table').getByText('Rahim Uddin').waitFor();
    await page.getByRole('button', { name: 'Open' }).first().click();
    await dialog().getByText('Consent history').waitFor();
    await dialog().getByText('The order itself').waitFor();
    await shot('39-customer');
    await dialog().getByRole('button', { name: 'Close' }).click();
    await page.getByRole('tab', { name: 'Opt-out list' }).click();
    await page.getByLabel('Phone number').fill('+8801712345679');
    await page.getByRole('button', { name: 'Add to the list' }).click();
    await page.getByText('+88017*****679').or(page.getByRole('cell', { name: /679/ })).first().waitFor();
    await page.getByRole('tab', { name: 'Contact policy' }).click();
    await page.getByLabel('Quiet hours start').fill('22:30');
    await page.getByRole('button', { name: 'Save policy' }).click();
    await page.getByText('Contact policy saved').waitFor();
    await shot('40-contact-policy');
    await page.getByRole('button', { name: 'Pause calls' }).click();
    await dialog().getByRole('button', { name: 'Pause', exact: true }).click();
    await page.getByText('Calls paused').first().waitFor();
    await page.getByRole('button', { name: 'Resume calls' }).click();
    await page.getByText('Calls resumed').waitFor();

    // 7. Analytics and usage count the order call, not the test call
    await nav(/^Analytics/).click();
    await page.getByLabel('Environment').selectOption('test');
    await page.getByText('What happened to the calls').waitFor();
    await page.getByText('Confirmed (key 1)').waitFor();
    assert.match(await page.locator('.tile', { hasText: 'Calls' }).first().innerText(), /\n1\n/);
    await shot('41-analytics');
    await nav(/^Usage and Billing/).click();
    await page.getByLabel('Environment').selectOption('test');
    await page.getByTestId('usage-table').waitFor();
    await shot('42-usage');

    // 8. Overview now shows the confirmation calls; the interface holds on a phone
    await nav(/^Overview/).click();
    await page.getByTestId('voice-overview').waitFor();
    await page.getByRole('heading', { name: 'Confirmation calls today' }).waitFor();
    await shot('43-overview-after');
    await page.setViewportSize({ width: 390, height: 800 });
    for (const [name, heading] of [['Calls', 'Calls'], ['Voice Studio', 'Voice Studio'], ['Campaigns', 'Campaigns'], ['Customers and Contact Policy', 'Customers and contact policy']]) {
      await page.goto(`${origin}/#/${{ Calls: 'calls', 'Voice Studio': 'voice-studio', Campaigns: 'campaigns', 'Customers and Contact Policy': 'customers' }[name]}`);
      await page.getByRole('heading', { name: heading, exact: true }).first().waitFor();
      await page.waitForTimeout(300);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `${name} overflows the phone screen by ${overflow}px`);
    }
    await shot('44-mobile');
    await page.setViewportSize({ width: 1360, height: 900 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(`${origin}/#/campaigns`); await page.getByTestId('campaign-test').waitFor(); await shot('45-dark');

    // no emoji anywhere in the interface, and nothing failed in the browser
    for (const hash of ['calls', 'campaigns', 'voice-studio', 'customers', 'analytics', 'billing', 'integrations/voice', '']) {
      await page.goto(`${origin}/#/${hash}`); await page.waitForTimeout(350);
      const text = await page.evaluate(() => document.body.innerText);
      assert.ok(!EMOJI.test(text), `emoji found on #/${hash}`);
    }
    assert.deepEqual(problems.filter((p) => !/Failed to load resource/.test(p)), [], problems.join('\n'));
  } finally { await browser.close(); await new Promise((r) => dashboard.close(r)); await t.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

void createOwner;
