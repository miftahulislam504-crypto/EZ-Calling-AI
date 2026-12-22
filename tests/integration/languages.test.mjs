import test from 'node:test';
import assert from 'node:assert/strict';
import { phoneFor, sampleOrder, setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';
import { setupWorkflows } from '../helpers/workflow-fixtures.mjs';
import { startSaasApp, newOwner, addMember } from '../helpers/saas-fixtures.mjs';
import { languageKit, PROMPT_SLOTS } from '../../apps/api/src/common/platform.mjs';

/** Regional language support: a workspace chooses its languages, regional wording needs a recorded review before live use, and a call is spoken in the customer's language. */
const L = (o) => `/businesses/${o.businessId}/languages`;

test('a new workspace speaks Bangla only, and every other language is off', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const r = await o.client.get(L(o));
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.items.map((i) => `${i.code}:${i.enabled}`), ['bn:true', 'en:false', 'syl:false', 'ctg:false', 'rkt:false']);
    assert.equal(r.json.settings.defaultLanguage, 'bn'); assert.equal(r.json.settings.useCustomerLanguage, true);
    assert.ok(r.json.limitations.some((l) => /Bangla script/.test(l)) && r.json.limitations.some((l) => /AI assistant/.test(l)));
    assert.equal((await o.client.get(`/businesses/${o.businessId}/voice/prompts?language=syl`)).status, 409, 'prompts of a language that is off are closed');
  } finally { await t.close(); }
});

test('turning a language on adds its built-in wording to Voice Studio, with the same slots and variables as Bangla', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    for (const code of ['en', 'syl', 'ctg', 'rkt']) {
      const on = await o.client.post(`${L(o)}/${code}/enable`, {});
      assert.equal(on.status, 200, on.text);
      const prompts = await o.client.get(`/businesses/${o.businessId}/voice/prompts?language=${code}`);
      assert.equal(prompts.status, 200); assert.equal(prompts.json.items.length, PROMPT_SLOTS.length);
      const menu = prompts.json.items.find((i) => i.key === 'menu');
      assert.equal(menu.published.text, languageKit.PROMPT_PACKS[code].menu); assert.match(menu.published.note, /native speaker/);
    }
    const bn = await o.client.get(`/businesses/${o.businessId}/voice/prompts`);
    assert.match(bn.json.items.find((i) => i.key === 'menu').published.text, /এক চাপুন/u, 'Bangla is untouched');
    const after = await o.client.get(L(o));
    assert.deepEqual(after.json.items.filter((i) => i.enabled).map((i) => i.code), ['bn', 'en', 'syl', 'ctg', 'rkt']);
    assert.equal(after.json.items.find((i) => i.code === 'en').reviewState, 'not_required');
    assert.equal(after.json.items.find((i) => i.code === 'syl').reviewState, 'needs_review');
    assert.equal(after.json.items.find((i) => i.code === 'syl').publishedPromptsCount, PROMPT_SLOTS.length);
  } finally { await t.close(); }
});

