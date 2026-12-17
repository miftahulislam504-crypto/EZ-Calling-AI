// Renders the Phase 8 dashboard screens in Node against the real API, with a very small DOM (tests/helpers/dom-shim.mjs).
// It is a smoke test for what needs no browser: every screen draws with real data, shows the expected content and throws nothing.
// Layout, colour and focus still need the Playwright run (tests/e2e), which is skipped when Playwright is not installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { installDom } from '../helpers/dom-shim.mjs';
import { ROLE_PERMISSIONS } from '../../packages/contracts/src/permissions.mjs';
import { setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';

const dom = installDom();
const assets = pathToFileURL(path.resolve('apps/dashboard/public/assets')).href;
const { agentsPage } = await import(`${assets}/pages/agents.js`);
const { providerRoutingSection } = await import(`${assets}/pages/provider-routing.js`);

const A1 = '+8801710000001'; const A2 = '+8801710000002';
const base = (v) => `/businesses/${v.businessId}`;

const realFetch = globalThis.fetch;
/** Make the dashboard's fetch (relative URLs, same-origin cookies) talk to the test app as one signed-in person. Absolute URLs pass straight through. */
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
const draw = async (fn) => { const el = document.createElement('div'); el.__root = true; await fn(el); await new Promise((r) => setTimeout(r, 25)); return el; };
const allText = (el) => dom.text(el);
const noBrokenScreen = (el, name) => { assert.ok(!allText(el).includes('Something went wrong'), `${name} showed an error: ${allText(el).slice(0, 300)}`); assert.equal(dom.toasts.querySelectorAll('.toast-bad').length, 0, `${name} raised an error toast`); };

test('the supervisor screens draw with real data: wall, skills, queue settings, dispositions and quality', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const agentUser = t.client(); await agentUser.register('agent7@example.com', 'Agent Seven');
    const added = await v.owner.client.post(`${base(v)}/members`, { email: 'agent7@example.com', role: 'agent' });
    await agentUser.refresh(); await agentUser.post('/session/switch-business', { businessId: v.businessId });
    const agent = (await v.owner.client.post(`${base(v)}/agents`, { name: 'Agent Seven', phone: A1, userId: added.json.member.userId ?? added.json.member.user?.id })).json.agent;
    await v.owner.client.post(`${base(v)}/agents`, { name: 'Billing Agent', phone: A2 });
    await v.owner.client.post(`${base(v)}/agents/${agent.id}/presence`, { action: 'online' });
    await v.owner.client.post(`${base(v)}/contact-center/skills`, { key: 'billing', label: 'Billing questions' });
    await v.owner.client.put(`${base(v)}/agents/${agent.id}/skills`, { skills: [{ key: 'billing', level: 4 }] });
    await v.owner.client.patch(`${base(v)}/contact-center/settings`, { queueEnabled: true, skillMode: 'prefer', defaultSkills: ['billing'], softphoneEnabled: true, warmTransfer: 'when_supported' });
    await v.place(2); await v.advance(61);
    const call = v.calls()[0];
    await v.owner.client.post(`${base(v)}/quality/reviews`, { callId: call.id, scores: { greeting: 5, understanding: 4, accuracy: 5, tone: 5, closing: 4 }, comment: 'Clear and calm', coachingNote: 'Offer the next step earlier', submit: true });

    actAs(t, v.owner.client);
    const owner = ctxFor(v, 'owner');
    const expectations = {
      wall: ['Agents', 'Callers waiting', 'Callback queue', 'Agent Seven', 'billing 4', 'Last 24 hours'],
      skills: ['Billing questions', 'Who has which skill', 'Edit skills'],
      queue: ['Hold callers in a queue', 'Skill routing', 'What your providers can do', 'Warm transfer', 'Supported'],
      dispositions: ['Disposition codes', 'Resolved on the call', 'Follow-up needed', 'Add code'],
      quality: ['Reviews, 30 days', 'By agent', 'Calls to review', 'Recent reviews', 'Agent Seven'],
    };
    for (const [tab, wanted] of Object.entries(expectations)) {
      dom.reset();
      const el = await draw((root) => agentsPage(owner, root, tab));
      noBrokenScreen(el, tab);
      for (const text of wanted) assert.ok(allText(el).includes(text), `${tab}: missing "${text}" in ${allText(el).slice(0, 400)}`);
      assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(allText(el)), `${tab}: no emoji`);
    }
    // the tabs exist for a supervisor, and the quality tab and wall do not exist for an agent
    const tabNames = (el) => el.querySelectorAll('.tab').map((x) => x.textContent);
    assert.deepEqual(tabNames(await draw((root) => agentsPage(owner, root, 'wall'))).slice(3, 8), ['Live wall', 'Skills', 'Queue and settings', 'Dispositions', 'Quality']);
    const agentCtx = ctxFor(v, 'agent');
    assert.deepEqual(tabNames(await draw((root) => agentsPage(agentCtx, root, 'console'))), ['My console']);

    // the agent's own console: the transferred call, the screen-pop, reviews and the browser calling card
    actAs(t, agentUser);
    dom.reset();
    const mine = await draw((root) => agentsPage(agentCtx, root, 'console'));
    noBrokenScreen(mine, 'console');
    for (const text of ['Calls transferred to me', 'My quality reviews', 'Clear and calm', 'Offer the next step earlier', 'Browser calling', 'Start a browser session']) assert.ok(allText(mine).includes(text), `console: missing "${text}"`);
    const open = mine.querySelectorAll('button').find((b) => /Notes and outcome|Open/.test(b.textContent));
    assert.ok(open, 'a finished transfer has a button to open its notes and outcome');
    open.click(); await new Promise((r) => setTimeout(r, 100));
    const dialogText = allText(document.body);
    for (const text of ['Notes', 'Outcome', 'How did the call end?', 'Earlier calls']) assert.ok(dialogText.includes(text), `screen-pop: missing "${text}"`);
    assert.ok(!dialogText.includes('+8801712'), 'the screen-pop shows no phone number');
    const start = mine.querySelectorAll('button').find((b) => b.textContent === 'Start a browser session'); start.click(); await new Promise((r) => setTimeout(r, 100));
    assert.ok(allText(mine).includes('simulated session'), 'the sandbox session says it carries no audio');
  } finally { await t.close(); }
});

