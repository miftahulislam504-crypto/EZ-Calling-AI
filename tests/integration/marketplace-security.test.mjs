import test from 'node:test';
import assert from 'node:assert/strict';
import { startSaasApp, newOwner, addMember, publishedWorkflow, listingBody } from '../helpers/market-fixtures.mjs';
import { BUSINESS_ROLES, ROLES, roleHasPermission, SDKS } from '../../packages/contracts/src/index.mjs';

const NOBODY = '00000000-0000-4000-8000-000000000000';

/** Who may browse, install, share and moderate, and that one workspace can never reach another's listings, installs or languages. */
test('every route of the marketplace and languages is checked against the role, for every role', async () => {
  const t = await startSaasApp();
  try {
    const clients = {}; let n = 0;
    for (const role of BUSINESS_ROLES) {
      n += 1; const owner = await newOwner(t, `o${n}@org${n}.test`, `Org ${n}`);
      clients[role] = role === ROLES.BUSINESS_OWNER ? { client: owner.client, businessId: owner.businessId } : { client: await addMember(t, owner, `m${n}@org${n}.test`, role), businessId: owner.businessId };
    }
    const routes = [
      ['workflows.read', 'get', (b) => `/businesses/${b}/marketplace`], ['workflows.read', 'get', (b) => `/businesses/${b}/marketplace/installs`], ['marketplace.publish', 'get', (b) => `/businesses/${b}/marketplace/mine`],
      ['marketplace.publish', 'post', (b) => `/businesses/${b}/marketplace/check`, { kind: 'workflow', workflowId: NOBODY }], ['marketplace.publish', 'post', (b) => `/businesses/${b}/marketplace/listings`, listingBody(NOBODY)],
      ['marketplace.publish', 'post', (b) => `/businesses/${b}/marketplace/listings/${NOBODY}/versions`, {}], ['marketplace.publish', 'post', (b) => `/businesses/${b}/marketplace/listings/${NOBODY}/delist`, {}],
      ['workflows.manage', 'post', (b) => `/businesses/${b}/marketplace/listings/${NOBODY}/install`, {}], ['workflows.manage', 'post', (b) => `/businesses/${b}/marketplace/installs/${NOBODY}/update`, {}],
      ['workflows.manage', 'put', (b) => `/businesses/${b}/marketplace/listings/${NOBODY}/review`, { rating: 5 }], ['workflows.manage', 'post', (b) => `/businesses/${b}/marketplace/listings/${NOBODY}/report`, { reason: 'spam' }],
      ['voice.read', 'get', (b) => `/businesses/${b}/languages`], ['workflows.read', 'get', (b) => `/businesses/${b}/languages/coverage`], ['voice.read', 'get', (b) => `/businesses/${b}/languages/explain?language=en`],
      ['languages.manage', 'post', (b) => `/businesses/${b}/languages/en/enable`, {}], ['languages.manage', 'put', (b) => `/businesses/${b}/languages/settings`, { useCustomerLanguage: true }],
      ['languages.manage', 'post', (b) => `/businesses/${b}/languages/syl/review`, { reviewerName: 'Rahim Uddin', confirmed: true }],
    ];
    for (const role of BUSINESS_ROLES) for (const [permission, method, path, body] of routes) {
      const { client, businessId } = clients[role]; const r = await client[method](path(businessId), body); const allowed = roleHasPermission(role, permission);
      if (allowed) assert.notEqual(r.status, 403, `${role} may ${method} ${path(':b')} (${permission}) but got ${r.status}`); else assert.equal(r.status, 403, `${role} must not ${method} ${path(':b')} (${permission}) but got ${r.status}`);
    }
    // the cases that matter most, spelled out
    assert.equal(roleHasPermission(ROLES.BUSINESS_ADMIN, 'marketplace.publish'), true); assert.equal(roleHasPermission(ROLES.CAMPAIGN_MANAGER, 'marketplace.publish'), false, 'sharing outward is for owners and admins');
    assert.equal(roleHasPermission(ROLES.CAMPAIGN_MANAGER, 'workflows.manage'), true); assert.equal(roleHasPermission(ROLES.ANALYST, 'workflows.manage'), false);
    assert.equal(roleHasPermission(ROLES.CAMPAIGN_MANAGER, 'languages.manage'), false, 'signing off a language is for owners and admins');
  } finally { await t.close(); }
});

