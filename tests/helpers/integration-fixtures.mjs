import { createOwner } from './test-app.mjs';

export const mfaOff = { REQUIRE_MFA_FOR_PRIVILEGED: 'false' };

/** Environment for tests that exercise webhook delivery quickly: tiny backoff and a local receiver allowed. */
export const fastWebhooks = { ...mfaOff, WEBHOOK_BACKOFF_BASE_MS: '1000', WEBHOOK_TIMEOUT_MS: '2000', WEBHOOK_MAX_ATTEMPTS: '4', WEBHOOK_CIRCUIT_THRESHOLD: '1000' };

/** A workspace with one website and one API key in the given environment. */
export async function setupIntegration(t, { environment = 'test', email = 'owner@acme.test', workspace = 'Acme Store', scopes } = {}) {
  const owner = await createOwner(t, email, { workspace });
  const businessId = owner.businessId;
  const website = await owner.client.post(`/businesses/${businessId}/websites`, { name: 'Main store', kind: 'website' });
  if (website.status !== 201) throw new Error(`website failed: ${website.status} ${website.text}`);
  const websiteId = website.json.website.id;
  const key = await owner.client.post(`/businesses/${businessId}/api-keys`, { websiteId, name: 'Backend', environment, ...(scopes ? { scopes } : {}) });
  if (key.status !== 201) throw new Error(`key failed: ${key.status} ${key.text}`);
  return { owner, businessId, websiteId, website: website.json.website, signingSecret: website.json.signingSecret, apiKey: key.json.secret, keyInfo: key.json.key };
}

/** Calls the public integration API with a bearer key, like a business backend would. */
export function integrationApi(t, apiKey) {
  const call = async (method, path, { body, headers = {}, rawBody, key = apiKey } = {}) => {
    const h = { ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers };
    if (body !== undefined || rawBody !== undefined) h['content-type'] ??= 'application/json';
    const res = await fetch(`${t.base}/api/v1${path}`, { method, headers: h, body: rawBody ?? (body !== undefined ? JSON.stringify(body) : undefined) });
    const text = await res.text();
    let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    return { status: res.status, headers: res.headers, json, text };
  };
  return { call, get: (p, o) => call('GET', p, o), post: (p, body, o) => call('POST', p, { body, ...o }), patch: (p, body, o) => call('PATCH', p, { body, ...o }) };
}

export const sampleOrder = (overrides = {}) => ({
  order_id: 'ORD-10001', customer: { name: 'Rahim Uddin', phone: '+8801712345678', language: 'bn' }, items: [{ name: 'Product A', quantity: 2 }], total_amount: 1200, currency: 'BDT', ...overrides,
});

export const sampleEvent = (type, data, overrides = {}) => ({ event_id: `evt_${Math.random().toString(36).slice(2, 10)}`, event_type: type, occurred_at: '2026-11-23T09:59:00Z', schema_version: '1.0', data, ...overrides });

/** Run the relay and the queue until nothing more can happen at the current (manual) time. */
export async function settle(t) {
  const quiet = async () => { const stop = Date.now() + 3000; while (t.app.core.queue.stats().active > 0 && Date.now() < stop) await new Promise((r) => setTimeout(r, 5)); };
  for (let i = 0; i < 6; i += 1) {
    await quiet(); // jobs started by the queue's own timer are not awaited by idle()
    await t.services.outbox.relay();
    await t.app.core.queue.idle();
  }
  await quiet();
}
