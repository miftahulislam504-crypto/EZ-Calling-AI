import test from 'node:test';
import assert from 'node:assert/strict';
import { startSaasApp, newOwner, publishedWorkflow, listingBody } from '../helpers/market-fixtures.mjs';

/** The marketplace for someone who shares: what may be shared, review by the platform team, versions, reviews and reports. */
const M = (o) => `/businesses/${o.businessId}/marketplace`;
const ADMIN = '/admin/marketplace';

async function republish(owner, id, mutate) {
  const b = owner.businessId; const loaded = await owner.client.get(`/businesses/${b}/workflows/${id}`);
  const d = structuredClone(loaded.json.definition); mutate(d);
  const saved = await owner.client.put(`/businesses/${b}/workflows/${id}/draft`, { revision: loaded.json.workflow.draftRevision, definition: d }); assert.equal(saved.status, 200, saved.text);
  const checks = await owner.client.post(`/businesses/${b}/workflows/${id}/checks`, {}); assert.equal(checks.json?.ok, true, checks.text);
  const pub = await owner.client.post(`/businesses/${b}/workflows/${id}/publish`, { activate: false, note: 'Changed' }); assert.equal(pub.status, 200, pub.text);
}
const shareWorkflow = async (o, workflowId, over = {}) => o.client.post(`${M(o)}/listings`, listingBody(workflowId, over));
const notices = (t, o, re) => t.app.core.db.table('notifications').find((n) => n.business_id === o.businessId && re.test(n.title));

test('sharing a workflow, review by the platform team, approval, and then another workspace can install it', async () => {
  const t = await startSaasApp();
  try {
    const a = await newOwner(t, 'a@acme.test', 'Alpha'); const b = await newOwner(t, 'b@beta.test', 'Beta');
    const wf = await publishedWorkflow(t, a);
    const check = await a.client.post(`${M(a)}/check`, { kind: 'workflow', workflowId: wf });
    assert.equal(check.status, 200); assert.equal(check.json.ok, true); assert.equal(check.json.languages[0], 'bn');
    const made = await shareWorkflow(a, wf); assert.equal(made.status, 201, made.text);
    assert.equal(made.json.listing.status, 'in_review'); assert.equal(made.json.listing.slug, 'shipped-notice-short-version'); assert.equal(made.json.listing.publisher.official, false); assert.match(made.json.message, /platform team/);
    const id = made.json.listing.id;
    assert.equal((await b.client.get(`${M(b)}/listings/${id}`)).status, 404, 'nobody else sees it yet'); assert.equal((await b.client.get(`${M(b)}?publisher=community`)).json.total, 0);
    assert.equal((await b.client.post(`${M(b)}/listings/${id}/install`, {})).status, 404);
    const queue = await t.admin.get(`${ADMIN}/queue`); assert.equal(queue.status, 200, queue.text);
    assert.equal(queue.json.waiting.length, 1); assert.equal(queue.json.waiting[0].listing.title, 'Shipped notice, short version'); assert.ok(queue.json.waiting[0].wording.some((w) => /পাঠানো/u.test(w.text))); assert.equal(queue.json.waiting[0].scanClean, true);
    const versionId = queue.json.waiting[0].versionId;
    const approve = await t.admin.post(`${ADMIN}/listings/${id}/versions/${versionId}/decision`, { decision: 'approve', note: 'Looks good' }); assert.equal(approve.status, 200, approve.text); assert.equal(approve.json.listing.status, 'published');
    const seen = (await b.client.get(`${M(b)}?publisher=community`)).json; assert.equal(seen.total, 1); assert.equal(seen.items[0].publisher.name, 'Alpha'); assert.equal(seen.items[0].shareCode, null);
    const detail = (await b.client.get(`${M(b)}/listings/${id}`)).json; assert.equal(detail.version.unofficialNotice, true, 'the installer is told it is not from the platform');
    const inst = await b.client.post(`${M(b)}/listings/${id}/install`, { environment: 'test' }); assert.equal(inst.status, 201, inst.text); assert.equal(inst.json.workflow.status, 'draft');
    assert.equal(t.app.core.db.table('marketplace_listings').get(id).install_count, 1);
    assert.equal(notices(t, a, /approved/).length, 1, 'the publisher is told');
    const mine = (await a.client.get(`${M(a)}/mine`)).json.items; assert.equal(mine[0].status, 'published'); assert.equal(mine[0].versions[0].status, 'published'); assert.equal(mine[0].installCount, 1);
    assert.equal((await t.admin.post(`${ADMIN}/listings/${id}/versions/${versionId}/decision`, { decision: 'approve' })).status, 409, 'a decision is final');
    const audit = t.app.core.db.table('audit_logs').find((x) => x.action === 'admin.marketplace.approved'); assert.equal(audit.length, 1);
  } finally { await t.close(); }
});

