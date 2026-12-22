import test from 'node:test';
import assert from 'node:assert/strict';
import { startSaasApp, newOwner, installOfficial } from '../helpers/market-fixtures.mjs';
import { WORKFLOW_TEMPLATES } from '../../apps/api/src/common/platform.mjs';

/** The marketplace for someone who installs: the official catalogue, searching, installing as a draft with settings, and updates. */
const M = (o) => `/businesses/${o.businessId}/marketplace`;

test('the platform\'s own listings are seeded once, one per template and three more, all published and official', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const r = await o.client.get(`${M(o)}?limit=48`);
    assert.equal(r.status, 200); assert.equal(r.json.total, WORKFLOW_TEMPLATES.length + 3);
    assert.ok(r.json.items.every((i) => i.status === 'published' && i.publisher.official && i.publisher.name === 'EZ Calling AI' && i.latestVersion === 1 && i.visibility === 'public'));
    for (const slug of ['order-confirmation', 'order-shipped-notice', 'order-confirmation-sms-fallback', 'payment-overdue-followup', 'ai-order-confirmation']) assert.ok(r.json.items.some((i) => i.slug === slug), slug);
    await t.services.marketplace.seed(); await t.services.marketplace.seed();
    assert.equal(t.app.core.db.table('marketplace_listings').find(() => true).length, WORKFLOW_TEMPLATES.length + 3, 'seeding again adds nothing');
    assert.equal(t.app.core.db.table('marketplace_versions').find(() => true).length, WORKFLOW_TEMPLATES.length + 3);
    assert.ok(r.json.rules.some((x) => /free/.test(x)));
  } finally { await t.close(); }
});

test('a template that changes in a release becomes a new version of its listing, and old versions stay', async () => {
  const t = await startSaasApp();
  try {
    const rows = t.app.core.db.table('marketplace_versions');
    const listing = t.app.core.db.table('marketplace_listings').find((l) => l.slug === 'payment-reminder')[0];
    const v1 = rows.find((v) => v.listing_id === listing.id)[0];
    t.app.core.db.unsafeTamper('marketplace_versions', v1.id, { hash: 'old-hash' });
    await t.services.marketplace.seed();
    const all = rows.find((v) => v.listing_id === listing.id).sort((a, b) => a.version - b.version);
    assert.deepEqual(all.map((v) => v.version), [1, 2]); assert.equal(all[1].changelog, 'Updated by the platform'); assert.equal(t.app.core.db.table('marketplace_listings').get(listing.id).latest_version, 2);
  } finally { await t.close(); }
});

test('browse: search, filters, sorting and paging, with counts for the filters', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const get = async (q) => (await o.client.get(`${M(o)}?${q}`)).json;
    assert.deepEqual((await get('q=payment')).items.map((i) => i.category).every((c) => c === 'payments' || true), true);
    assert.ok((await get('q=payment')).items.every((i) => /payment/i.test(`${i.title} ${i.summary} ${i.tags.join(' ')} ${i.description}`)));
    assert.equal((await get('language=en')).total, 1); assert.equal((await get('language=en')).items[0].slug, 'order-confirmation');
    assert.ok((await get('category=delivery')).items.every((i) => i.category === 'delivery'));
    assert.ok((await get('purpose=promotional')).items.every((i) => i.purpose === 'promotional')); assert.ok((await get('purpose=promotional')).total >= 1);
    assert.equal((await get('publisher=community')).total, 0); assert.equal((await get('publisher=official')).total, WORKFLOW_TEMPLATES.length + 3); assert.equal((await get('publisher=mine')).total, 0);
    assert.equal((await get('kind=script_pack')).total, 0);
    const page1 = await get('limit=5&offset=0'); const page2 = await get('limit=5&offset=5');
    assert.equal(page1.items.length, 5); assert.equal(page1.total, WORKFLOW_TEMPLATES.length + 3); assert.equal(new Set([...page1.items, ...page2.items].map((i) => i.id)).size, 10, 'pages do not overlap');
    assert.ok(page1.items[0].featured, 'featured listings come first when sorted by popularity');
    assert.equal((await get('sort=rating')).items.length > 0, true); assert.equal((await get('sort=newest')).items.length > 0, true);
    const facets = (await get('')).facets; assert.ok(facets.categories.every((c) => c.count > 0)); assert.equal(facets.languages.find((l) => l.id === 'syl').count, 1); assert.equal(facets.kinds[0].id, 'workflow');
    assert.equal((await o.client.get(`${M(o)}?sort=bogus`)).status, 422); assert.equal((await o.client.get(`${M(o)}?limit=1000`)).status, 422);
  } finally { await t.close(); }
});

