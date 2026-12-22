// Renders the Insights tabs of Analytics in Node against the real API with the small DOM shim: every tab draws with real data,
// role limits hide what a role may not do, and the new-experiment dialog opens. Layout and colour still need the Playwright run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { installDom } from '../helpers/dom-shim.mjs';
import { ROLE_PERMISSIONS } from '../../packages/contracts/src/permissions.mjs';
import { setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';
import { DAY, HOUR, MIN, seedBatch } from '../helpers/insight-fixtures.mjs';

const dom = installDom();
globalThis.location = { origin: 'https://app.example.test' };
const assets = pathToFileURL(path.resolve('apps/dashboard/public/assets')).href;
const { insightsView } = await import(`${assets}/pages/insights.js`);

const P = (n, last) => `+880172${String(n).padStart(6, '0')}${last}`;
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
const text = (el) => dom.text(el);
const buttons = (el, label) => el.querySelectorAll('button').filter((b) => b.textContent.trim() === label);
const noBroken = (el, name) => { assert.ok(!text(el).includes('Something went wrong'), `${name}: ${text(el).slice(0, 300)}`); assert.equal(dom.toasts.querySelectorAll('.toast-bad').length, 0, `${name} raised an error toast`); };

async function drawTab(ctx, v, id, extra = {}) {
  const root = document.createElement('div'); root.__root = true;
  const state = { env: 'test', days: '30', insight: id, ...extra };
  await insightsView({ ctx, base: `/businesses/${v.businessId}`, state }, root);
  await wait(80);
  return { root, state };
}

test('every Insights tab draws with real data, and what each tab says matches the data', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const api = (m, p, b) => v.owner.client[m](`/businesses/${v.businessId}${p}`, b);
    await api('patch', '/contact-policy', { maxConcurrentCalls: 50 }); await api('patch', `/provider-accounts/${v.account.id}`, { concurrencyLimit: 100, rateLimitPerMinute: 1000 });
    const plan = [1, 1, 1, 1, 1, 1, 3, 3, 2, 4, 1, 1];
    let n = 0;
    for (const d of plan) { n += 1; await v.place(d, { customer: { name: `C${n}`, phone: P(n, d), language: 'bn' }, items: [{ name: n % 3 ? 'Blue Shirt' : 'Red Shoes', sku: n % 3 ? 'SH-BLUE' : 'SO-RED', quantity: 1 }], total_amount: 1000 }); }
    await v.advance(61); await v.drive(12); await v.advance(45); await v.advance(45); await v.advance(35);
    assert.equal((await api('post', '/insights/product-groups', { name: 'Shirts', rules: [{ field: 'sku', op: 'starts_with', value: 'SH-' }] })).status, 201);

    // History for the forecast and an unusual reading for the anomaly view.
    const now = t.clock.nowMs(); const specs = [];
    for (let k = 1; k <= 14; k += 1) for (let i = 0; i < 20; i += 1) { const s = now - k * DAY - 5 * HOUR + i * 4 * MIN; specs.push({ createdMs: s, outcome: i < 2 ? 'unreached' : 'confirmed', attempts: [{ startMs: s, result: i < 2 ? 'failed' : 'answered', costMinor: 100, ledger: true }] }); }
    for (let i = 0; i < 30; i += 1) { const s = now - HOUR - i * 3 * MIN; specs.push({ createdMs: s, outcome: i < 15 ? 'unreached' : 'confirmed', attempts: [{ startMs: s, result: i < 15 ? 'failed' : 'answered', costMinor: 100, ledger: true }] }); }
    await seedBatch(t, v, specs);
    assert.equal((await api('post', '/insights/anomalies/scan', { environment: 'test' })).status, 200);

    // A running experiment on the goodbye prompt.
    const lib = (await api('get', '/voice/prompts')).json.items.find((i) => i.key === 'goodbye');
    const draft = (await api('post', '/voice/prompts', { slot: 'goodbye', text: `${lib.published.text} ধন্যবাদ।` })).json.prompt;
    const exp = (await api('post', '/insights/experiments', { environment: 'test', name: 'Friendlier goodbye', slot: 'goodbye', challengerScriptId: draft.id, targetPerArm: 50 })).json.experiment;
    assert.equal((await api('post', `/insights/experiments/${exp.id}/start`)).status, 200);

    actAs(t, v.owner.client); const owner = ctxFor(v, 'owner'); dom.reset();
    const expectations = {
      overview: ['Calls', 'Answer rate', 'Confirmation rate', 'Return on calling', 'Order confirmation funnel', 'What needs attention', 'unusual reading'],
      funnel: ['From order to confirmation', 'Orders received', 'A call was planned', 'Answered', 'Confirmed', 'Cancellation requested', 'Median time to a decision', 'interval'],
      products: ['By product group', 'Shirts', 'Other products', 'By product', 'Blue Shirt (SH-BLUE)', 'more than the number of calls'],
      time: ['Answer rate by weekday and hour', 'Answer rate by hour', 'By weekday', 'outside the hours the contact policy allows'],
      segments: ['Customer segments', 'Everyone'],
      retries: ['What each attempt adds', 'Attempt 1', 'Does the wait before a retry matter?'],
      agents: ['By agent or number', 'Transfers offered'],
      roi: ['By campaign', 'Return multiple', 'not extra revenue'],
      advice: ['Advice only. Nothing here changes a setting.', 'Best time to reach customers', 'Wait before a retry', 'How many attempts', 'Quiet hours 23:00 to 07:00', 'Where the settings are now'],
      experiments: ['Voice script experiments', 'Friendlier goodbye', 'Current wording', 'New wording (50% of calls)', 'Collecting calls', 'New experiment', 'Pause', 'Conclude'],
      anomalies: ['Unusual readings', 'Network failure rate', 'Sandbox line', 'Acknowledge', 'Scan now', 'six hours on each of the last 14 days'],
      forecast: ['Expected attempts per day', 'Likely range', 'Lines needed', 'How this is estimated'],
      setup: ['Insight settings', 'Anomaly sensitivity', 'Save settings', 'Product groups', 'Shirts', 'SKU starts with "SH-"', 'New group'],
    };
    for (const [id, wanted] of Object.entries(expectations)) {
      const { root } = await drawTab(owner, v, id); noBroken(root, id);
      for (const w of wanted) assert.ok(text(root).includes(w), `${id}: missing "${w}" in ${text(root).slice(0, 500)}`);
    }
    // No tab draws a secret or a raw phone number.
    for (const id of Object.keys(expectations)) { const { root } = await drawTab(owner, v, id); assert.ok(!/\+88017/.test(text(root)), `${id} shows a phone number`); }

    // The funnel numbers on the page are the numbers of the API.
    const { root: funnelEl } = await drawTab(owner, v, 'funnel');
    const f = (await api('get', '/insights/funnel?environment=test&days=30')).json;
    for (const s of f.stages) assert.ok(text(funnelEl).includes(String(s.count)), `stage ${s.label}`);

    // Anomaly actions work from the page.
    const an = await drawTab(owner, v, 'anomalies');
    buttons(an.root, 'Acknowledge')[0].click(); await wait(200);
    noBroken(an.root, 'acknowledge');
    assert.ok((await api('get', '/insights/anomalies?environment=test&status=acknowledged')).json.items.length >= 1);

    // The new-experiment dialog offers real prompts and versions.
    const ex = await drawTab(owner, v, 'experiments');
    buttons(ex.root, 'New experiment')[0].click(); await wait(150);
    const dialog = text(document.body);
    for (const w of ['Prompt to test', 'Current wording', 'New wording', 'Share of calls that hear the new wording', 'Answered calls needed per wording', 'Calls to include', 'never publishes anything by itself']) assert.ok(dialog.includes(w), `dialog: missing "${w}"`);
    buttons(document.body, 'Cancel')[0]?.click(); await wait();

    // Pausing from the page changes the experiment.
    buttons(ex.root, 'Pause')[0].click(); await wait(200);
    assert.equal((await api('get', `/insights/experiments/${exp.id}`)).json.experiment.status, 'paused');
  } finally { await t.close(); }
});