test('a rejection needs a reason the publisher can read, and a new version after it goes back to review', async () => {
  const t = await startSaasApp();
  try {
    const a = await newOwner(t, 'a@acme.test', 'Alpha'); const wf = await publishedWorkflow(t, a);
    const id = (await shareWorkflow(a, wf)).json.listing.id; const versionId = (await t.admin.get(`${ADMIN}/queue`)).json.waiting[0].versionId;
    assert.equal((await t.admin.post(`${ADMIN}/listings/${id}/versions/${versionId}/decision`, { decision: 'reject' })).status, 422, 'a reason is required');
    const rej = await t.admin.post(`${ADMIN}/listings/${id}/versions/${versionId}/decision`, { decision: 'reject', note: 'The wording does not say who is calling' }); assert.equal(rej.json.listing.status, 'rejected');
    const mine = (await a.client.get(`${M(a)}/mine`)).json.items[0]; assert.equal(mine.status, 'rejected'); assert.equal(mine.decisionNote, 'The wording does not say who is calling'); assert.equal(mine.versions[0].status, 'rejected');
    assert.equal(notices(t, a, /not approved/).length, 1);
    await republish(a, wf, (d) => { d.nodes.find((n) => n.id === 'notice').config.text += ' Thank you for your order.'; });
    const v2 = await a.client.post(`${M(a)}/listings/${id}/versions`, { workflowId: wf, changelog: 'Names the business first' }); assert.equal(v2.status, 201, v2.text); assert.equal(v2.json.version, 2);
    assert.equal((await a.client.get(`${M(a)}/mine`)).json.items[0].status, 'in_review');
    assert.equal((await t.admin.get(`${ADMIN}/queue`)).json.waiting.length, 1);
  } finally { await t.close(); }
});

test('private data in a workflow stops it from being shared, and the check says where', async () => {
  const t = await startSaasApp();
  try {
    const a = await newOwner(t, 'a@acme.test', 'Alpha'); const wf = await publishedWorkflow(t, a);
    await republish(a, wf, (d) => { d.nodes.find((n) => n.id === 'notice').config.text += ' Questions? Call 01712345678 or write to help@acme.test.'; });
    const check = await a.client.post(`${M(a)}/check`, { kind: 'workflow', workflowId: wf }); assert.equal(check.json.ok, false);
    assert.deepEqual(check.json.findings.map((f) => `${f.nodeId}:${f.kind}`).sort(), ['notice:email', 'notice:phone']);
    const made = await shareWorkflow(a, wf); assert.equal(made.status, 422); assert.ok(made.json.error.details.some((d) => /Box notice/.test(d.message) && /phone number/.test(d.message)));
    assert.equal(t.app.core.db.table('marketplace_listings').find((l) => l.publisher_business_id === a.businessId).length, 0);
    const words = await shareWorkflow(a, wf, { description: 'Mail me at me@acme.test' }); assert.equal(words.status, 422);
    const draftOnly = await newOwner(t, 'c@gamma.test', 'Gamma'); const { response } = await (await import('../helpers/market-fixtures.mjs')).installOfficial(draftOnly, 'order-shipped-notice');
    assert.equal((await draftOnly.client.post(`${M(draftOnly)}/check`, { kind: 'workflow', workflowId: response.json.workflow.id })).status, 409, 'an unpublished draft cannot be shared');
  } finally { await t.close(); }
});

