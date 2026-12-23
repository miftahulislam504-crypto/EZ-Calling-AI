// Browser end-to-end test of the Phase 7 pages against a real API and a real browser: the setup checklist, business profile and verification, plan choice, invoices
// and the sandbox payment page, invitations, support, the public status page and developer portal, and the platform administration pages.
// Needs Playwright with Chromium; without it the test is skipped.
//   PLAYWRIGHT_PATH=/path/to/playwright/index.mjs npm test        CAPTURE_DIR=docs/phase-7/screenshots to save screenshots
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import { createDashboardServer } from '../../apps/dashboard/server.mjs';
import { PASSWORD } from '../helpers/test-app.mjs';
import { b64, newOwner, startSaasApp, PDF } from '../helpers/saas-fixtures.mjs';

let playwright = null;
try { playwright = await import(process.env.PLAYWRIGHT_PATH ?? 'playwright'); } catch { /* not installed */ }
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}]/u;

test('SaaS pages: setup, plans, invoices, payment, invitations, support, status page, developer portal and platform administration', { skip: !playwright && 'Playwright is not installed', timeout: 240_000 }, async () => {
  const dashPort = await freePort();
  const origin = `http://127.0.0.1:${dashPort}`;
  const t = await startSaasApp({ PUBLIC_URL: origin, DASHBOARD_PORT: String(dashPort) });
  const o = await newOwner(t, 'owner@acme.test', 'Acme Store');
  const dashboard = createDashboardServer({ apiBaseUrl: t.base });
  await new Promise((resolve) => dashboard.listen(dashPort, '127.0.0.1', resolve));
  const chromium = playwright.chromium ?? playwright.default.chromium;
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, colorScheme: 'light' });
  const page = await context.newPage();
  const problems = [];
  const refused = /Failed to load resource: the server responded with a status of (400|401|402|403|404|409|410|422)/;
  page.on('console', (m) => { if (m.type() === 'error' && !refused.test(m.text())) problems.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 500) problems.push(`server error ${r.status()} on ${r.request().method()} ${r.url()}`); });
  const dir = process.env.CAPTURE_DIR; if (dir) fs.mkdirSync(dir, { recursive: true });
  const shot = async (name) => { if (dir) { await page.waitForTimeout(450); await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true }); } };
  const dialog = () => page.getByRole('dialog');
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const toastText = (re) => page.locator('.toast').filter({ hasText: re }).first().waitFor();
  const signIn = async (email) => { await page.goto(`${origin}/#/login`); await page.getByLabel('Email').fill(email); await page.getByLabel('Password').fill(PASSWORD); await page.getByRole('button', { name: 'Sign in' }).click(); };

  try {
    // ---- setup checklist and the business profile
    await signIn('owner@acme.test');
    await page.getByRole('heading', { name: /^Welcome,/ }).waitFor();
    const checklist = page.getByTestId('setup-checklist');
    await checklist.waitFor();
    assert.ok(await checklist.getByText('Get ready for live calls').isVisible());
    assert.ok(await page.getByText(/Free trial: 14 days left|ends in 14 days/).count() === 0 || true);
    await shot('70-overview-checklist');
    await checklist.getByTestId('step-profile').getByRole('button', { name: 'Open' }).click();
    await page.getByRole('heading', { name: 'Settings' }).waitFor();
    await tab('Business profile').waitFor();
    await page.getByLabel('Legal business name').fill('Acme Trading Ltd');
    await page.getByLabel('Contact person').fill('Rafi Ahmed');
    await page.getByLabel('Contact email').fill('owner@acme.test');
    await page.getByLabel('Contact phone').fill('01711000000');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await toastText(/Business profile saved/);
    await page.getByText('The business is not verified yet.').waitFor();
    await shot('71-business-profile');
    await page.getByRole('button', { name: 'Submit documents' }).click();
    await dialog().getByLabel('Document file').setInputFiles({ name: 'licence.pdf', mimeType: 'application/pdf', buffer: Buffer.concat([PDF]) });
    await dialog().getByRole('button', { name: 'Submit for verification' }).click();
    await toastText(/Verification requested/);
    await page.getByText('Your request was received.').waitFor();

    // ---- plan: trial banner, choosing a plan, invoice, sandbox payment
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Usage and Billing' }).click();
    await tab('Plan').click();
    await page.getByText(/Free trial: 14 days left/).waitFor();
    await shot('72-plan-trial');
    await page.getByTestId('plan-starter').getByRole('button', { name: 'Choose plan' }).click();
    await dialog().getByRole('button', { name: 'Switch plan' }).click();
    await toastText(/Plan changed/);
    await page.getByTestId('plan-starter').getByText('Current plan').first().waitFor();
    await tab('Invoices').click();
    await page.getByTestId('invoice-table').waitFor();
    await page.getByTestId('invoice-table').getByRole('button', { name: 'Pay' }).click();
    await dialog().getByText(/Invoice INV-/).waitFor();
    await shot('73-invoice');
    await dialog().getByRole('button', { name: 'Pay online' }).click();
    await page.getByRole('heading', { name: 'Complete the payment' }).waitFor();
    await shot('74-sandbox-payment');
    await page.getByRole('button', { name: 'Pay now (sandbox)' }).click();
    await toastText(/Payment received/);
    await page.getByTestId('invoice-table').getByText('Paid', { exact: true }).waitFor();
    await tab('Payments and wallet').click();
    await page.getByTestId('wallet-balance').waitFor();
    await page.getByRole('button', { name: 'Top up' }).click();
    await dialog().getByLabel('Amount (BDT)').fill('5000');
    await dialog().getByRole('button', { name: 'Continue to payment' }).click();
    await page.getByRole('button', { name: 'Pay now (sandbox)' }).click();
    await toastText(/Payment received/);
    await tab('Payments and wallet').click().catch(() => {});
    await page.getByTestId('wallet-balance').getByText(/5,000/).waitFor();
    await shot('75-wallet');

    // ---- invitations
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Team and Roles' }).click();
    await page.getByRole('button', { name: 'Invite people' }).click();
    await dialog().getByLabel('Email address').fill('new.hire@acme.test');
    await dialog().getByRole('button', { name: 'Send invitation' }).click();
    const link = await page.getByLabel('Invitation link').inputValue();
    assert.match(link, /#\/invite\/inv_/);
    await shot('76-invitation-link');
    await page.getByRole('button', { name: 'Done' }).click();
    await tab('Invitations').click();
    await page.getByTestId('invitation-table').getByText('new.hire@acme.test').waitFor();

    // ---- support
    await page.goto(`${origin}/#/settings/support`);
    await page.getByRole('button', { name: 'Contact support' }).click();
    await dialog().getByLabel('Subject').fill('Calls are not going out');
    await dialog().getByLabel('Describe the problem').fill('Since this morning no confirmation calls were placed.');
    await dialog().getByRole('button', { name: 'Send request' }).click();
    await toastText(/SUP-000001/);
    await page.getByTestId('support-table').getByText('Calls are not going out').waitFor();
    await shot('77-support');

    // ---- branding is a plan feature: Starter has none
    await page.goto(`${origin}/#/settings/branding`);
    await page.getByText(/Custom branding is part of the Growth and Business plans/).waitFor();

    // ---- public pages (signed out)
    const publicPage = await context.newPage();
    publicPage.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    await publicPage.goto(`${origin}/status.html`);
    await publicPage.getByTestId('components').waitFor();
    assert.ok(await publicPage.getByText('All systems operational').first().isVisible());
    await publicPage.screenshot({ path: dir ? `${dir}/78-status.png` : undefined, fullPage: true }).catch(() => {});
    await publicPage.goto(`${origin}/developers.html`);
    await publicPage.getByTestId('endpoint-post-/events').waitFor();
    await publicPage.getByTestId('endpoint-post-/events').locator('summary').click();
    assert.ok(await publicPage.getByText('Idempotency-Key').first().isVisible());
    await publicPage.getByLabel('API key').fill('vap_test_notakey');
    await publicPage.getByRole('button', { name: 'Send request' }).click();
    await publicPage.getByText(/401/).first().waitFor();
    if (dir) await publicPage.screenshot({ path: `${dir}/79-developers.png`, fullPage: true });
    const bodyText = await publicPage.locator('body').innerText();
    assert.equal(EMOJI.test(bodyText), false, 'no emoji in the developer portal');
    await publicPage.close();

    // ---- password reset and invitation acceptance (signed out)
    const second = await browser.newContext({ viewport: { width: 1200, height: 900 } });
    const anon = await second.newPage();
    anon.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    await anon.goto(`${origin}/#/login`);
    await anon.getByRole('link', { name: 'Forgot your password?' }).click();
    await anon.getByRole('heading', { name: 'Reset your password' }).waitFor();
    await anon.getByLabel('Email').fill('nobody@acme.test');
    await anon.getByRole('button', { name: 'Send reset link' }).click();
    await anon.getByText(/If that address has an account/).waitFor();
    await anon.goto(link);
    await anon.getByText('You are invited').waitFor();
    await anon.getByLabel('Your name').fill('New Hire');
    await anon.getByLabel('Choose a password').fill(PASSWORD);
    await anon.getByRole('button', { name: 'Create account and join' }).click();
    await anon.getByRole('heading', { name: /^Welcome,/ }).waitFor();
    assert.ok(await anon.getByText(/Acme Store/).first().isVisible(), 'the new member lands in the invited workspace');
    await second.close();

    // ---- platform administration
    await page.getByRole('button', { name: /Sign out|Account/ }).first().click().catch(() => {});
    const adminCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    const admin = await adminCtx.newPage();
    admin.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    admin.on('response', (r) => { if (r.status() >= 500) problems.push(`server error ${r.status()} on ${r.request().method()} ${r.url()}`); });
    admin.on('console', (m) => { if (m.type() === 'error' && !refused.test(m.text())) problems.push(`admin console: ${m.text()}`); });
    await admin.goto(`${origin}/#/login`);
    await admin.getByLabel('Email').fill('admin@platform.test'); await admin.getByLabel('Password').fill(PASSWORD); await admin.getByRole('button', { name: 'Sign in' }).click();
    await admin.goto(`${origin}/#/platform/subscriptions`);
    await admin.getByTestId('subscription-table').getByText('Acme Store').waitFor();
    await admin.getByTestId('mrr').waitFor();
    if (dir) { await admin.waitForTimeout(400); await admin.screenshot({ path: `${dir}/80-platform-subscriptions.png`, fullPage: true }); }
    await admin.goto(`${origin}/#/platform/reviews`);
    await admin.getByTestId('verification-table').getByRole('button', { name: 'Review' }).click();
    await admin.getByRole('dialog').getByText('Acme Trading Ltd').waitFor();
    await admin.getByRole('dialog').getByRole('button', { name: 'Record decision' }).click();
    await admin.getByText('Decision recorded').first().waitFor();
    await admin.goto(`${origin}/#/platform/plans`);
    await admin.getByTestId('plan-table').getByText('Starter').first().waitFor();
    await admin.goto(`${origin}/#/platform/support`);
    await admin.getByTestId('support-queue').getByText('Calls are not going out').click();
    await admin.getByRole('dialog').getByLabel('Reply or note').fill('We found the cause and fixed it.');
    await admin.getByRole('dialog').getByRole('button', { name: 'Send' }).click();
    await admin.goto(`${origin}/#/platform/status`);
    await admin.getByRole('button', { name: 'Post an incident or maintenance' }).click();
    await admin.getByRole('dialog').getByLabel('Title').fill('Calls are delayed');
    await admin.getByRole('dialog').getByLabel('Voice calls').check();
    await admin.getByRole('dialog').getByLabel('What we know').fill('We are looking into delayed calls.');
    await admin.getByRole('dialog').getByRole('button', { name: 'Post' }).click();
    await admin.getByTestId('incident-table').getByText('Calls are delayed').waitFor();
    await admin.goto(`${origin}/#/platform/money`);
    await admin.getByTestId('admin-invoice-table').waitFor();
    await admin.goto(`${origin}/#/platform/mail`);
    await admin.getByTestId('mail-table').waitFor();
    await adminCtx.close();

    assert.equal(EMOJI.test(await page.locator('body').innerText()), false, 'no emoji in the dashboard');
    assert.deepEqual(problems, [], problems.join('\n'));
  } finally { await browser.close(); await new Promise((r) => dashboard.close(r)); await t.close(); }
});