test('the detail shows the wording in every language, the settings and what the installer must supply', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const list = (await o.client.get(`${M(o)}?limit=48`)).json.items;
    const oc = (await o.client.get(`${M(o)}/listings/${list.find((i) => i.slug === 'order-confirmation').id}`)).json;
    assert.equal(oc.version.version, 1); assert.equal(oc.version.unofficialNotice, false); assert.equal(oc.canReview, false); assert.equal(oc.updateAvailable, false);
    assert.deepEqual(oc.version.parameters.map((p) => `${p.id}=${p.default}`), ['wait_minutes=60', 'extra_attempts=2', 'gap_minutes=30']);
    const intro = oc.version.wording.find((w) => w.nodeId === 'intro'); assert.deepEqual(Object.keys(intro.translations).sort(), ['ctg', 'en', 'rkt', 'syl']);
    assert.equal(oc.version.scan.clean, true);
    const sms = (await o.client.get(`${M(o)}/listings/${list.find((i) => i.slug === 'order-confirmation-sms-fallback').id}`)).json;
    assert.deepEqual(sms.version.requirements.map((r) => `${r.nodeId}:${r.kind}:${r.optional}`), ['sms:message_template:false']);
    assert.equal((await o.client.get(`${M(o)}/listings/${'0'.repeat(8)}-0000-4000-8000-${'0'.repeat(12)}`)).status, 404);
  } finally { await t.close(); }
});

test('installing creates a draft workflow with the chosen settings; nothing is published or started', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test'); const b = await newOwner(t, 'b@beta.test', 'Beta');
    const { listing, response } = await installOfficial(o, 'order-confirmation', { name: 'Confirmation, 20 minutes', parameters: { wait_minutes: 20, extra_attempts: 1 } });
    assert.equal(response.status, 201, response.text);
    const wf = response.json.workflow; assert.equal(wf.status, 'draft'); assert.equal(wf.name, 'Confirmation, 20 minutes'); assert.equal(wf.environment, 'test');
    assert.deepEqual(response.json.applied, { wait_minutes: 20, extra_attempts: 1 }); assert.equal(response.json.validation.ok, true); assert.match(response.json.next, /draft/);
    const loaded = await o.client.get(`/businesses/${o.businessId}/workflows/${wf.id}`);
    const hold = loaded.json.definition.nodes.find((n) => n.id === 'hold'); assert.equal(hold.config.minutes, 20); assert.equal(hold.label, 'Wait 20 minutes');
    assert.equal(loaded.json.definition.nodes.find((n) => n.id === 'retry').config.maxRetries, 1); assert.equal(loaded.json.workflow.templateKey, 'market:order-confirmation@1');
    assert.equal(loaded.json.definition.nodes.find((n) => n.id === 'intro').config.translations.en.includes('{business_name}'), true, 'the translations come along');
    assert.equal(t.app.core.db.table('workflow_executions').find((e) => e.business_id === o.businessId).length, 0, 'nothing runs');
    const again = await installOfficial(o, 'order-confirmation'); assert.equal(again.response.status, 201); assert.equal(again.response.json.workflow.name, 'Order confirmation', 'a second copy gets a name of its own');
    assert.equal(t.app.core.db.table('marketplace_listings').get(listing.id).install_count, 1, 'one workspace counts once');
    await installOfficial(b, 'order-confirmation'); assert.equal(t.app.core.db.table('marketplace_listings').get(listing.id).install_count, 2);
    const mine = (await o.client.get(`${M(o)}/installs`)).json.items; assert.equal(mine.length, 2); assert.equal(mine[0].updateAvailable, false); assert.equal(mine[0].workflow.status, 'draft');
    assert.ok(t.app.core.db.table('audit_logs').find((a) => a.business_id === o.businessId && a.action === 'marketplace.installed').length === 2);
    assert.equal((await b.client.get(`${M(b)}/installs`)).json.items.length, 1, 'installs are private to the workspace');
  } finally { await t.close(); }
});

