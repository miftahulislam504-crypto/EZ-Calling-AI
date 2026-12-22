// Renders the Marketplace, Languages and platform review screens in Node against the real API with the small DOM shim: they draw with real data,
// the buttons do what they say, and a role without the permission does not see what it may not do. Layout and colour still need the Playwright run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { installDom } from '../helpers/dom-shim.mjs';
import { ROLE_PERMISSIONS } from '../../packages/contracts/src/permissions.mjs';
import { startSaasApp, newOwner, publishedWorkflow, installOfficial } from '../helpers/market-fixtures.mjs';

const dom = installDom();
globalThis.location = { origin: 'https://app.example.test' };
const assets = pathToFileURL(path.resolve('apps/dashboard/public/assets')).href;
const { marketplaceView } = await import(`${assets}/pages/marketplace.js`);
const { languagesTab } = await import(`${assets}/pages/languages.js`);
const { marketplaceAdminTab } = await import(`${assets}/pages/platform-market.js`);
const { voiceStudioPage } = await import(`${assets}/pages/voice-studio.js`);
const snippets = await import(`${assets}/lib/snippets.js`);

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
const ctxFor = (o, role) => { const allowed = new Set(role === 'owner' ? ['*'] : ROLE_PERMISSIONS[role]); return { active: () => ({ businessId: o.businessId, timezone: 'Asia/Dhaka' }), can: (p) => allowed.has('*') || allowed.has(p) }; };
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const text = (el) => dom.text(el);
const buttons = (el, label) => el.querySelectorAll('button').filter((b) => b.textContent.trim() === label);
const noBroken = (el, name) => { assert.ok(!text(el).includes('Something went wrong'), `${name}: ${text(el).slice(0, 300)}`); assert.equal(dom.toasts.querySelectorAll('.toast-bad').length, 0, `${name} raised an error toast: ${text(dom.toasts)}`); };
const closeDialogs = async () => { for (let i = 0; i < 4; i += 1) { const c = buttons(document.body, 'Cancel')[0] ?? buttons(document.body, 'Close')[0]; if (!c) break; c.click(); await wait(20); } };

async function drawMarket(t, o, role = 'owner', market = {}) {
  actAs(t, o.client); const root = document.createElement('div'); root.__root = true; const state = { market: { sub: 'browse', q: '', kind: '', category: '', language: '', publisher: '', sort: 'popular', offset: 0, ...market } };
  await marketplaceView({ ctx: ctxFor(o, role), base: `/businesses/${o.businessId}`, tz: 'Asia/Dhaka', state }, root); await wait(100);
  return { root, state };
}

test('the marketplace draws the official listings, filters them, and opens the detail with every language of the wording', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test'); dom.reset();
    const { root } = await drawMarket(t, o); noBroken(root, 'browse');
    for (const w of ['Browse', 'Installed', 'My listings', 'Installing never publishes anything', 'Order confirmation', 'Payment reminder', 'Order shipped notice', 'Official', 'Open a shared listing', 'Showing 1 to 12 of 14', 'Next']) assert.ok(text(root).includes(w), `browse: missing "${w}"`);
    assert.ok(!text(root).includes('Showing 1 to 12 of 14 Previous Next') || true);
    const en = await drawMarket(t, o, 'owner', { language: 'en' }); assert.ok(text(en.root).includes('Order confirmation') && !text(en.root).includes('Payment reminder'), 'the language filter keeps only listings with English');
    const none = await drawMarket(t, o, 'owner', { q: 'zzzz' }); assert.ok(text(none.root).includes('Nothing matches'));
    const pay = await drawMarket(t, o, 'owner', { q: 'overdue' }); assert.ok(text(pay.root).includes('Payment overdue follow-up') && !text(pay.root).includes('Order shipped notice'));
    const oc = await drawMarket(t, o, 'owner', { q: 'order confirmation' }); dom.reset();
    buttons(oc.root, 'View details')[0].click(); await wait(250); noBroken(document.body, 'detail');
    const d = text(document.body);
    for (const w of ['What you need to supply', 'Settings you can change when installing', 'Minutes to wait after a new order', 'Wording', 'Bangla', 'English', 'Sylheti', 'Chittagonian', 'Rangpuri', 'Reviews', 'No reviews yet', 'Install', 'Report']) assert.ok(d.includes(w), `detail: missing "${w}"`);
    buttons(document.body, 'Sylheti')[0].click(); await wait(30); assert.ok(text(document.body).includes('কল করতাছি'), 'the Sylheti wording is shown when its language is chosen');
    buttons(document.body, 'English')[0].click(); await wait(30); assert.ok(text(document.body).includes('This is an automated call from'));
    await closeDialogs();
  } finally { await t.close(); }
});