test('settings of one workspace are removed from what is shared, and listed as requirements', async () => {
  const t = await startSaasApp();
  try {
    const a = await newOwner(t, 'a@acme.test', 'Alpha'); const wf = await publishedWorkflow(t, a);
    await republish(a, wf, (d) => { const c = d.nodes.find((n) => n.type === 'place_call').config; c.callerId = '+8809600000000'; c.spokenName = 'এসিএমই স্টোর'; c.greeting = 'নমস্কার'; });
    const check = await a.client.post(`${M(a)}/check`, { kind: 'workflow', workflowId: wf }); assert.equal(check.json.ok, true);
    assert.deepEqual(check.json.requirements.map((r) => r.kind).sort(), ['brand', 'caller_id']);
    const made = await shareWorkflow(a, wf, { visibility: 'unlisted' }); assert.equal(made.status, 201, made.text);
    const version = t.app.core.db.table('marketplace_versions').find((v) => v.listing_id === made.json.listing.id)[0];
    const call = version.definition.nodes.find((n) => n.type === 'place_call').config; assert.equal(call.callerId, ''); assert.equal(call.spokenName, ''); assert.equal(call.greeting, '');
    assert.equal(JSON.stringify(version.definition).includes('8809600000000') || JSON.stringify(version.definition).includes('এসিএমই'), false);
    assert.ok(version.requirements.every((r) => r.optional === true));
  } finally { await t.close(); }
});

test('an unlisted listing is live at once, found only with its share code, and installs with it', async () => {
  const t = await startSaasApp();
  try {
    const a = await newOwner(t, 'a@acme.test', 'Alpha'); const b = await newOwner(t, 'b@beta.test', 'Beta'); const wf = await publishedWorkflow(t, a);
    const made = await shareWorkflow(a, wf, { visibility: 'unlisted' }); assert.equal(made.json.listing.status, 'published'); const code = made.json.listing.shareCode; assert.match(code, /^[A-Za-z0-9]{9,}$/); const id = made.json.listing.id;
    assert.equal(t.app.core.db.table('marketplace_versions').find((v) => v.listing_id === id)[0].status, 'published');
    assert.equal((await b.client.get(`${M(b)}?publisher=community`)).json.total, 0, 'never listed'); assert.equal((await b.client.get(`${M(b)}/listings/${id}`)).status, 404);
    assert.equal((await b.client.get(`${M(b)}/listings/${id}?shareCode=wrong`)).status, 404);
    const seen = await b.client.get(`${M(b)}/listings/${id}?shareCode=${code}`); assert.equal(seen.status, 200); assert.equal(seen.json.listing.shareCode, null, 'the code is shown to the publisher only');
    assert.equal((await b.client.post(`${M(b)}/listings/${id}/install`, {})).status, 404); const ok = await b.client.post(`${M(b)}/listings/${id}/install`, { shareCode: code }); assert.equal(ok.status, 201, ok.text);
    assert.equal((await a.client.get(`${M(a)}?publisher=mine`)).json.items[0].shareCode, code);
    assert.equal((await t.admin.get(`${ADMIN}/queue`)).json.waiting.length, 0, 'unlisted listings do not wait for review');
  } finally { await t.close(); }
});