test('the provider routing panel draws, saves a route and explains the next account to be used', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.owner.client.post(`${base(v)}/provider-accounts`, { environment: 'test', provider: 'sandbox', label: 'Backup line', callerId: '+8809600000001', isDefault: false });
    actAs(t, v.owner.client);
    dom.reset();
    const section = await providerRoutingSection(ctxFor(v, 'owner'), { base: base(v) });
    section.__root = true; await new Promise((r) => setTimeout(r, 25));
    let text = allText(section);
    for (const title of ['Provider routing and failover', 'How failover works', 'Advice', 'Accounts, first tried at the top', 'Check the route', 'Health and cost, last 24 hours', 'No route saved']) assert.ok(text.includes(title), `missing "${title}"`);
    assert.equal(section.querySelectorAll('[data-testid="route-member"]').length, 2, 'both active accounts are listed');
    const create = section.querySelectorAll('button').find((b) => b.textContent === 'Create route'); create.click();
    await new Promise((r) => setTimeout(r, 150));
    assert.equal((await v.owner.client.get(`${base(v)}/provider-route?environment=test`)).json.route.members.length, 2, 'the screen saved the route');
    text = allText(section); assert.ok(text.includes('Route active') || text.includes('Save route'), text.slice(0, 200));
    const preview = section.querySelectorAll('button').find((b) => b.textContent === 'Show which account is used next'); preview.click();
    await new Promise((r) => setTimeout(r, 150));
    assert.ok(allText(section).includes('The next call would use'), 'the dry run names the account');
    assert.equal(dom.toasts.querySelectorAll('.toast-bad').length, 0);
  } finally { await t.close(); }
});