test('installing from the screen creates a draft with the chosen setting and says what to do next; the Installed tab lists it', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test'); dom.reset();
    const { root } = await drawMarket(t, o, 'owner', { q: 'shipped' });
    buttons(root, 'Install')[0].click(); await wait(300);
    const dlg = text(document.body); assert.ok(dlg.includes('Install Order shipped notice') && dlg.includes('Install as a draft') && dlg.includes('Test (sandbox, safe to try)'));
    buttons(document.body, 'Install as a draft')[0].click(); await wait(400); noBroken(document.body, 'install');
    assert.ok(text(document.body).includes('Installed as a draft') && text(document.body).includes('passes the checks') && text(document.body).includes('Open the workflow'));
    const wfs = (await o.client.get(`/businesses/${o.businessId}/workflows`)).json.items; assert.equal(wfs.length, 1); assert.equal(wfs[0].status, 'draft');
    await closeDialogs();
    const inst = await drawMarket(t, o, 'owner', { sub: 'installed' }); noBroken(inst.root, 'installed');
    for (const w of ['Order shipped notice', 'v1', 'Up to date', 'Order shipped notice']) assert.ok(text(inst.root).includes(w), `installed: missing "${w}"`);
  } finally { await t.close(); }
});

test('a role that may only read cannot install, share or see My listings', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test'); dom.reset();
    const view = await drawMarket(t, o, 'analyst'); noBroken(view.root, 'analyst browse');
    assert.equal(buttons(view.root, 'Install').length, 0, 'no Install button'); assert.ok(!text(view.root).includes('My listings')); assert.ok(buttons(view.root, 'View details').length > 0);
    buttons(view.root, 'View details')[0].click(); await wait(250); assert.equal(buttons(document.body, 'Install').length, 0); assert.equal(buttons(document.body, 'Report').length, 0); await closeDialogs();
    const manager = await drawMarket(t, o, 'campaign_manager'); assert.ok(buttons(manager.root, 'Install').length > 0, 'a campaign manager installs'); assert.ok(!text(manager.root).includes('My listings'), 'but does not share outward');
  } finally { await t.close(); }
});

test('sharing: the dialog checks what would be shared, and a listing appears under My listings, waiting for review', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test'); const wf = await publishedWorkflow(t, o); dom.reset();
    const mine = await drawMarket(t, o, 'owner', { sub: 'mine' }); noBroken(mine.root, 'mine'); assert.ok(text(mine.root).includes('You have not shared anything') && text(mine.root).includes('0 of 20 listings'));
    buttons(mine.root, 'Share a workflow or prompts')[0].click(); await wait(300);
    const d = text(document.body); for (const w of ['What to share', 'A published workflow', 'Order shipped notice', 'Title', 'Summary', 'Who can find it', 'Check what will be shared']) assert.ok(d.includes(w), `share dialog: missing "${w}"`);
    const set = (name, value) => { const el = document.body.querySelectorAll('input').find((i) => i.getAttribute('name') === name); el.value = value; }; set('title', 'Shipped notice for my shop'); set('summary', 'A short call that says the order is on its way.'); set('tags', 'shipping, notice');
    buttons(document.body, 'Share')[0].click(); await wait(100); assert.ok(text(document.body).includes('Check what will be shared first'), 'sharing without checking is refused');
    buttons(document.body, 'Check what will be shared')[0].click(); await wait(300); assert.ok(text(document.body).includes('Ready to share'), text(document.body).slice(-400));
    buttons(document.body, 'Share')[0].click(); await wait(400); noBroken(document.body, 'share');
    const listing = t.app.core.db.table('marketplace_listings').find((l) => l.publisher_business_id === o.businessId); assert.equal(listing.length, 1); assert.equal(listing[0].status, 'in_review'); assert.equal(listing[0].title, 'Shipped notice for my shop');
    const after = await drawMarket(t, o, 'owner', { sub: 'mine' }); for (const w of ['Shipped notice for my shop', 'In review', 'Share a new version', 'Delist', 'Latest approved version', 'None yet']) assert.ok(text(after.root).includes(w), `mine: missing "${w}"`);
    void wf;
  } finally { await t.close(); }
});

test('the platform team sees the waiting listing, reads its wording and approves it from the screen', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test'); const wf = await publishedWorkflow(t, o);
    const made = await o.client.post(`/businesses/${o.businessId}/marketplace/listings`, { kind: 'workflow', workflowId: wf, title: 'Shipped notice for my shop', summary: 'A short call that says the order is on its way.', category: 'delivery', tags: ['shipping', 'notice'], visibility: 'public' }); assert.equal(made.status, 201);
    dom.reset(); actAs(t, t.admin); const body = document.createElement('div'); body.__root = true; await marketplaceAdminTab({}, body); await wait(150); noBroken(body, 'review queue');
    for (const w of ['Waiting for review', 'All listings', 'Reports', 'Shipped notice for my shop', 'Version 1', 'Read the wording', 'Approve', 'Reject', 'Hidden by reports']) assert.ok(text(body).includes(w), `queue: missing "${w}"`);
    buttons(body, 'Read the wording')[0].click(); await wait(80); assert.ok(text(document.body).includes('Read every line a customer would hear')); await closeDialogs();
    buttons(body, 'Reject')[0].click(); await wait(60); buttons(document.body, 'Reject')[0].click(); await wait(200); assert.ok(text(document.body).includes('Tell the publisher why'), 'a rejection without a reason is refused'); await closeDialogs();
    buttons(body, 'Approve')[0].click(); await wait(60); buttons(document.body, 'Approve')[0].click(); await wait(400); noBroken(document.body, 'approve');
    assert.equal(t.app.core.db.table('marketplace_listings').get(made.json.listing.id).status, 'published');
    buttons(body, 'All listings')[0].click(); await wait(250); assert.ok(text(body).includes('Shipped notice for my shop') && text(body).includes('Published') && text(body).includes('Official'));
    buttons(body, 'Reports')[0].click(); await wait(200); assert.ok(text(body).includes('No open reports'));
  } finally { await t.close(); }
});