test('a role that may only read sees the numbers but no way to change anything, and agent figures need contact center access', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const analyst = t.client(); await analyst.register('analyst4@example.com', 'analyst');
    await v.owner.client.post(`/businesses/${v.businessId}/members`, { email: 'analyst4@example.com', role: 'analyst' });
    await analyst.refresh(); await analyst.post('/session/switch-business', { businessId: v.businessId });
    actAs(t, analyst); const ctx = ctxFor(v, 'analyst'); dom.reset();
    const root = (await drawTab(ctx, v, 'overview')).root; noBroken(root, 'overview');
    assert.ok(!root.querySelectorAll('.tab').some((x) => x.textContent === 'Agents'), 'the Agents tab is not offered');
    assert.ok(root.querySelectorAll('.tab').some((x) => x.textContent === 'Forecast'));
    const setup = (await drawTab(ctx, v, 'setup')).root; noBroken(setup, 'setup');
    assert.equal(buttons(setup, 'Save settings').length, 0); assert.equal(buttons(setup, 'New group').length, 0);
    assert.ok(text(setup).includes('Changing them needs the insights permission'));
    const exp = (await drawTab(ctx, v, 'experiments')).root; noBroken(exp, 'experiments');
    assert.equal(buttons(exp, 'New experiment').length, 0);
    const an = (await drawTab(ctx, v, 'anomalies')).root; noBroken(an, 'anomalies'); assert.equal(buttons(an, 'Scan now').length, 0);
  } finally { await t.close(); }
});

test('a workspace with no calls gets plain empty states, not errors', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    actAs(t, v.owner.client); const owner = ctxFor(v, 'owner'); dom.reset();
    const wanted = { overview: 'No calls in this period', time: 'No attempts in this period', retries: 'No attempts in this period', forecast: 'Not enough history to forecast', experiments: 'No experiments yet', anomalies: 'Nothing unusual' };
    for (const [id, w] of Object.entries(wanted)) { const { root } = await drawTab(owner, v, id); noBroken(root, id); assert.ok(text(root).includes(w), `${id}: expected "${w}" in ${text(root).slice(0, 300)}`); }
    for (const id of ['funnel', 'products', 'segments', 'agents', 'roi', 'advice', 'setup']) { const { root } = await drawTab(owner, v, id); noBroken(root, id); }
    const roi = text((await drawTab(owner, v, 'roi')).root); assert.ok(roi.includes('A return figure is not shown'));
  } finally { await t.close(); }
});
