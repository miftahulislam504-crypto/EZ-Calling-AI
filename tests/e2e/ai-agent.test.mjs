// Browser end-to-end test of the Phase 6 pages against a real API and a real browser: the AI assistant tabs of Voice Studio (settings and versions, the
// release gate for live calls, approved knowledge, conversations with their tool calls and words, evaluation, usage, the voice preview) and the AI box in
// the workflow builder. Needs Playwright with Chromium; without it the test is skipped.
//   PLAYWRIGHT_PATH=/path/to/playwright/index.mjs npm test        CAPTURE_DIR=docs/phase-6/screenshots to save screenshots
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import { createDashboardServer } from '../../apps/dashboard/server.mjs';
import { PASSWORD } from '../helpers/test-app.mjs';
import { ORDER_TAIL, setupAi, startVoiceApp } from '../helpers/ai-fixtures.mjs';

let playwright = null;
try { playwright = await import(process.env.PLAYWRIGHT_PATH ?? 'playwright'); } catch { /* not installed */ }
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}]/u;

test('AI assistant pages: settings, release gate, knowledge, conversations, evaluation, usage, voice preview, workflow box', { skip: !playwright && 'Playwright is not installed', timeout: 240_000 }, async () => {
  const dashPort = await freePort();
  const origin = `http://127.0.0.1:${dashPort}`;
  const t = await startVoiceApp({ PUBLIC_URL: origin, DASHBOARD_PORT: String(dashPort) });
  const a = await setupAi(t);
  // two conversations to look at: one answered, one handed over
  await a.article('রিটার্ন পলিসি', 'পণ্য হাতে পাওয়ার সাত দিনের মধ্যে অক্ষত অবস্থায় ফেরত দেওয়া যাবে।', { keywords: ['ফেরত', 'রিটার্ন'] });
  await a.run(['আমার অর্ডার কোথায়', ORDER_TAIL[1], 'না, আর কিছু জানার নেই, ধন্যবাদ']);
  await a.run(['আমি একজন প্রতিনিধির সাথে কথা বলতে চাই'], { phoneDigit: 2 });

  const dashboard = createDashboardServer({ apiBaseUrl: t.base });
  await new Promise((resolve) => dashboard.listen(dashPort, '127.0.0.1', resolve));
  const chromium = playwright.chromium ?? playwright.default.chromium;
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, colorScheme: 'light' });
  const page = await context.newPage();
  const problems = [];
  // This test makes the server refuse things on purpose (a bad value, English knowledge, the sandbox model for live calls), and the browser logs each refusal.
  // Those 401, 409 and 422 lines are expected; any other console error is a defect.
  const refused = /Failed to load resource: the server responded with a status of (401|409|422)/;
  page.on('console', (m) => { if (m.type() === 'error' && !refused.test(m.text())) problems.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  const dir = process.env.CAPTURE_DIR; if (dir) fs.mkdirSync(dir, { recursive: true });
  const shot = async (name) => { if (dir) { await page.waitForTimeout(450); await page.screenshot({ path: `${dir}/${name}.png` }); } };
  const dialog = () => page.getByRole('dialog');
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const toastText = (re) => page.locator('.toast').filter({ hasText: re }).first().waitFor();

  try {
    await page.goto(`${origin}/#/login`);
    await page.getByLabel('Email').fill(a.owner.email ?? 'owner@acme.test');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('heading', { name: /^Welcome,/ }).waitFor();
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Voice Studio' }).click();
    await page.getByRole('heading', { name: 'Voice Studio' }).waitFor();

    // ---- assistant: state, sandbox warning, configuration versions
    await tab('AI assistant').click();
    await page.getByTestId('ai-status').waitFor();
    assert.ok(await page.getByTestId('ai-status').getByText('On', { exact: true }).isVisible());
    assert.ok(await page.getByText('Sandbox models.').isVisible(), 'the sandbox stand-ins are called what they are');
    assert.ok(await page.getByText('Exactly these six tools and nothing else.').isVisible());
    await shot('60-ai-assistant');
    const turns = page.getByLabel('Most customer turns');
    await turns.fill('6');
    await page.getByLabel('What changed (optional)').fill('shorter conversations');
    await page.getByRole('button', { name: 'Save as a new version' }).click();
    await toastText(/Saved as version 2/);
    await page.getByTestId('ai-config').waitFor();
    assert.equal(await page.getByLabel('Most customer turns').inputValue(), '6');
    assert.ok(await page.getByRole('cell', { name: 'shorter conversations' }).isVisible(), 'the version note is listed');
    await page.getByLabel('Most customer turns').fill('1');
    await page.getByRole('button', { name: 'Save as a new version' }).click();
    await page.getByText(/maxTurns/).first().waitFor();

    // ---- live environment: the gate
    await page.getByLabel('Environment').selectOption('live');
    await page.getByText('Release gate for live calls').waitFor();
    assert.ok(await page.getByText('No evaluation has been run.').isVisible());
    await page.getByRole('button', { name: 'Switch on for live calls' }).click();
    await dialog().getByRole('button', { name: 'Switch on' }).click();
    await dialog().getByText(/Confirm that callers are told/).waitFor();
    await dialog().locator('input[type=checkbox]').nth(0).check(); await dialog().locator('input[type=checkbox]').nth(1).check();
    await dialog().getByRole('button', { name: 'Switch on' }).click();
    await dialog().getByText(/sandbox/i).waitFor();
    await shot('61-ai-live-gate');
    await dialog().getByRole('button', { name: 'Cancel' }).click();
    await page.getByLabel('Environment').selectOption('test');

    // ---- knowledge
    await tab('Knowledge').click();
    await page.getByText('Approved knowledge').waitFor();
    assert.ok(await page.getByText('1 approved').isVisible());
    await page.getByLabel('Ask a question').fill('ফেরত দেওয়া যায় কি');
    await page.getByRole('button', { name: 'Find an answer' }).click();
    await page.getByText(/সাত দিনের মধ্যে অক্ষত অবস্থায় ফেরত দেওয়া যাবে/).first().waitFor();
    await page.getByLabel('Ask a question').fill('আজকের আবহাওয়া কেমন');
    await page.getByRole('button', { name: 'Find an answer' }).click();
    await page.getByText('No approved article answers this.').waitFor();
    await page.getByRole('button', { name: 'New article' }).click();
    await dialog().getByLabel('Title').fill('Delivery charge');
    await dialog().getByLabel('Answer, in Bangla').fill('Delivery inside Dhaka costs sixty taka.');
    await dialog().getByRole('button', { name: 'Save as draft' }).click();
    await dialog().getByText(/Write the article in Bangla/).waitFor();
    await dialog().getByLabel('Title').fill('ডেলিভারি চার্জ');
    await dialog().getByLabel('Answer, in Bangla').fill('ঢাকার ভেতরে ডেলিভারি চার্জ ষাট টাকা।');
    await dialog().getByRole('button', { name: 'Save as draft' }).click();
    await toastText(/Saved as a draft/);
    const row = page.locator('tr', { hasText: 'ডেলিভারি চার্জ' });
    await row.getByText('Draft').waitFor();
    await row.getByRole('button', { name: 'Approve' }).click();
    await row.getByText('Approved').waitFor();
    await shot('62-ai-knowledge');

    // ---- conversations
    await tab('AI conversations').click();
    await page.getByText('AI conversations').first().waitFor();
    await page.locator('tr.clickable').first().waitFor();
    assert.equal(await page.locator('tr.clickable').count(), 2);
    await page.getByLabel('Outcome').selectOption('handoff');
    await page.waitForFunction(() => document.querySelectorAll('tr.clickable').length === 1);
    await page.getByLabel('Outcome').selectOption('');
    await page.waitForFunction(() => document.querySelectorAll('tr.clickable').length === 2);
    await page.locator('tr.clickable', { hasText: 'Completed' }).click();
    await dialog().getByText('Tool calls').waitFor();
    assert.ok(await dialog().getByText('get_delivery_status').isVisible());
    await dialog().getByRole('button', { name: 'Show the words' }).click();
    await dialog().getByTestId('transcript').getByText('আমার অর্ডার কোথায়').waitFor();
    assert.ok(await dialog().getByText(/স্বয়ংক্রিয় এআই সহকারী/).first().isVisible(), 'the assistant introduced itself as automated');
    await shot('63-ai-conversation');
    await dialog().getByLabel('Score').selectOption('5');
    await dialog().getByRole('button', { name: 'Save review' }).click();
    await toastText(/Review saved/);
    await dialog().getByRole('button', { name: 'Close' }).click();

    // ---- quality, usage and the voice preview
    await tab('AI quality').click();
    await page.getByTestId('ai-evaluation').waitFor();
    assert.ok(await page.getByText('This is the sandbox model.').isVisible());
    await page.getByRole('button', { name: 'Run evaluation' }).click();
    await page.getByText('Passed', { exact: true }).first().waitFor();
    await page.getByRole('cell', { name: 'Intent accuracy' }).first().waitFor();
    assert.ok(await page.getByRole('cell', { name: 'Fail' }).count() === 0, 'every check passed');
    await page.getByTestId('ai-live-quality').getByText('Task completion').waitFor();
    await page.getByTestId('ai-usage').getByText('Per resolved conversation').waitFor();
    await shot('64-ai-quality');
    await page.getByRole('button', { name: 'Generate preview' }).click();
    await page.locator('audio[aria-label="Voice preview"]').waitFor({ state: 'attached' });
    await page.getByText('Newly generated').waitFor();
    await page.getByRole('button', { name: 'Generate preview' }).click();
    await page.getByText('From the cache').waitFor();

    // ---- the AI box in the workflow builder
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Workflows' }).click();
    await page.getByRole('heading', { name: 'Workflows' }).first().waitFor();
    await page.getByText('AI confirmation').first().click();
    await page.getByText('AI assistant: order, delivery, payment, policies').first().waitFor();
    assert.ok(await page.getByText('Answer questions').first().isVisible());
    await shot('65-ai-workflow-box');

    // ---- the whole session: no emoji anywhere, no errors in the console
    const text = await page.evaluate(() => document.body.innerText);
    assert.ok(!EMOJI.test(text), 'no emoji in the interface');
    assert.deepEqual(problems, []);
  } finally { await browser.close(); await new Promise((r) => dashboard.close(r)); await t.close(); }
});
