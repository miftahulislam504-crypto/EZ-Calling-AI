import { createHmac } from 'node:crypto';
import { startTestApp, createOwner } from './test-app.mjs';
import { fastWebhooks, mfaOff, settle } from './integration-fixtures.mjs';

export { mfaOff, settle, fastWebhooks };

export const startConnectorApp = (env = {}) => startTestApp({ env: { ...fastWebhooks, ...env } });

export async function setupConnectors(t, { email = 'owner@acme.test', workspace = 'Acme Store' } = {}) {
  const owner = await createOwner(t, email, { workspace });
  const businessId = owner.businessId;
  const base = `/businesses/${businessId}`;
  const create = async (body) => {
    const r = await owner.client.post(`${base}/connectors`, { environment: 'test', ...body });
    if (r.status !== 201) throw new Error(`connector failed: ${r.status} ${r.text}`);
    return { connector: r.json.connector, secret: r.json.signingSecret };
  };
  return { owner, businessId, base, create };
}

export const sign = {
  hmac: (secret, raw, encoding = 'hex') => createHmac('sha256', secret).update(raw).digest(encoding),
};

/** Post a request to a connector's public address like another system would. `signature` can be a header object, or null to send none. */
export async function sendInbound(t, connector, { body, raw, headers = {}, signature = null, contentType = 'application/json' } = {}) {
  const text = raw ?? JSON.stringify(body);
  const res = await fetch(`${t.base}/api/v1/connector-inbound/${connector.id}`, { method: 'POST', headers: { 'content-type': contentType, ...(signature ?? {}), ...headers }, body: text });
  const out = await res.text();
  let json = null; try { json = out ? JSON.parse(out) : null; } catch { /* not JSON */ }
  return { status: res.status, headers: res.headers, json, text: out };
}

export const wooSample = (id = 727, over = {}) => ({
  id, status: 'processing', currency: 'BDT', date_created_gmt: '2026-12-15T10:00:00', total: '1200.00',
  billing: { first_name: 'Rahim', last_name: 'Uddin', phone: '01711000001' }, line_items: [{ name: 'Product A', quantity: 2, sku: 'SKU-A', price: 600 }], ...over,
});

/** A WooCommerce style signed delivery. */
export function wooDelivery(secret, body, { topic = 'order.created', delivery = `wc-${Math.random().toString(36).slice(2, 9)}` } = {}) {
  const raw = JSON.stringify(body);
  return { raw, headers: { 'x-wc-webhook-topic': topic, 'x-wc-webhook-delivery-id': delivery, 'x-wc-webhook-signature': sign.hmac(secret, raw, 'base64') } };
}