test('versions: the same workflow twice is refused, a changed one waits for review while the old one stays installable', async () => {
  const t = await startSaasApp();
  try {
    const a = await newOwner(t, 'a@acme.test', 'Alpha'); const b = await newOwner(t, 'b@beta.test', 'Beta'); const wf = await publishedWorkflow(t, a);
    const id = (await shareWorkflow(a, wf)).json.listing.id; await t.admin.post(`${ADMIN}/listings/${id}/versions/${(await t.admin.get(`${ADMIN}/queue`)).json.waiting[0].versionId}/decision`, { decision: 'approve' });
    assert.equal((await a.client.post(`${M(a)}/listings/${id}/versions`, { workflowId: wf })).status, 409, 'nothing changed');
    await republish(a, wf, (d) => { d.nodes.find((n) => n.id === 'notice').config.text += ' We hope you enjoy it.'; });
    const v2 = await a.client.post(`${M(a)}/listings/${id}/versions`, { workflowId: wf, changelog: 'Friendlier ending' }); assert.equal(v2.status, 201, v2.text); assert.match(v2.json.message, /current version stays available/);
    assert.equal((await a.client.post(`${M(a)}/listings/${id}/versions`, { workflowId: wf })).status, 409, 'one version waits at a time');
    const listing = (await b.client.get(`${M(b)}/listings/${id}`)).json; assert.equal(listing.listing.latestVersion, 1); assert.equal(listing.versions.length, 1);
    assert.equal((await b.client.post(`${M(b)}/listings/${id}/install`, {})).status, 201, 'version 1 can still be installed');
    const waiting = (await t.admin.get(`${ADMIN}/queue`)).json.waiting[0]; assert.equal(waiting.version, 2); assert.equal(waiting.differences.changed[0].id, 'notice'); assert.equal(waiting.differences.changed[0].wording, true);
    await t.admin.post(`${ADMIN}/listings/${id}/versions/${waiting.versionId}/decision`, { decision: 'approve' });
    assert.equal((await b.client.get(`${M(b)}/listings/${id}`)).json.updateAvailable, true); assert.equal((await b.client.get(`${M(b)}/installs`)).json.items[0].latestVersion, 2);
  } finally { await t.close(); }
});

test('a shared version does not change when the publisher edits the workflow afterwards', async () => {
  const t = await startSaasApp();
  try {
    const a = await newOwner(t, 'a@acme.test', 'Alpha'); const wf = await publishedWorkflow(t, a);
    const id = (await shareWorkflow(a, wf, { visibility: 'unlisted' })).json.listing.id; const before = JSON.stringify(t.app.core.db.table('marketplace_versions').find((v) => v.listing_id === id)[0].definition);
    await republish(a, wf, (d) => { d.nodes.find((n) => n.id === 'notice').config.text = '{greeting}। আমরা {business_name} থেকে কল করছি। সম্পূর্ণ নতুন কথা।'; });
    assert.equal(JSON.stringify(t.app.core.db.table('marketplace_versions').find((v) => v.listing_id === id)[0].definition), before);
  } finally { await t.close(); }
});

test('delisting: by the publisher it can be undone, by the platform it needs a reason and only the platform can undo it', async () => {
  const t = await startSaasApp();
  try {
    const a = await newOwner(t, 'a@acme.test', 'Alpha'); const b = await newOwner(t, 'b@beta.test', 'Beta'); const wf = await publishedWorkflow(t, a);
    const id = (await shareWorkflow(a, wf)).json.listing.id; await t.admin.post(`${ADMIN}/listings/${id}/versions/${(await t.admin.get(`${ADMIN}/queue`)).json.waiting[0].versionId}/decision`, { decision: 'approve' });
    const inst = await b.client.post(`${M(b)}/listings/${id}/install`, {}); assert.equal(inst.status, 201);
    assert.equal((await a.client.post(`${M(a)}/listings/${id}/delist`, {})).json.listing.status, 'delisted');
    assert.equal((await b.client.post(`${M(b)}/listings/${id}/install`, {})).status, 404, 'closed to new installs'); assert.equal((await b.client.get(`${M(b)}?publisher=community`)).json.total, 0);
    assert.equal((await b.client.get(`/businesses/${b.businessId}/workflows/${inst.json.workflow.id}`)).status, 200, 'the copy that was installed is not touched');
    assert.equal((await a.client.post(`${M(a)}/listings/${id}/delist`, {})).status, 409);
    assert.equal((await a.client.post(`${M(a)}/listings/${id}/relist`, {})).json.listing.status, 'published');
    assert.equal((await t.admin.post(`${ADMIN}/listings/${id}/delist`, { note: 'x' })).status, 422, 'a few words of reason at least');
    const gone = await t.admin.post(`${ADMIN}/listings/${id}/delist`, { note: 'Misleading description of what the workflow does' }); assert.equal(gone.json.listing.status, 'delisted');
    assert.equal(notices(t, a, /delisted/).length, 1);
    assert.equal((await a.client.post(`${M(a)}/listings/${id}/relist`, {})).status, 409, 'the platform team decided');
    assert.equal((await t.admin.post(`${ADMIN}/listings/${id}/restore`, {})).json.listing.status, 'published');
    const official = t.app.core.db.table('marketplace_listings').find((l) => l.slug === 'order-confirmation')[0];
    assert.equal((await t.admin.post(`${ADMIN}/listings/${official.id}/delist`, { note: 'Not allowed to do this' })).status, 409, 'official listings are not delisted by hand');
    assert.equal((await t.admin.post(`${ADMIN}/listings/${official.id}/feature`, { featured: false })).json.listing.featured, false);
  } finally { await t.close(); }
});

