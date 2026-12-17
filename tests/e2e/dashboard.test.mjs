// Browser end-to-end test of the dashboard against a real API. It needs Playwright with a Chromium build; without it the test is skipped.
// Run with:  PLAYWRIGHT_PATH=/path/to/playwright/index.mjs npm test   (or install the `playwright` package)
// Set CAPTURE_DIR=docs/phase-1/screenshots to save screenshots.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import { createApp } from '../../apps/api/src/app.mjs';
import { createDashboardServer } from '../../apps/dashboard/server.mjs';
import { loadConfig } from '../../packages/config/src/index.mjs';
import { totp } from '../../packages/security/src/index.mjs';

let playwright = null;
try { playwright = await import(process.env.PLAYWRIGHT_PATH ?? 'playwright'); } catch { /* not installed */ }

const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const PASSWORD = 'correct-horse-battery-staple';

test('dashboard: sign up, workspace, two-step gate, team, settings, audit, sign out and back in', { skip: !playwright && 'Playwright is not installed', timeout: 120_000 }, async () => {
  const dashPort = await freePort();
  const origin = `http://127.0.0.1:${dashPort}`;
  const config = loadConfig({ APP_ENV: 'test', PASSWORD_SCRYPT_N: '1024', REGISTRATION_MODE: 'bootstrap', PUBLIC_URL: origin, DASHBOARD_PORT: String(dashPort), RATE_LIMIT_AUTH_PER_MINUTE: '1000' });
  const app = await createApp(config);
  const { port: apiPort } = await app.listen(0);
  const dashboard = createDashboardServer({ apiBaseUrl: `http://127.0.0.1:${apiPort}` });
  await new Promise((resolve) => dashboard.listen(dashPort, '127.0.0.1', resolve));
  const chromium = (playwright.chromium ?? playwright.default.chromium);
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, colorScheme: 'light' });
  const page = await context.newPage();
  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  const dir = process.env.CAPTURE_DIR;
  if (dir) fs.mkdirSync(dir, { recursive: true });
  const shot = async (name) => { if (dir) { await page.waitForTimeout(500); await page.screenshot({ path: `${dir}/${name}.png` }); } }; // wait for entrance animations
  const body = () => page.locator('body');

  try {
    // 1. First visit: sign-in page with the bootstrap link
    await page.goto(`${origin}/`);
    await page.getByRole('heading', { name: 'Welcome back' }).waitFor();
    await shot('01-sign-in');
    await page.getByRole('link', { name: 'Create the administrator account' }).click();
    await page.getByRole('heading', { name: 'Set up your platform' }).waitFor();

    // weak password is refused with a field message
    await page.getByLabel('Full name').fill('Rahim Uddin');
    await page.getByLabel('Work email').fill('rahim@acme.example');
    await page.getByLabel('Password').fill('short');
    await page.getByRole('button', { name: 'Create administrator account' }).click();
    await page.getByText('must be at least 12 characters').waitFor();
    await shot('02-register-error');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create administrator account' }).click();

    // 2. Workspace creation
    await page.getByRole('heading', { name: 'Create your workspace' }).waitFor();
    await shot('03-create-workspace');
    await page.getByLabel('Business name').fill('Acme Store');
    await page.getByRole('button', { name: 'Create workspace' }).click();

    // 3. Two-step gate for a privileged role
    await page.getByRole('heading', { name: 'Turn on two-step verification' }).waitFor();
    await page.locator('.secret-box').waitFor();
    const secret = (await page.locator('.secret-box').innerText()).replace(/\s+/g, '');
    assert.match(secret, /^[A-Z2-7]{32}$/);
    await shot('04-two-step-key');
    await page.getByRole('button', { name: 'I have added the key' }).click();
    await page.getByLabel('Six-digit code').fill('000000');
    await page.getByRole('button', { name: 'Verify and enable' }).click();
    await page.getByText(/code is incorrect or expired/i).waitFor();
    await page.getByLabel('Six-digit code').fill(totp(secret, Date.now()));
    await page.getByRole('button', { name: 'Verify and enable' }).click();
    await page.getByText('Save these recovery codes now.').waitFor();
    assert.equal(await page.locator('.codes span').count(), 10);
    await shot('05-recovery-codes');
    await page.getByRole('button', { name: 'I have saved these codes' }).click();

    // 4. Overview
    await page.getByRole('heading', { name: 'Welcome, Rahim' }).waitFor();
    await page.getByText('All systems operational').first().waitFor();
    assert.equal(await page.getByRole('navigation', { name: 'Main' }).getByRole('link').count(), 14);
    await shot('06-overview');

    // 5. Team and roles
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Team and Roles/ }).click();
    await page.getByRole('heading', { name: 'Team and Roles' }).waitFor();
    await page.locator('#main').getByText('rahim@acme.example').waitFor();
    await shot('07-team');
    await page.getByRole('button', { name: 'Add member' }).click();
    await page.getByLabel('Email of an existing account').fill('nobody@acme.example');
    await page.getByRole('dialog').getByRole('button', { name: 'Add member' }).click();
    await page.getByText(/No active account exists/).waitFor();
    await shot('08-add-member-error');
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: 'Roles and permissions' }).click();
    await page.getByRole('heading', { name: 'Permission matrix' }).waitFor();
    await shot('09-roles');

    // 6. Settings: workspace, security, audit
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click();
    await page.getByLabel('Business name').waitFor();
    await page.getByLabel('Business name').fill('Acme Store BD');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.getByText('Workspace updated').waitFor();
    await shot('10-settings');
    await page.getByRole('tab', { name: 'Security' }).click();
    await page.getByRole('heading', { name: 'Signed-in devices' }).waitFor();
    await page.getByText('This device').waitFor();
    await shot('11-security');
    await page.getByRole('tab', { name: 'Audit log' }).click();
    await page.getByText('business.created').waitFor();
    await page.getByRole('button', { name: 'Verify integrity' }).click();
    await page.getByText('Audit log verified.').waitFor();
    await shot('12-audit');

    // 7. Workflows is a real page since Phase 5: an empty workspace offers templates and a blank canvas
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /^Workflows/ }).click();
    await page.getByText('No workflows yet').first().waitFor();
    await page.getByRole('button', { name: 'New workflow' }).first().click();
    await page.getByText('Order confirmation').first().waitFor();
    await page.keyboard.press('Escape');
    await shot('13-workflows');

    // 8. Platform administration for the first account
    await page.locator('[aria-label="Account menu"]').click();
    await page.getByRole('menuitem', { name: 'Platform administration' }).click();
    await page.getByRole('heading', { name: 'Platform administration' }).waitFor();
    await page.getByText('Platform administrator').first().waitFor();
    await shot('14-platform');

    // 9. Dark mode and mobile layout
    await page.getByRole('button', { name: 'Toggle dark mode' }).click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Overview' }).click();
    await page.getByRole('heading', { name: 'Welcome, Rahim' }).waitFor();
    await shot('15-overview-dark');
    await page.setViewportSize({ width: 390, height: 800 });
    await page.getByRole('button', { name: 'Open menu' }).click();
    await page.waitForTimeout(400);
    await shot('16-mobile-menu');
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Overview' }).click();
    await page.setViewportSize({ width: 1360, height: 860 });

    // 10. Sign out, then sign in again with the second factor
    await page.locator('[aria-label="Account menu"]').click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await page.getByRole('heading', { name: 'Welcome back' }).waitFor();
    await page.getByLabel('Email').fill('rahim@acme.example');
    await page.getByLabel('Password').fill('wrong-password-123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByText('The email or password is incorrect.').waitFor();
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('heading', { name: 'Two-step verification' }).waitFor();
    await shot('17-verify');
    await page.getByLabel('Six-digit code').fill(totp(secret, Date.now() + 30_000));
    await page.getByRole('button', { name: 'Verify' }).click();
    await page.getByRole('heading', { name: 'Welcome, Rahim' }).waitFor();

    // The page never relied on inline scripts or styles: the strict CSP produced no violations or errors.
    assert.deepEqual(problems.filter((p) => !/401|403|404|422|429/.test(p)), []);
    const csp = await page.evaluate(() => fetch('/').then((r) => r.headers.get('content-security-policy')));
    assert.match(csp, /script-src 'self'/);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
  } finally {
    await browser.close();
    await new Promise((resolve) => dashboard.close(resolve));
    await app.close();
  }
});
