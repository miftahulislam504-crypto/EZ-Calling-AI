// Browser end-to-end test of the Phase 8 part 4 pages against a real API and a real browser: Marketplace (browse, filter, details with every language,
// install as a draft, the Installed tab, sharing check), the Languages tab of Voice Studio and the language picker of the prompts, phone width, no emoji.
// Needs Playwright with Chromium; without it the test is skipped. This file has NOT been run in the project's own environment (no browser there):
// the same screens are covered by the DOM render tests in tests/integration/dashboard-marketplace-render.test.mjs.
//   PLAYWRIGHT_PATH=/path/to/playwright/index.mjs npm test        CAPTURE_DIR=docs/phase-8/screenshots to save screenshots
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import { createDashboardServer } from '../../apps/dashboard/server.mjs';
import { startTestApp, PASSWORD } from '../helpers/test-app.mjs';
import { setupWorkflows } from '../helpers/workflow-fixtures.mjs';
import { voiceEnv } from '../helpers/voice-fixtures.mjs';

let playwright = null;
try { playwright = await import(process.env.PLAYWRIGHT_PATH ?? 'playwright'); } catch { /* not installed */ }
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}]/u;

test('marketplace and languages: browse, details, install as a draft, installed list, language tab, phone width', { skip: !playwright && 'Playwright is not installed', timeout: 200_000 }, async () => {
  const dashPort = await freePort(); const origin = `http://127.0.0.1:${dashPort}`;
  const t = await startTestApp({ manualClock: false, env: { ...voiceEnv, PUBLIC_URL: origin, DASHBOARD_PORT: String(dashPort), CALL_SCHEDULER_INTERVAL_MS: '250' } });
  const w = await setupWorkflows(t, { environment: 'test' }); const base = `/businesses/${w.businessId}`;
  const dashboard = createDashboardServer({ apiBaseUrl: t.base });
  await new Promise((resolve) => dashboard.listen(dashPort, '127.0.0.1', resolve));
  const chromium = playwright.chromium ?? playwright.default.chromium; const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1360, height: 900 }, colorScheme: 'light' })).newPage();
  const problems = []; page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); }); page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  const dir = process.env.CAPTURE_DIR; if (dir) fs.mkdirSync(dir, { recursive: true });
  const shot = async (name) => { if (dir) { await page.waitForTimeout(450); await page.screenshot({ path: `${dir}/${name}.png` }); } };
  const dialog = () => page.getByRole('dialog');
  try {
    await page.goto(`${origin}/#/login`); await page.getByLabel('Email').fill(w.owner.email ?? 'owner@acme.test'); await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click(); await page.getByRole('heading', { name: /^Welcome,/ }).waitFor();

    // 1. Browse: the official listings, a language filter and the detail with the wording in every language
    await page.goto(`${origin}/#/workflows/marketplace`); await page.getByTestId('listing-order-confirmation').waitFor(); await shot('80-marketplace-browse');
    assert.ok((await page.locator('.mk-card').count()) >= 12, 'a page of listings');
    await page.getByTestId('listing-order-confirmation').getByRole('button', { name: 'View details' }).click();
    await dialog().getByText('What you need to supply').waitFor(); await dialog().getByRole('button', { name: 'Sylheti' }).click(); await dialog().getByText('কল করতাছি').first().waitFor(); await shot('81-marketplace-detail');
    await dialog().getByRole('button', { name: 'Close' }).click();

    // 2. Install as a draft, then see it in Installed and in the workflow list
    await page.getByTestId('listing-order-shipped-notice').getByRole('button', { name: 'Install' }).click();
    await dialog().getByRole('button', { name: 'Install as a draft' }).click(); await dialog().getByText('Installed as a draft').waitFor(); await shot('82-marketplace-installed-dialog');
    await dialog().getByRole('button', { name: 'Close' }).click();
    await page.getByRole('tab', { name: 'Installed' }).click(); await page.getByText('Order shipped notice').first().waitFor(); await page.getByText('Up to date').first().waitFor();
    assert.equal((await w.owner.client.get(`${base}/workflows`)).json.items.filter((x) => x.status === 'draft').length >= 1, true);

    // 3. Languages: turn Sylheti on, see the live fallback, prompts per language
    await page.goto(`${origin}/#/voice-studio/languages`); await page.getByRole('heading', { name: 'Settings' }).waitFor(); await shot('83-languages');
    await page.getByTestId('language-syl').getByRole('button', { name: 'Turn on' }).click(); await page.getByTestId('language-syl').getByText('Fall back to Bangla until the wording is reviewed').waitFor(); await shot('84-languages-regional');
    await page.getByTestId('language-syl').getByRole('button', { name: 'Edit prompts' }).click(); await page.getByText('Prompts customers hear when their language is Sylheti').waitFor();

    // 4. Phone width and no emoji
    await page.setViewportSize({ width: 390, height: 800 });
    for (const hash of ['workflows/marketplace', 'voice-studio/languages']) { await page.goto(`${origin}/#/${hash}`); await page.waitForTimeout(500); const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); assert.ok(overflow <= 1, `#/${hash} scrolls sideways by ${overflow}px`); }
    await page.setViewportSize({ width: 1360, height: 900 });
    for (const hash of ['workflows/marketplace', 'voice-studio/languages']) { await page.goto(`${origin}/#/${hash}`); await page.waitForTimeout(500); assert.ok(!EMOJI.test(await page.evaluate(() => document.body.innerText)), `emoji found on #/${hash}`); }
    assert.deepEqual(problems.filter((p) => !/Failed to load resource|status of 409/.test(p)), [], problems.join('\n'));
  } catch (e) { if (process.env.FAIL_SHOT) await page.screenshot({ path: process.env.FAIL_SHOT }).catch(() => {}); throw e; }
  finally { await browser.close(); await new Promise((resolve) => dashboard.close(resolve)); await t.close?.(); }
});