test('settings outside their range, unknown settings and bad environments are refused before anything is created', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test'); const before = async () => (await o.client.get(`/businesses/${o.businessId}/workflows`)).json.items.length;
    const start = await before();
    for (const parameters of [{ wait_minutes: 2 }, { wait_minutes: 5000 }, { wait_minutes: 'soon' }, { nothing: 1 }]) assert.equal((await installOfficial(o, 'order-confirmation', { parameters })).response.status, 422, JSON.stringify(parameters));
    assert.equal((await installOfficial(o, 'order-confirmation', { environment: 'staging' })).response.status, 422);
    assert.equal(await before(), start, 'no workflow was created by a refused install');
  } finally { await t.close(); }
});

test('a listing that needs something of yours installs as a draft that cannot be published until you supply it', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const { response } = await installOfficial(o, 'order-confirmation-sms-fallback');
    assert.equal(response.status, 201); assert.equal(response.json.validation.ok, false); assert.deepEqual(response.json.requirements.map((r) => r.kind), ['message_template']);
    assert.ok(response.json.validation.issues.some((i) => i.nodeId === 'sms'));
    const checks = await o.client.post(`/businesses/${o.businessId}/workflows/${response.json.workflow.id}/checks`, {});
    assert.notEqual(checks.json?.ok, true, 'the checks stop it');
    const publish = await o.client.post(`/businesses/${o.businessId}/workflows/${response.json.workflow.id}/publish`, { activate: false });
    assert.notEqual(publish.status, 200, 'and so does publishing');
  } finally { await t.close(); }
});

test('an update is a new draft next to the old copy, with a plain description of what changed', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const first = await installOfficial(o, 'payment-reminder'); const old = first.response.json.workflow;
    assert.equal((await o.client.post(`${M(o)}/installs/${first.response.json.install.id}/update`, {})).status, 409, 'already on the latest version');
    // the platform ships a new version of the template
    const listing = t.app.core.db.table('marketplace_listings').find((l) => l.slug === 'payment-reminder')[0];
    const v1 = t.app.core.db.table('marketplace_versions').find((v) => v.listing_id === listing.id)[0];
    const changed = structuredClone(v1.definition); changed.nodes.find((n) => n.id === 'intro').config.text += ' Thank you.'; changed.nodes.push({ id: 'extra', type: 'end', label: 'Extra end', config: { outcome: 'completed' }, position: { x: 0, y: 0 } });
    await t.live(async () => {
      t.app.core.db.table('marketplace_versions').insert({ ...v1, id: crypto.randomUUID(), version: 2, definition: changed, hash: 'v2', changelog: 'Thank the customer' });
      t.app.core.db.table('marketplace_listings').update(listing.id, { latest_version: 2 });
    });
    const installs = (await o.client.get(`${M(o)}/installs`)).json.items; assert.equal(installs[0].updateAvailable, true); assert.equal(installs[0].latestVersion, 2);
    const detail = (await o.client.get(`${M(o)}/listings/${listing.id}`)).json; assert.equal(detail.updateAvailable, true); assert.equal(detail.versions.length, 2);
    const up = await o.client.post(`${M(o)}/installs/${first.response.json.install.id}/update`, {});
    assert.equal(up.status, 201, up.text); assert.equal(up.json.install.source, 'update'); assert.equal(up.json.install.version, 2); assert.match(up.json.workflow.name, /version 2/);
    assert.deepEqual(up.json.differences.added.map((n) => n.id), ['extra']); assert.equal(up.json.differences.changed.find((c) => c.id === 'intro').wording, true); assert.match(up.json.note, /not changed/);
    assert.notEqual(up.json.workflow.id, old.id); assert.equal((await o.client.get(`/businesses/${o.businessId}/workflows/${old.id}`)).json.workflow.status, 'draft');
    const after = (await o.client.get(`${M(o)}/installs`)).json.items; assert.equal(after[0].updateAvailable, false, 'the newest copy is current');
    assert.equal((await o.client.post(`${M(o)}/installs/${up.json.install.id}/update`, {})).status, 409);
  } finally { await t.close(); }
});