test('reviews: only after installing, one per workspace, averaged, private data refused, and the platform can hide one', async () => {
  const t = await startSaasApp();
  try {
    const a = await newOwner(t, 'a@acme.test', 'Alpha'); const b = await newOwner(t, 'b@beta.test', 'Beta'); const c = await newOwner(t, 'c@gamma.test', 'Gamma');
    const wf = await publishedWorkflow(t, a); const id = (await shareWorkflow(a, wf)).json.listing.id;
    await t.admin.post(`${ADMIN}/listings/${id}/versions/${(await t.admin.get(`${ADMIN}/queue`)).json.waiting[0].versionId}/decision`, { decision: 'approve' });
    assert.equal((await b.client.put(`${M(b)}/listings/${id}/review`, { rating: 5 })).status, 409, 'install first');
    await b.client.post(`${M(b)}/listings/${id}/install`, {}); await c.client.post(`${M(c)}/listings/${id}/install`, {});
    assert.equal((await a.client.put(`${M(a)}/listings/${id}/review`, { rating: 5 })).status, 409, 'not your own');
    assert.equal((await b.client.put(`${M(b)}/listings/${id}/review`, { rating: 6 })).status, 422); assert.equal((await b.client.put(`${M(b)}/listings/${id}/review`, { rating: 3, text: 'Call me on 01712345678' })).status, 422);
    assert.deepEqual((await b.client.put(`${M(b)}/listings/${id}/review`, { rating: 4, text: 'Worked for us.' })).json.rating, { count: 1, average: 4, score: 3.625 });
    const second = await c.client.put(`${M(c)}/listings/${id}/review`, { rating: 5 }); assert.equal(second.json.rating.average, 4.5); assert.equal(second.json.rating.count, 2);
    assert.equal((await b.client.put(`${M(b)}/listings/${id}/review`, { rating: 2, text: 'Changed my mind' })).json.rating.average, 3.5, 'one review per workspace; a new one replaces it');
    const list = (await c.client.get(`${M(c)}/listings/${id}/reviews`)).json; assert.equal(list.total, 2); assert.equal(list.items.filter((r) => r.mine).length, 1); assert.ok(list.items.every((r) => r.verifiedInstall)); assert.ok(!JSON.stringify(list).includes('Beta'), 'reviewers are not named');
    assert.equal((await b.client.get(`${M(b)}/listings/${id}`)).json.myReview.rating, 2);
    const row = t.app.core.db.table('marketplace_reviews').find((r) => r.business_id === b.businessId)[0];
    assert.equal((await t.admin.post(`${ADMIN}/reviews/${row.id}/hide`, { reason: 'Abusive' })).json.hidden, true);
    assert.deepEqual((await c.client.get(`${M(c)}/listings/${id}/reviews`)).json.rating, { count: 1, average: 5, score: 3.875 }); assert.equal((await t.admin.post(`${ADMIN}/reviews/${row.id}/hide`, { reason: 'Abusive' })).status, 409);
    assert.equal((await c.client.delete(`${M(c)}/listings/${id}/review`)).json.rating.count, 0); assert.equal((await c.client.delete(`${M(c)}/listings/${id}/review`)).status, 404);
    assert.equal(t.app.core.db.table('marketplace_listings').get(id).rating_count, 0);
  } finally { await t.close(); }
});

