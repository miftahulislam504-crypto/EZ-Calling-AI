// Browser end-to-end test of the Phase 4 pages against a real API and a real browser: agents, live monitor, failure queue, incidents,
// alert rules, cost dashboard, operations analytics and data privacy. Needs Playwright with Chromium; without it the test is skipped.
//   PLAYWRIGHT_PATH=/path/to/playwright/index.mjs npm test        CAPTURE_DIR=docs/phase-4/screenshots to save screenshots
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import { createDashboardServer } from '../../apps/dashboard/server.mjs';
import { startTestApp, PASSWORD } from '../helpers/test-app.mjs';
import { mfaOff, setupIntegration } from '../helpers/integration-fixtures.mjs';

let playwright = null;
try { playwright = await import(process.env.PLAYWRIGHT_PATH ?? 'playwright'); } catch { /* not installed */ }
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}]/u;

test('operations pages: agents, live monitor, failure queue, incidents, alert rules, costs, analytics, privacy', { skip: !playwright && 'Playwright is not installed', timeout: 240_000 }, async () => {
  const dashPort = await freePort();
  const origin = `http://127.0.0.1:${dashPort}`;
  const t = await startTestApp({ manualClock: false, env: { ...mfaOff, PUBLIC_URL: origin, DASHBOARD_PORT: String(dashPort), CALL_SCHEDULER_INTERVAL_MS: '250', MONITOR_STREAM_INTERVAL_MS: '400' } });
  const s = await setupIntegration(t, { environment: 'test' });
  const api = s.owner.client; const base = `/businesses/${s.businessId}`;
  assert.equal((await api.post(`${base}/provider-accounts`, { environment: 'test', provider: 'sandbox', label: 'Sandbox line', callerId: '+8809600000000' })).status, 201);
  // a call that needs review (invalid number), an incident, an agent, and one finished customer for privacy
  await api.post(`${base}/agents`, { name: 'Nusrat Jahan', phone: '+8801710000001' });
  await api.post(`${base}/incidents`, { title: 'Courier delays in Chattogram', severity: 'warning', summary: 'Customers may not be home' });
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

  try {
    await page.goto(`${origin}/#/login`);
    await page.getByLabel('Email').fill(s.owner.email ?? 'owner@acme.test');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('heading', { name: /^Welcome,/ }).waitFor();

    // 1. Agents: the team, a new agent, availability
    assert.equal(await nav(/^Agents/).locator('.soon').count(), 0, 'Agents is a live area now');
    await nav(/^Agents/).click();
    await page.getByRole('heading', { name: 'Agents', level: 1 }).waitFor();
    await page.getByText('Nusrat Jahan').waitFor();
    await shot('40-agents');
    await page.getByRole('button', { name: 'Add agent' }).first().click();
    await dialog().getByLabel('Name').fill('Rafiq Ahmed');
    await dialog().getByLabel('Phone number').fill('01710000002');
    await dialog().getByRole('button', { name: 'Add agent' }).click();
    await page.getByText('Rafiq Ahmed').waitFor();
    await page.getByRole('row', { name: /Nusrat Jahan/ }).getByRole('button', { name: 'Set available' }).click();
    await page.getByRole('row', { name: /Nusrat Jahan/ }).getByText('Available').waitFor();
    await page.getByRole('tab', { name: 'Transfer routing' }).click();
    await page.getByText('What happens when a customer presses 2').waitFor();
    await page.getByLabel('Callback due after a failed transfer (minutes)').waitFor();
    assert.equal(await page.getByLabel('Callback due after a failed transfer (minutes)').inputValue(), '60');
    await shot('41-routing');
    await page.getByRole('tab', { name: 'Transfer log' }).click();
    await page.getByText('No transfers yet').waitFor();

    // 2. Live monitor: the stream is live, the controls work
    await nav(/^Live Monitor/).click();
    await page.getByRole('heading', { name: 'Live Monitor', level: 1 }).waitFor();
    await page.getByLabel('Environment').selectOption('test');
    await page.getByRole('heading', { name: 'Calls in progress', exact: true }).waitFor();
    await page.locator('.status-pill .label', { hasText: /^Live$/ }).waitFor({ timeout: 8000 }); // the stream is connected
    await shot('42-live');
    await page.getByRole('button', { name: 'Pause all calls' }).click();
    await dialog().getByLabel('Reason').fill('Courier strike');
    await dialog().getByRole('button', { name: 'Pause all calls' }).click();
    await page.getByText('All calls of this workspace are paused.').waitFor({ timeout: 8000 });
    await shot('43-paused');
    await page.getByRole('button', { name: 'Resume all calls' }).click();
    await page.getByText('All calls of this workspace are paused.').waitFor({ state: 'detached', timeout: 8000 });

    // 3. Failure queue, incidents and alert rules
    await page.getByRole('tab', { name: 'Failure queue' }).click();
    await page.getByText('Nothing needs attention').waitFor();
    await page.getByRole('tab', { name: 'Incidents' }).click();
    await page.getByText('Courier delays in Chattogram').first().waitFor();
    await page.getByRole('row', { name: /Courier delays/ }).getByRole('button', { name: 'Open' }).click();
    await dialog().getByRole('button', { name: 'Acknowledge' }).click();
    await page.getByText('Incident acknowledged').waitFor();
    await shot('44-incidents');
    await page.getByRole('tab', { name: 'Alert rules' }).click();
    await page.getByText('Database or cache outage').waitFor();
    await page.getByText('Watched elsewhere').first().waitFor();
    await shot('45-rules');

    // 4. Cost dashboard and operations analytics
    await page.goto(`${origin}/#/billing/costs`);
    await page.getByRole('tab', { name: 'Cost dashboard' }).waitFor();
    await page.getByText(/No costs in this period/).waitFor();
    await page.goto(`${origin}/#/analytics/operations`);
    await page.getByText(/No attempts in this period/).waitFor();

    // 5. Data and privacy in Settings
    await page.goto(`${origin}/#/settings/privacy`);
    await page.getByText('Retention policy').first().waitFor();
    await page.getByText('What would be redacted now').waitFor();
    await shot('46-privacy');

    // no emoji anywhere in the new pages, and nothing failed in the browser
    for (const hash of ['agents', 'live-monitor', 'live-monitor/failures', 'live-monitor/incidents', 'live-monitor/rules', 'billing/costs', 'analytics/operations', 'settings/privacy', '']) {
      await page.goto(`${origin}/#/${hash}`); await page.waitForTimeout(500);
      const text = await page.evaluate(() => document.body.innerText);
      assert.ok(!EMOJI.test(text), `emoji found on #/${hash}`);
    }
    await page.goto(`${origin}/status.html`);
    await page.getByText('All systems operational').waitFor();
    assert.deepEqual(problems.filter((p) => !/Failed to load resource/.test(p)), [], problems.join('\n'));
  } finally { await browser.close(); await new Promise((r) => dashboard.close(r)); await t.close(); }
});
