// Browser end-to-end test of the Phase 5 pages against a real API and a real browser: the New workflow dialog with the template library,
// the builder (keyboard connections, undo, checks, simulate, versions), a second person editing the same draft, runs, segments,
// message templates, tickets, analytics, the notification bell and notification settings. Needs Playwright with Chromium; without it the test is skipped.
//   PLAYWRIGHT_PATH=/path/to/playwright/index.mjs npm test        CAPTURE_DIR=docs/phase-5/screenshots to save screenshots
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
const until = async (fn, what, ms = 12000) => { const stop = Date.now() + ms; while (Date.now() < stop) { if (await fn()) return; await new Promise((r) => setTimeout(r, 80)); } throw new Error(`Timed out waiting for ${what}`); };
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}]/u;

test('workflow pages: templates, builder, keyboard connections, two people on one draft, runs, segments, messages, tickets, analytics, notifications', { skip: !playwright && 'Playwright is not installed', timeout: 280_000 }, async () => {
  const dashPort = await freePort();
  const origin = `http://127.0.0.1:${dashPort}`;
  const t = await startTestApp({ manualClock: false, env: { ...voiceEnv, PUBLIC_URL: origin, DASHBOARD_PORT: String(dashPort), CALL_SCHEDULER_INTERVAL_MS: '250' } });
  const w = await setupWorkflows(t, { environment: 'test' });
  const base = `/businesses/${w.businessId}`;
  const api = w.owner.client;

  // ---- seed: a second person, a small workflow with a finished run, two tickets and a message template
  const second = t.client(); await second.register('mina@example.com', 'Mina Rahman');
  assert.equal((await api.post(`${base}/members`, { email: 'mina@example.com', role: 'campaign_manager' })).status, 201);
  const catalog = (await api.get(`${base}/workflow-catalog`)).json;
  const ownerRole = catalog.roles.find((r) => /owner/.test(r.id ?? r)) ?? catalog.roles[0];
  const ownerRoleId = ownerRole.id ?? ownerRole;
  const follow = await w.create('order_confirmation', {
    name: 'Manual follow-up',
    mutate: (d) => {
      d.nodes = [
        { id: 'start', type: 'trigger', label: 'Start', config: { trigger: 'manual' }, position: { x: 40, y: 40 } },
        { id: 'notice', type: 'notify_staff', label: 'Tell the team', config: { title: 'Follow-up started', body: 'A manual follow-up run has started.', severity: 'info', roles: [ownerRoleId] }, position: { x: 330, y: 40 } },
        { id: 'ticket', type: 'create_ticket', label: 'Open a ticket', config: { title: 'Call the customer back', priority: 'high' }, position: { x: 620, y: 40 } },
        { id: 'finish', type: 'end', label: 'Done', config: { outcome: 'follow_up_done' }, position: { x: 910, y: 40 } },
      ];
      d.edges = [{ from: 'start', handle: 'next', to: 'notice' }, { from: 'notice', handle: 'next', to: 'ticket' }, { from: 'ticket', handle: 'next', to: 'finish' }];
    },
  });
  const started = await api.post(`${base}/workflows/${follow.id}/runs`, { contact: { name: 'Karim Hossain', phone: '+8801712345678' } });
  assert.equal(started.status, 202, started.text);
  await until(() => w.runs().some((r) => r.status === 'COMPLETED'), 'the seeded run to finish');
  await t.app.core.db.transaction(async () => {
    t.services.tickets.create({ businessId: w.businessId, environment: 'test', title: 'Parcel arrived damaged', description: 'Customer sent a photo to the shop.', priority: 'urgent', source: 'manual' });
  });

  const dashboard = createDashboardServer({ apiBaseUrl: t.base });
  await new Promise((resolve) => dashboard.listen(dashPort, '127.0.0.1', resolve));
  const chromium = playwright.chromium ?? playwright.default.chromium;
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, colorScheme: 'light' });
  const page = await context.newPage();
  const problems = [];
  const watch = (p, who) => { p.on('console', (m) => { if (m.type() === 'error') problems.push(`${who} console: ${m.text()}`); }); p.on('pageerror', (e) => problems.push(`${who} pageerror: ${e.message}`)); };
  watch(page, 'owner');
  const dir = process.env.CAPTURE_DIR;
  if (dir) fs.mkdirSync(dir, { recursive: true });
  const shot = async (name, p = page) => { if (dir) { await p.waitForTimeout(450); await p.screenshot({ path: `${dir}/${name}.png` }); } };
  const nav = (name) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name });
  const dialog = () => page.getByRole('dialog');
  const signIn = async (p, email) => {
    await p.goto(`${origin}/#/login`);
    await p.getByLabel('Email').fill(email);
    await p.getByLabel('Password').fill(PASSWORD);
    await p.getByRole('button', { name: 'Sign in' }).click();
    await p.getByRole('heading', { name: /^Welcome,/ }).waitFor();
  };
  const savedDraft = async (id) => (await api.get(`${base}/workflows/${id}`)).json;

  try {
    await signIn(page, w.owner.email ?? 'owner@acme.test');

    // 1. The New workflow dialog lists a blank canvas and one template for each of the ten use cases
    await nav(/^Workflows/).click();
    await page.getByRole('heading', { name: 'Workflows', level: 1 }).waitFor();
    await page.getByTestId('workflow-Manual follow-up').waitFor();
    await shot('50-workflow-list');
    await page.getByRole('button', { name: 'New workflow' }).first().click();
    await dialog().getByText('Blank workflow').waitFor();
    assert.equal(await dialog().locator('.tpl-card').count(), 12, 'blank plus ten use cases plus the AI assistant template');
    for (const name of ['Order confirmation', 'Payment reminder', 'Payment acknowledgement', 'Delivery confirmation', 'Delivery feedback survey', 'Appointment reminder', 'Booking confirmation', 'Service follow-up', 'Abandoned checkout reminder', 'Customer callback']) {
      await dialog().locator('.tpl-card', { hasText: name }).first().waitFor();
    }
    await dialog().locator('.tpl-card', { hasText: 'Abandoned checkout reminder' }).click();
    assert.equal(await dialog().getByLabel('Name').inputValue(), 'Abandoned checkout reminder');
    await dialog().locator('.tpl-card', { hasText: 'Promotional' }).first().waitFor();
    await shot('51-new-workflow-dialog');
    await dialog().locator('.tpl-card', { hasText: 'Appointment reminder' }).click();
    await dialog().getByRole('button', { name: 'Create', exact: true }).click();
    await page.getByRole('group', { name: /Place a call|Place call|Call the customer/ }).first().waitFor({ timeout: 8000 }).catch(() => {});
    await page.locator('.wfb-node').first().waitFor();
    assert.ok((await page.locator('.wfb-node').count()) >= 4, 'the template opens on the canvas with its boxes');
    await shot('52-builder-template');

    // 2. Builder: checks, simulate and versions panels open and answer
    // the priority of this workflow's calls is a setting of the workflow, saved with the draft
    const templateId = page.url().split('/').pop();
    await page.getByLabel('Call priority').selectOption('high');
    await until(async () => (await savedDraft(templateId)).definition.settings?.callPriority === 'high', 'the call priority to be saved');
    await page.getByRole('button', { name: 'Run checks' }).click();
    await page.getByRole('tab', { name: /Checks/ }).waitFor();
    await shot('53-builder-checks');
    await page.getByRole('button', { name: 'Simulate' }).click();
    await page.getByRole('tab', { name: /Simulate/ }).waitFor();
    await page.getByRole('tab', { name: /Versions/ }).click();
    await shot('54-builder-versions');

    // 3. Keyboard path: a blank workflow, an End box from the palette, and the trigger connected to it without a pointer
    await page.goto(`${origin}/#/workflows`);
    await page.getByRole('button', { name: 'New workflow' }).first().click();
    await dialog().getByLabel('Name').fill('Keyboard path');
    await dialog().getByRole('button', { name: 'Create', exact: true }).click();
    await page.locator('.wfb-node[data-type="trigger"]').waitFor();
    const keyboardId = page.url().split('/').pop();
    await page.locator('.pal-item', { hasText: 'End workflow' }).click();
    await page.locator('.wfb-node[data-type="end"]').waitFor();
    await page.locator('.wfb-node[data-type="trigger"]').focus();
    await page.keyboard.press('Tab');
    const focusedOut = await page.evaluate(() => document.activeElement?.getAttribute('data-out'));
    assert.equal(focusedOut, 'start|next', 'Tab moves from the box to its exit dot');
    await page.keyboard.press('Enter');
    const focusedExit = await page.evaluate(() => document.activeElement?.dataset?.exit);
    assert.equal(focusedExit, 'next', 'Enter on an exit dot puts focus on that exit\'s list in the panel');
    await page.keyboard.press('ArrowDown');
    await until(async () => (await savedDraft(keyboardId)).definition.edges.some((e) => e.from === 'start' && e.to.startsWith('end')), 'the keyboard connection to be saved');
    await page.locator('.save-state.ok').waitFor();
    await page.locator('.wfb-node[data-type="trigger"] .issue-dot').waitFor({ state: 'detached', timeout: 5000 }); // the old red mark is gone after the save
    assert.equal(await page.locator('.insp-issues:visible').count(), 0, 'the panel no longer shows the old problem');
    await shot('55-keyboard-connection');
    // and removed again with the keyboard: choose the empty entry in the same list
    await page.locator('.wfb-node[data-type="trigger"]').click();
    await page.locator('select[data-exit="next"]').focus();
    await page.keyboard.press('ArrowUp');
    await until(async () => (await savedDraft(keyboardId)).definition.edges.length === 0, 'the connection to be removed');
    await page.keyboard.press('ArrowDown');
    await until(async () => (await savedDraft(keyboardId)).definition.edges.length === 1, 'the connection to be restored');

    // 4. Two people on the same draft: the second save is refused, and a reload shows the first person's work
    const mina = await browser.newContext({ viewport: { width: 1360, height: 900 }, colorScheme: 'light' });
    const page2 = await mina.newPage(); watch(page2, 'manager');
    await signIn(page2, 'mina@example.com');
    await page2.goto(`${origin}/#/workflows/edit/${keyboardId}`);
    await page2.locator('.wfb-node[data-type="trigger"]').waitFor();
    await page.locator('.pal-item', { hasText: 'Wait' }).first().click();
    await until(async () => (await savedDraft(keyboardId)).definition.nodes.some((n) => n.type === 'wait'), 'the first person\'s box to be saved');
    await page2.locator('.pal-item', { hasText: 'Create support ticket' }).click();
    await page2.locator('.save-state.bad').waitFor({ timeout: 8000 });
    assert.match(await page2.locator('.save-state').innerText(), /out of date/);
    await page2.getByText('Someone else saved this workflow').waitFor();
    await shot('56-two-people-conflict', page2);
    const afterConflict = await savedDraft(keyboardId);
    assert.ok(afterConflict.definition.nodes.some((n) => n.type === 'wait'), 'the first person\'s work stays');
    assert.ok(!afterConflict.definition.nodes.some((n) => n.type === 'create_ticket'), 'the refused change was not written');
    await page2.reload();
    await page2.locator('.wfb-node[data-type="wait"]').waitFor();
    await page2.locator('.pal-item', { hasText: 'Create support ticket' }).click();
    await until(async () => (await savedDraft(keyboardId)).definition.nodes.some((n) => n.type === 'create_ticket'), 'the second person\'s box after reloading');
    await mina.close();

    // 5. Runs list and one run, step by step
    await page.goto(`${origin}/#/workflows/runs`);
    await page.getByRole('row', { name: /Manual follow-up/ }).waitFor();
    await shot('57-runs');
    await page.getByRole('row', { name: /Manual follow-up/ }).click();
    await page.getByRole('heading', { name: 'Steps' }).waitFor();
    await page.getByText('Open a ticket').first().waitFor();
    assert.equal(await page.getByRole('button', { name: 'Stop this run' }).count(), 0, 'a finished run cannot be stopped');
    await shot('58-run-detail');

    // 6. Segments: preview, save, edit, delete
    await page.goto(`${origin}/#/workflows/segments`);
    await page.getByText('No segments yet').waitFor();
    await page.getByRole('button', { name: 'New segment' }).first().click();
    await dialog().getByLabel('Name').fill('Bangla speakers');
    await dialog().getByRole('button', { name: 'How many match?' }).click();
    await dialog().getByText(/customers? match today/).waitFor();
    await shot('59-segment-dialog');
    await dialog().getByRole('button', { name: 'Save' }).click();
    await page.getByText('Segment saved').waitFor();
    await page.getByRole('row', { name: /Bangla speakers/ }).waitFor();
    await shot('60-segments');
    await page.getByRole('row', { name: /Bangla speakers/ }).getByRole('button', { name: 'Delete' }).click();
    await page.getByRole('alertdialog').or(dialog()).getByRole('button', { name: 'Delete' }).click();
    await page.getByText('Segment deleted').waitFor();
    await page.getByText('No segments yet').waitFor();

    // 7. Message templates: write, approve, retire
    await page.goto(`${origin}/#/workflows/messages`);
    await page.getByText('No templates yet').waitFor();
    await page.getByRole('button', { name: 'New template' }).first().click();
    await dialog().getByLabel('Name').fill('Order on the way');
    await dialog().locator('textarea').fill('{customer_name}, আপনার অর্ডার {order_number} পথে আছে। - {business_name}');
    await dialog().getByRole('button', { name: 'Save' }).click();
    await page.getByRole('row', { name: /Order on the way/ }).waitFor();
    await page.getByRole('row', { name: /Order on the way/ }).getByRole('button', { name: 'Approve' }).click();
    await page.getByRole('row', { name: /Order on the way/ }).getByText('Approved').waitFor();
    await page.getByText('Nothing sent yet').waitFor();
    await shot('61-messages');
    await page.getByRole('row', { name: /Order on the way/ }).getByRole('button', { name: 'Retire' }).click();
    await page.getByRole('row', { name: /Order on the way/ }).getByText('Retired').waitFor();

    // 8. Tickets: the workflow's ticket and the manual one, details, start, resolve
    await page.goto(`${origin}/#/workflows/tickets`);
    await page.getByRole('row', { name: /Call the customer back/ }).waitFor();
    await page.getByRole('row', { name: /Parcel arrived damaged/ }).waitFor();
    await shot('62-tickets');
    await page.getByRole('row', { name: /Parcel arrived damaged/ }).getByRole('button', { name: 'Details' }).click();
    await dialog().getByText('Looking at a customer is recorded in the audit log.').waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('row', { name: /Parcel arrived damaged/ }).getByRole('button', { name: 'Start' }).click();
    await page.getByText('Ticket updated').first().waitFor();
    await page.getByRole('row', { name: /Parcel arrived damaged/ }).waitFor({ state: 'detached', timeout: 8000 }); // it left the Open list
    await page.getByLabel('Status').selectOption('in_progress');
    await page.getByRole('row', { name: /Parcel arrived damaged/ }).getByRole('button', { name: 'Resolve' }).click();
    await dialog().getByLabel('What was done').fill('Replacement parcel sent');
    await dialog().getByRole('button', { name: 'Resolve' }).click();
    await page.getByRole('row', { name: /Parcel arrived damaged/ }).waitFor({ state: 'detached', timeout: 8000 });
    await page.getByLabel('Status').selectOption('resolved');
    await page.getByRole('row', { name: /Parcel arrived damaged/ }).getByText('Resolved').waitFor();

    // 9. Analytics: totals, side by side, one workflow's funnel
    await page.goto(`${origin}/#/workflows/analytics`);
    await page.getByRole('heading', { name: 'Runs per day' }).waitFor();
    const filters = await page.locator('.row-wrap > select').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
    assert.ok(filters.length >= 2 && filters[0].width < 400 && Math.abs(filters[0].top - filters[1].top) < 4, 'filters sit side by side');
    await page.getByRole('row', { name: /Manual follow-up/ }).waitFor();
    await shot('63-analytics');
    await page.getByRole('row', { name: /Manual follow-up/ }).click();
    await dialog().getByText(/The funnel shows how many runs reached each box/).waitFor();
    await dialog().getByText('Open a ticket').first().waitFor();
    await shot('64-analytics-funnel');
    await page.keyboard.press('Escape');
    await page.getByLabel('Period').selectOption('7');
    await page.getByRole('row', { name: /Manual follow-up/ }).waitFor();

    // 10. The bell shows the workflow's notice, and Settings has the copy rules
    await page.goto(`${origin}/#/`);
    await page.getByRole('button', { name: /Notifications/ }).first().click();
    await page.getByText('Follow-up started').first().waitFor();
    await shot('65-bell');
    await page.keyboard.press('Escape');
    await page.goto(`${origin}/#/settings/notifications`);
    await page.getByRole('heading', { name: 'Inbox' }).waitFor();
    await page.getByLabel('Send a copy when a notice is at least').selectOption('critical');
    await page.getByLabel('Send copies by SMS').check();
    await page.getByLabel('SMS numbers').fill('+8801712345678');
    await shot('66-notification-settings');
    await page.getByRole('button', { name: 'Save' }).click();
    await page.getByText('Notification settings saved').waitFor();
    await page.getByText(/Saved numbers: /).first().waitFor();

    // 10b. The customer's timeline brings the workflow run and its ticket together
    await page.goto(`${origin}/#/customers`);
    await page.getByRole('row', { name: /Karim Hossain/ }).getByRole('button', { name: 'Open' }).click();
    await dialog().getByRole('heading', { name: 'Timeline' }).waitFor();
    const timeline = dialog().getByRole('list', { name: 'Everything that happened with this customer' });
    await timeline.getByText('Manual follow-up').waitFor();
    await timeline.getByText('Call the customer back').waitFor();
    await shot('68-customer-timeline');
    await page.keyboard.press('Escape');

    // 10c. The same priority can be set on a campaign
    const own = (await api.get(`${base}/campaigns`)).json.items.find((c) => c.environment === 'test' && c.kind !== 'workflow');
    await page.goto(`${origin}/#/campaigns`);
    await page.locator('[data-testid="campaign-test"]', { hasText: own.name }).first().getByRole('button', { name: 'Edit settings' }).click();
    await dialog().getByLabel('Call priority').selectOption('low');
    await dialog().getByRole('button', { name: 'Save settings' }).click();
    await page.getByText('Settings saved').waitFor();
    assert.equal((await api.get(`${base}/campaigns`)).json.items.find((c) => c.id === own.id).priority, 'low');

    // 11. Phone width: no sideways scrolling on the list, the tabs or the builder; no emoji; nothing failed in the browser
    await page.setViewportSize({ width: 390, height: 800 });
    for (const hash of ['workflows', 'workflows/runs', 'workflows/segments', 'workflows/messages', 'workflows/tickets', 'workflows/analytics', 'settings/notifications']) {
      await page.goto(`${origin}/#/${hash}`); await page.waitForTimeout(500);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `#/${hash} scrolls sideways by ${overflow}px at phone width`);
    }
    await shot('67-phone-workflows');
    await page.setViewportSize({ width: 1360, height: 900 });
    for (const hash of ['workflows', 'workflows/runs', 'workflows/segments', 'workflows/messages', 'workflows/tickets', 'workflows/analytics', `workflows/edit/${keyboardId}`, 'settings/notifications']) {
      await page.goto(`${origin}/#/${hash}`); await page.waitForTimeout(500);
      const text = await page.evaluate(() => document.body.innerText);
      assert.ok(!EMOJI.test(text), `emoji found on #/${hash}`);
    }
    assert.deepEqual(problems.filter((p) => !/Failed to load resource|status of 409/.test(p)), [], problems.join('\n'));
  } catch (e) {
    if (process.env.FAIL_SHOT) await page.screenshot({ path: process.env.FAIL_SHOT }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
    await new Promise((resolve) => dashboard.close(resolve));
    await t.close?.();
  }
});