test('reports: one open report per workspace, three workspaces hide a public listing until a reviewer looks, a decision restores or removes it', async () => {
  const t = await startSaasApp();
  try {
    const a = await newOwner(t, 'a@acme.test', 'Alpha'); const others = []; for (const n of ['b', 'c', 'd', 'e']) others.push(await newOwner(t, `${n}@${n}.test`, `Org ${n}`));
    const wf = await publishedWorkflow(t, a); const id = (await shareWorkflow(a, wf)).json.listing.id;
    await t.admin.post(`${ADMIN}/listings/${id}/versions/${(await t.admin.get(`${ADMIN}/queue`)).json.waiting[0].versionId}/decision`, { decision: 'approve' });
    const [b, c, d, e] = others;
    assert.equal((await a.client.post(`${M(a)}/listings/${id}/report`, { reason: 'spam' })).status, 409, 'not your own listing');
    assert.equal((await b.client.post(`${M(b)}/listings/${id}/report`, { reason: 'bogus' })).status, 422);
    assert.equal((await b.client.post(`${M(b)}/listings/${id}/report`, { reason: 'misleading', detail: 'It does not do what it says' })).status, 201);
    assert.equal((await b.client.post(`${M(b)}/listings/${id}/report`, { reason: 'spam' })).status, 409, 'one open report each');
    assert.equal((await c.client.post(`${M(c)}/listings/${id}/report`, { reason: 'broken' })).json.hidden, false);
    assert.equal((await d.client.post(`${M(d)}/listings/${id}/report`, { reason: 'unsafe_wording' })).json.hidden, true, 'the third workspace hides it');
    assert.equal((await e.client.get(`${M(e)}?publisher=community`)).json.total, 0); assert.equal((await e.client.post(`${M(e)}/listings/${id}/install`, {})).status, 404);
    const queue = (await t.admin.get(`${ADMIN}/queue`)).json; assert.equal(queue.hidden.length, 1); assert.equal(queue.openReports, 3);
    const reports = (await t.admin.get(`${ADMIN}/reports`)).json.items; assert.equal(reports.length, 3);
    assert.equal((await t.admin.post(`${ADMIN}/reports/${reports[0].id}/resolve`, { resolution: 'dismissed' })).status, 200);
    assert.equal((await t.admin.get(`${ADMIN}/queue`)).json.hidden.length, 1, 'still two open');
    await t.admin.post(`${ADMIN}/reports/${reports[1].id}/resolve`, { resolution: 'dismissed' });
    assert.equal((await t.admin.post(`${ADMIN}/reports/${reports[2].id}/resolve`, { resolution: 'actioned', delist: true })).status, 422, 'delisting needs a reason');
    const done = await t.admin.post(`${ADMIN}/reports/${reports[2].id}/resolve`, { resolution: 'actioned', delist: true, note: 'Confirmed by the reviewer: misleading' }); assert.equal(done.status, 200, done.text);
    assert.equal(t.app.core.db.table('marketplace_listings').get(id).status, 'delisted'); assert.equal((await t.admin.post(`${ADMIN}/reports/${reports[2].id}/resolve`, { resolution: 'dismissed' })).status, 409);
    const detail = (await t.admin.get(`${ADMIN}/listings/${id}`)).json; assert.equal(detail.reports.length, 3); assert.equal(detail.versions[0].wording.length > 0, true);
  } finally { await t.close(); }
});