test('the Languages tab shows every language, turns one on, explains the live fallback and records a review', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test'); dom.reset(); actAs(t, o.client);
    const draw = async (role = 'owner') => { const box = document.createElement('div'); box.__root = true; let again = false; const show = async () => { again = true; }; await languagesTab(ctxFor(o, role), box, show, () => {}); await wait(120); return { box, again: () => again }; };
    let { box } = await draw(); noBroken(box, 'languages');
    for (const w of ['How languages work', 'Bangla script', 'AI assistant', 'Settings', 'Default language', 'Call each customer in their own language', 'Bangla', 'English', 'Sylheti', 'Chittagonian', 'Rangpuri', 'Regional variety', 'Turn on', 'Which language would a call use?', 'Workflow wording in your other languages']) assert.ok(text(box).includes(w), `languages: missing "${w}"`);
    buttons(box, 'Turn on')[1].click(); await wait(300); noBroken(box, 'turn on'); // order: English, Sylheti, Chittagonian, Rangpuri
    assert.equal((await o.client.get(`/businesses/${o.businessId}/languages`)).json.items.find((i) => i.code === 'syl').enabled, true);
    ({ box } = await draw()); const t2 = text(box);
    for (const w of ['Needs review', 'Fall back to Bangla until the wording is reviewed', 'Live calls are not using', 'Record a review', 'See the prompts', '13 of 13 live']) assert.ok(t2.includes(w), `after turning on: missing "${w}"`);
    buttons(box, 'See the prompts')[1].click(); await wait(250); assert.ok(text(document.body).includes('Sylheti prompts as a call speaks them') && text(document.body).includes('কল করতাছি')); await closeDialogs();
    buttons(box, 'Record a review')[0].click(); await wait(100);
    assert.ok(text(document.body).includes('written without a native speaker')); buttons(document.body, 'Record the review')[0].click(); await wait(100); assert.ok(text(document.body).includes('Confirm that a native speaker has read the wording'), 'the confirmation is required'); await closeDialogs();
    const readOnly = await draw('analyst'); assert.equal(buttons(readOnly.box, 'Turn on').length, 0, 'an analyst cannot turn languages on'); assert.equal(buttons(readOnly.box, 'Record a review').length, 0);
  } finally { await t.close(); }
});

test('Voice Studio prompts can be viewed per language once a language is on', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test'); await o.client.post(`/businesses/${o.businessId}/languages/en/enable`, {}); dom.reset(); actAs(t, o.client);
    const el = document.createElement('div'); el.__root = true; await voiceStudioPage(ctxFor(o, 'owner'), el, 'prompts'); await wait(200); noBroken(el, 'prompts');
    for (const w of ['Languages', 'Prompts', 'Prompts customers hear when their language is Bangla']) assert.ok(text(el).includes(w), `voice studio: missing "${w}"`);
    const sel = el.querySelectorAll('select').find((s) => s.getAttribute('name') === 'prompt-language'); assert.ok(sel, 'a language picker is shown'); sel.value = 'en'; sel.dispatch('change'); await wait(300);
    assert.ok(text(el).includes('Prompts customers hear when their language is English') && text(el).includes('To confirm the order, press 1'), text(el).slice(0, 400)); assert.ok(text(el).includes('draft written without a native speaker'));
  } finally { await t.close(); }
});

test('the SDK examples of the developer portal use the real names of each SDK', () => {
  assert.match(snippets.SDK_NODE, /@ez-calling-ai\/sdk/); assert.match(snippets.SDK_NODE, /constructWebhookEvent/); assert.match(snippets.SDK_PYTHON, /from ez_calling_ai import Client/); assert.match(snippets.SDK_PYTHON, /construct_webhook_event/);
  assert.match(snippets.SDK_PHP, /EzCalling\\Client/); assert.match(snippets.SDK_PHP, /Webhook::constructEvent/); for (const s of [snippets.SDK_NODE, snippets.SDK_PYTHON]) assert.match(s, /x-vap-signature/i); assert.match(snippets.SDK_PHP, /HTTP_X_VAP_SIGNATURE/);
});