test('a regional language is used in test straight away but in live only after a named review, and a new prompt withdraws the review', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    await o.client.post(`${L(o)}/syl/enable`, {});
    let why = await o.client.get(`${L(o)}/explain?language=syl`);
    assert.equal(why.json.test.language, 'syl'); assert.equal(why.json.live.language, 'bn');
    assert.deepEqual(why.json.live.skipped, [{ code: 'syl', why: 'needs_review' }]);
    const noConfirm = await o.client.post(`${L(o)}/syl/review`, { reviewerName: 'Rahim Uddin', confirmed: false });
    assert.equal(noConfirm.status, 422, 'the confirmation is required');
    assert.equal((await o.client.post(`${L(o)}/syl/review`, { reviewerName: 'R', confirmed: true })).status, 422, 'a real name is required');
    const ok = await o.client.post(`${L(o)}/syl/review`, { reviewerName: 'Rahim Uddin', note: 'Read all 13 prompts with a Sylhet native speaker', confirmed: true });
    assert.equal(ok.status, 200, ok.text);
    const row = ok.json.items.find((i) => i.code === 'syl'); assert.equal(row.reviewState, 'reviewed'); assert.equal(row.reviewerName, 'Rahim Uddin'); assert.equal(row.usableLive, true);
    why = await o.client.get(`${L(o)}/explain?language=syl`); assert.equal(why.json.live.language, 'syl');
    // changing the wording means nobody has read it: the review is withdrawn
    const draft = await o.client.post(`/businesses/${o.businessId}/voice/prompts`, { slot: 'goodbye', language: 'syl', text: 'ধন্যবাদ। ভালা থাইকেন।', mode: 'tts' });
    assert.equal(draft.status, 201, draft.text);
    const pub = await o.client.post(`/businesses/${o.businessId}/voice/prompts/${draft.json.prompt.id}/publish`, {});
    assert.equal(pub.status, 200, pub.text);
    const after = await o.client.get(L(o)); assert.equal(after.json.items.find((i) => i.code === 'syl').reviewState, 'needs_review');
    why = await o.client.get(`${L(o)}/explain?language=syl`); assert.equal(why.json.live.language, 'bn', 'live falls back until the review is recorded again');
    const trail = t.app.core.db.table('audit_logs').find((a) => a.business_id === o.businessId).map((a) => a.action);
    for (const action of ['language.enabled', 'language.reviewed', 'language.review_withdrawn']) assert.ok(trail.includes(action), `${action} is in the audit trail`);
    const revoke = await o.client.delete(`${L(o)}/syl/review`);
    assert.equal(revoke.status, 409, 'nothing left to withdraw');
  } finally { await t.close(); }
});

test('the default language: it must be on and, if regional, reviewed; Bangla and the default cannot be turned off', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    assert.equal((await o.client.put(`${L(o)}/default`, { language: 'en' })).status, 409, 'not enabled');
    await o.client.post(`${L(o)}/en/enable`, {}); await o.client.post(`${L(o)}/ctg/enable`, {});
    assert.equal((await o.client.put(`${L(o)}/default`, { language: 'ctg' })).status, 409, 'regional and not reviewed');
    const ok = await o.client.put(`${L(o)}/default`, { language: 'en' }); assert.equal(ok.status, 200); assert.equal(ok.json.settings.defaultLanguage, 'en');
    assert.equal((await o.client.post(`${L(o)}/en/disable`, {})).status, 409, 'the default stays on');
    assert.equal((await o.client.post(`${L(o)}/bn/disable`, {})).status, 409, 'Bangla is the last fallback');
    assert.equal((await o.client.post(`${L(o)}/ctg/disable`, {})).status, 200);
    const why = await o.client.get(`${L(o)}/explain?language=rkt`);
    assert.equal(why.json.live.language, 'bn', 'a customer whose language is off follows that language\'s fallback chain, which ends in Bangla');
    const off = await o.client.put(`${L(o)}/settings`, { useCustomerLanguage: false });
    assert.equal(off.json.settings.useCustomerLanguage, false);
    assert.equal((await o.client.get(`${L(o)}/explain?language=bn`)).json.test.language, 'en', 'with the setting off every call uses the default language');
    assert.equal((await o.client.get(`${L(o)}/explain?language=bn`)).json.test.reason, 'default');
  } finally { await t.close(); }
});

test('only people with the right permission change languages: members read, campaign managers cannot sign off', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const manager = await addMember(t, o, 'manager@acme.test', 'campaign_manager'); const agent = await addMember(t, o, 'agent@acme.test', 'agent');
    assert.equal((await manager.get(L(o))).status, 200);
    assert.equal((await agent.get(L(o))).status, 403, 'agents do not see language settings');
    for (const c of [manager, agent]) assert.equal((await c.post(`${L(o)}/syl/enable`, {})).status, 403);
    await o.client.post(`${L(o)}/syl/enable`, {});
    assert.equal((await manager.post(`${L(o)}/syl/review`, { reviewerName: 'Rahim Uddin', confirmed: true })).status, 403);
    assert.equal((await manager.get(`${L(o)}/coverage`)).status, 200);
  } finally { await t.close(); }
});