test('a voice script pack: shared from a language, installed as drafts into a workspace that turned the language on', async () => {
  const t = await startSaasApp();
  try {
    const a = await newOwner(t, 'a@acme.test', 'Alpha'); const b = await newOwner(t, 'b@beta.test', 'Beta');
    await a.client.post(`/businesses/${a.businessId}/languages/ctg/enable`, {});
    const body = { kind: 'script_pack', language: 'ctg', title: 'Chittagonian prompts, softer', summary: 'Softer wording for the order confirmation prompts', category: 'voice_scripts', tags: ['chittagonian', 'prompts'], visibility: 'public' };
    const same = await a.client.post(`${M(a)}/check`, { kind: 'script_pack', language: 'ctg' }); assert.equal(same.json.ok, false); assert.match(same.json.problems[0], /built-in wording/);
    const draft = await a.client.post(`/businesses/${a.businessId}/voice/prompts`, { slot: 'goodbye', language: 'ctg', text: 'ধন্যবাদ। আল্লাহ হাফেজ।', mode: 'tts' });
    await a.client.post(`/businesses/${a.businessId}/voice/prompts/${draft.json.prompt.id}/publish`, {});
    assert.equal((await a.client.post(`${M(a)}/check`, { kind: 'script_pack', language: 'ctg' })).json.ok, true);
    const made = await a.client.post(`${M(a)}/listings`, body); assert.equal(made.status, 201, made.text); assert.deepEqual(made.json.listing.languages, ['ctg']);
    const id = made.json.listing.id; const waiting = (await t.admin.get(`${ADMIN}/queue`)).json.waiting[0]; assert.equal(waiting.wording.length, 13); assert.ok(waiting.wording.some((w) => w.text === 'ধন্যবাদ। আল্লাহ হাফেজ।'));
    await t.admin.post(`${ADMIN}/listings/${id}/versions/${waiting.versionId}/decision`, { decision: 'approve' });
    assert.equal((await b.client.post(`${M(b)}/listings/${id}/install`, {})).status, 409, 'Beta has not turned Chittagonian on');
    assert.equal((await b.client.post(`${M(b)}/listings/${id}/install`, { parameters: { x: 1 } })).status, 409);
    await b.client.post(`/businesses/${b.businessId}/languages/ctg/enable`, {});
    assert.equal((await b.client.post(`${M(b)}/listings/${id}/install`, { parameters: { x: 1 } })).status, 422, 'a script pack has no settings');
    const inst = await b.client.post(`${M(b)}/listings/${id}/install`, {}); assert.equal(inst.status, 201, inst.text); assert.equal(inst.json.scriptsCreated, 13); assert.equal(inst.json.workflow, null);
    const drafts = t.app.core.db.table('voice_scripts').find((s) => s.business_id === b.businessId && s.language === 'ctg' && s.status === 'draft'); assert.equal(drafts.length, 13); assert.ok(drafts.every((s) => /From the marketplace/.test(s.note)));
    assert.equal(drafts.find((s) => s.slot === 'goodbye').text, 'ধন্যবাদ। আল্লাহ হাফেজ।');
    assert.equal(t.app.core.db.table('voice_scripts').find((s) => s.business_id === b.businessId && s.language === 'ctg' && s.status === 'published').length, 13, 'what was live is untouched');
  } finally { await t.close(); }
});

test('a workspace can have only so many listings', async () => {
  const t = await startSaasApp();
  try {
    const a = await newOwner(t, 'a@acme.test', 'Alpha'); const wf = await publishedWorkflow(t, a);
    const table = t.app.core.db.table('marketplace_listings'); const template = table.find((l) => l.slug === 'order-confirmation')[0];
    await t.live(async () => { for (let i = 0; i < 20; i += 1) table.insert({ ...template, id: crypto.randomUUID(), slug: `filler-${i}`, publisher_type: 'business', publisher_business_id: a.businessId }); });
    const r = await shareWorkflow(a, wf); assert.equal(r.status, 402); assert.equal(r.json.error.code, 'PLAN_LIMIT_REACHED');
  } finally { await t.close(); }
});