test('the platform review routes are for the platform team only', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const L = '00000000-0000-4000-8000-000000000001';
    const calls = [['get', '/admin/marketplace/queue'], ['get', '/admin/marketplace/listings'], ['get', `/admin/marketplace/listings/${L}`], ['post', `/admin/marketplace/listings/${L}/versions/${L}/decision`, { decision: 'approve' }], ['post', `/admin/marketplace/listings/${L}/delist`, { note: 'no good' }], ['post', `/admin/marketplace/listings/${L}/restore`, {}], ['post', `/admin/marketplace/listings/${L}/feature`, { featured: true }], ['post', `/admin/marketplace/reviews/${L}/hide`, { reason: 'abuse' }], ['get', '/admin/marketplace/reports'], ['post', `/admin/marketplace/reports/${L}/resolve`, { resolution: 'dismissed' }]];
    const anonymous = t.client();
    for (const [method, path, body] of calls) {
      assert.equal((await o.client[method](path, body)).status, 403, `a workspace owner cannot ${method} ${path}`);
      assert.equal((await anonymous[method](path, body)).status, 401, `nobody signed in cannot ${method} ${path}`);
      assert.notEqual((await t.admin[method](path, body)).status, 403, `the platform administrator may ${method} ${path}`);
    }
    assert.equal((await anonymous.get('/businesses/x/marketplace')).status, 401);
  } finally { await t.close(); }
});

test('one workspace cannot change, delist, update or read what belongs to another', async () => {
  const t = await startSaasApp();
  try {
    const a = await newOwner(t, 'a@acme.test', 'Alpha'); const b = await newOwner(t, 'b@beta.test', 'Beta'); const wf = await publishedWorkflow(t, a);
    const made = await a.client.post(`/businesses/${a.businessId}/marketplace/listings`, listingBody(wf, { visibility: 'unlisted' })); const id = made.json.listing.id; const code = made.json.listing.shareCode;
    const inst = await a.client.post(`/businesses/${a.businessId}/marketplace/listings/${id}/install`, { environment: 'test' });
    const BM = `/businesses/${b.businessId}/marketplace`;
    assert.equal((await b.client.post(`${BM}/listings/${id}/delist`, {})).status, 404); assert.equal((await b.client.post(`${BM}/listings/${id}/versions`, { workflowId: wf })).status, 404, 'Beta cannot add versions to Alpha\'s listing');
    assert.equal((await b.client.post(`${BM}/installs/${inst.json.install.id}/update`, {})).status, 404); assert.equal((await b.client.get(`${BM}/installs`)).json.items.length, 0);
    assert.equal((await b.client.get(`/businesses/${a.businessId}/marketplace/installs`)).status, 404, 'a path with another workspace\'s id');
    assert.equal((await b.client.post(`${BM}/check`, { kind: 'workflow', workflowId: wf })).status, 404, 'Beta cannot share Alpha\'s workflow');
    assert.equal((await b.client.post(`${BM}/listings`, listingBody(wf))).status, 404);
    assert.equal((await b.client.get(`${BM}/listings/${id}`)).status, 404); assert.equal((await b.client.get(`${BM}/listings/${id}?shareCode=${code}`)).status, 200, 'the share code is the key to an unlisted listing');
    assert.equal(JSON.stringify((await b.client.get(`${BM}/listings/${id}?shareCode=${code}`)).json).includes(code), false, 'and it is not repeated back to Beta');
    assert.equal(t.app.core.db.table('marketplace_versions').find((v) => v.listing_id === id).length, 1, 'nothing was added');
    assert.equal(t.app.core.db.table('marketplace_listings').get(id).status, 'published');
  } finally { await t.close(); }
});

test('the public SDK catalogue is open and honest about what has been run', async () => {
  const t = await startSaasApp();
  try {
    const r = await t.client().get('/public/sdks'); assert.equal(r.status, 200);
    assert.deepEqual(r.json.items.map((s) => s.id), ['node', 'python', 'php']); assert.equal(r.json.apiVersion, 'v1'); assert.match(r.json.note, /Preview release/); assert.equal(r.json.items.find((s) => s.id === 'php').tested, false);
    assert.deepEqual(r.json.items.map((s) => s.version), SDKS.map((s) => s.version)); assert.ok(r.json.features.length >= 6 && r.json.policy.length >= 3);
    assert.match(r.headers.get('cache-control'), /max-age=300/);
  } finally { await t.close(); }
});