test('another workspace never sees or changes this workspace\'s languages', async () => {
  const t = await startSaasApp();
  try {
    const a = await newOwner(t, 'a@acme.test', 'Alpha'); const b = await newOwner(t, 'b@beta.test', 'Beta');
    await a.client.post(`${L(a)}/rkt/enable`, {});
    assert.equal((await b.client.get(L(a))).status, 404, 'a workspace you do not belong to does not exist for you');
    assert.equal((await b.client.get(L(b))).json.items.find((i) => i.code === 'rkt').enabled, false);
    assert.equal((await b.client.get(`/businesses/${b.businessId}/voice/prompts?language=rkt`)).status, 409);
  } finally { await t.close(); }
});

test('a customer who speaks English is called in English: wording, numbers, greeting and language code', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/languages/en/enable`, {})).status, 200);
    await v.place(1, { order_id: 'ORD-30001', customer: { name: 'Sara', phone: phoneFor(1), language: 'en' }, items: [{ name: 'Shirt', quantity: 2 }], total_amount: 1200 });
    await v.advance(61);
    const [call] = v.calls(); assert.equal(call.status, 'COMPLETED');
    const row = t.app.core.db.table('call_events').find((e) => e.call_id === call.id && e.trigger === 'call.answered')[0];
    const says = row.response.instructions.filter((i) => i.type === 'say');
    const said = says.map((i) => i.text).join(' ');
    assert.match(said, /Hello\. This is an automated call from Acme Store/); assert.match(said, /order number three, zero, zero, zero, one/);
    assert.match(said, /two of Shirt/); assert.match(said, /one thousand two hundred taka/);
    assert.ok(says.every((i) => i.language === 'en'), 'the provider is asked for English');
    const menu = row.response.instructions.find((i) => i.type === 'collect_dtmf');
    assert.match(menu.prompt[0].text, /press 1/); assert.equal(menu.prompt[0].language, 'en');
    assert.equal(v.detail(call.id).pinned.language ?? 'en', 'en');
  } finally { await t.close(); }
});

test('a customer whose language is off is called in Bangla, as before', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1, { order_id: 'ORD-30002', customer: { name: 'Sara', phone: phoneFor(1), language: 'en' } });
    await v.advance(61);
    const [call] = v.calls();
    const row = t.app.core.db.table('call_events').find((e) => e.call_id === call.id && e.trigger === 'call.answered')[0];
    const said = row.response.instructions.filter((i) => i.type === 'say').map((i) => i.text).join(' ');
    assert.match(said, /অর্ডার নম্বর/u); assert.ok(row.response.instructions.filter((i) => i.type === 'say').every((i) => i.language === 'bn'));
  } finally { await t.close(); }
});

test('a regional language is read by the Bangla voice, and live calls fall back until the wording is signed off', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.owner.client.post(`/businesses/${v.businessId}/languages/syl/enable`, {});
    await v.place(1, { order_id: 'ORD-30003', customer: { name: 'Karim', phone: phoneFor(1), language: 'syl' } });
    await v.advance(61);
    const [call] = v.calls();
    const row = t.app.core.db.table('call_events').find((e) => e.call_id === call.id && e.trigger === 'call.answered')[0];
    const says = row.response.instructions.filter((i) => i.type === 'say');
    assert.match(says.map((i) => i.text).join(' '), /কল করতাছি/u, 'Sylheti wording in the test environment');
    assert.ok(says.every((i) => i.language === 'bn'), 'the provider is asked for the standard Bangla voice');
    const customer = t.app.core.db.table('customers').find((c) => c.business_id === v.businessId)[0];
    const liveCall = { business_id: v.businessId, customer_id: customer.id, order_id: null, environment: 'live' };
    assert.equal(t.services.languages.forCall(liveCall), 'bn', 'live and not reviewed');
    await v.owner.client.post(`/businesses/${v.businessId}/languages/syl/review`, { reviewerName: 'Rahim Uddin', confirmed: true });
    assert.equal(t.services.languages.forCall(liveCall), 'syl', 'live and reviewed');
  } finally { await t.close(); }
});

test('a workflow speaks the translation of the call language and falls back to its Bangla wording where there is none', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    await w.owner.client.post(`/businesses/${w.businessId}/languages/en/enable`, {});
    const tr = languageKit.orderConfirmationTranslations(['en']);
    await w.create('order_confirmation', { mutate: (d) => { for (const n of d.nodes) if (tr[n.id]) n.config.translations = { en: tr[n.id].en }; delete d.nodes.find((n) => n.id === 'said_ok').config.translations; } });
    await w.place(1, { order_id: 'ORD-30004', customer: { name: 'Sara', phone: phoneFor(1), language: 'en' }, items: [{ name: 'Shirt', quantity: 1 }], total_amount: 500 });
    await w.advance(61);
    const [call] = w.calls();
    const row = t.app.core.db.table('call_events').find((e) => e.call_id === call.id && e.trigger === 'call.answered')[0];
    const says = row.response.instructions.filter((i) => i.type === 'say');
    assert.match(says[0].text, /This is an automated call from Acme Store/); assert.equal(says[0].language, 'en');
    assert.match(says[0].text, /five hundred taka/, 'the spoken values follow the language');
    const coverage = await w.owner.client.get(`/businesses/${w.businessId}/languages/coverage`);
    assert.equal(coverage.status, 200); assert.deepEqual(coverage.json.languages, ['en']);
    const gaps = coverage.json.workflows.flatMap((x) => x.gaps.map((g) => g.nodeId));
    assert.ok(gaps.includes('said_ok'), 'the box without an English wording is reported');
  } finally { await t.close(); }
});

test('translations in a workflow are validated: unknown language, wrong box, missing business name', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const made = await w.owner.client.post(`/businesses/${w.businessId}/workflows`, { name: 'Translated', environment: 'test', templateKey: 'order_confirmation' });
    const id = made.json.workflow.id; const loaded = await w.owner.client.get(`/businesses/${w.businessId}/workflows/${id}`);
    let revision = loaded.json.workflow.draftRevision;
    const save = async (mutate) => { const d = structuredClone(loaded.json.definition); mutate(d); const r = await w.owner.client.put(`/businesses/${w.businessId}/workflows/${id}/draft`, { revision, definition: d }); if (r.status === 200) revision = r.json.workflow.draftRevision; return r; };
    const issues = (r) => r.json.validation?.issues?.map((i) => i.code) ?? [];
    let r = await save((d) => { d.nodes.find((n) => n.id === 'intro').config.translations = { xx: 'Hello {business_name}' }; });
    assert.equal(r.json.validation.ok, false); assert.ok(issues(r).includes('translations_language'), 'an unknown language is an error');
    r = await save((d) => { d.nodes.find((n) => n.id === 'intro').config.translations = { en: 'Hello, this is a call about your order. {order_number}' }; });
    assert.ok(issues(r).includes('call_identity'), 'the opening wording in a translation must name the business');
    r = await save((d) => { d.nodes.find((n) => n.id === 'hold').config.translations = { en: 'x' }; });
    assert.ok(issues(r).includes('translations_unused'), 'only boxes that speak can have translations');
    r = await save((d) => { d.nodes.find((n) => n.id === 'intro').config.translations = { en: 'Hello. This is {business_name}. About order {order_number}. Press {nonsense}.' }; });
    assert.ok(issues(r).length > 0, 'unknown variables in a translation are reported like in the Bangla wording');
    r = await save((d) => { d.nodes.find((n) => n.id === 'intro').config.translations = { en: 'Hello. This is {business_name}. About order {order_number}.' }; });
    assert.equal(r.json.validation.ok, true, 'a good translation passes');
  } finally { await t.close(); }
});
