// Phase 7 test fixtures: a SaaS deployment with a platform administrator, workspace owners, verified businesses and seeded live usage.
import { randomUUID } from 'node:crypto';
import { createClient, startTestApp, PASSWORD } from './test-app.mjs';

export { PASSWORD };
export const DAY = 86_400_000;
export const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
export const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(64, 9)]);
export const b64 = (buf) => buf.toString('base64');

/** Start a SaaS API. The first account becomes the platform administrator (super admin). */
export async function startSaasApp(env = {}) {
  const t = await startTestApp({ env: { SAAS_MODE: 'saas', ALLOW_SANDBOX_MAIL: 'true', REQUIRE_MFA_FOR_PRIVILEGED: 'false', ...env } });
  const admin = t.client();
  await admin.register('admin@platform.test', 'Platform Admin');
  t.admin = admin;
  t.live = (fn) => t.app.core.db.transaction(fn);
  t.table = (name) => t.app.core.db.table(name);
  return t;
}

export async function newOwner(t, email, workspace = 'Acme Store') {
  const c = t.client();
  await c.register(email, email.split('@')[0]);
  const created = await c.post('/businesses', { name: workspace });
  if (created.status !== 201) throw new Error(`workspace failed: ${created.status} ${created.text}`);
  await c.refresh();
  return { client: c, businessId: created.json.business.id, email };
}

/** A person with a role in the workspace, added through the existing member route. */
export async function addMember(t, owner, email, role) {
  const c = t.client();
  await c.register(email, email.split('@')[0]);
  const r = await owner.client.post(`/businesses/${owner.businessId}/members`, { email, role });
  if (r.status !== 201) throw new Error(`add member failed: ${r.status} ${r.text}`);
  await c.refresh();
  const sw = await c.post('/session/switch-business', { businessId: owner.businessId });
  if (sw.status !== 200) throw new Error(`switch failed: ${sw.status} ${sw.text}`);
  await c.refresh();
  return c;
}

export const profileBody = (over = {}) => ({ legalName: 'Acme Trading Ltd', businessType: 'private_limited', contactName: 'Rafi Ahmed', contactEmail: 'owner@acme.test', contactPhone: '+8801711000000', city: 'Dhaka', country: 'BD', ...over });
export const docBody = (kind = 'trade_license') => ({ kind, filename: 'licence.pdf', contentType: 'application/pdf', dataBase64: b64(PDF) });

/** Profile, documents, and the platform administrator's approval. */
export async function verifyBusiness(t, owner) {
  const p = await owner.client.put(`/businesses/${owner.businessId}/business-profile`, profileBody({ contactEmail: owner.email }));
  if (p.status !== 200) throw new Error(`profile failed: ${p.status} ${p.text}`);
  const s = await owner.client.post(`/businesses/${owner.businessId}/verification`, { documents: [docBody()] });
  if (s.status !== 201) throw new Error(`verification failed: ${s.status} ${s.text}`);
  const d = await t.admin.post(`/admin/verifications/${s.json.verification.id}/decision`, { decision: 'approved' });
  if (d.status !== 200) throw new Error(`approval failed: ${d.status} ${d.text}`);
  return s.json.verification.id;
}

/** Live usage as the voice, AI and messaging modules would have recorded it. */
export async function seedUsage(t, businessId, { attempts = 0, connectedSeconds = 0, aiSeconds = 0, aiTokens = 0, sms = 0, whatsapp = 0, environment = 'live', costPerAttempt = 0 } = {}) {
  const now = t.clock.now().toISOString();
  await t.app.core.db.transaction(async () => {
    const usage = t.app.core.db.table('usage_records');
    for (let i = 0; i < attempts; i += 1) {
      const attempt = randomUUID();
      usage.insert({ id: randomUUID(), business_id: businessId, environment, call_id: randomUUID(), attempt_id: attempt, provider_account_id: randomUUID(), kind: 'call_attempt', quantity: 1, cost_minor: costPerAttempt, currency: 'BDT', cost_source: 'estimate', occurred_at: now, created_at: now });
      if (i === 0 && connectedSeconds) usage.insert({ id: randomUUID(), business_id: businessId, environment, call_id: randomUUID(), attempt_id: attempt, provider_account_id: randomUUID(), kind: 'connected_seconds', quantity: connectedSeconds, cost_minor: 0, currency: 'BDT', cost_source: 'estimate', occurred_at: now, created_at: now });
    }
    if (!attempts && connectedSeconds) usage.insert({ id: randomUUID(), business_id: businessId, environment, call_id: randomUUID(), attempt_id: randomUUID(), provider_account_id: randomUUID(), kind: 'connected_seconds', quantity: connectedSeconds, cost_minor: 0, currency: 'BDT', cost_source: 'estimate', occurred_at: now, created_at: now });
    const ai = t.app.core.db.table('ai_usage_records');
    if (aiSeconds) ai.insert({ id: randomUUID(), business_id: businessId, environment, conversation_id: randomUUID(), kind: 'conversation_seconds', quantity: aiSeconds, cost_minor: 0, currency: 'BDT', created_at: now });
    if (aiTokens) ai.insert({ id: randomUUID(), business_id: businessId, environment, conversation_id: randomUUID(), kind: 'llm_input_tokens', quantity: aiTokens, cost_minor: 0, currency: 'BDT', created_at: now });
    const messages = t.app.core.db.table('messages');
    for (let i = 0; i < sms + whatsapp; i += 1) messages.insert({ id: randomUUID(), business_id: businessId, environment, channel: i < sms ? 'sms' : 'whatsapp', template_id: null, execution_id: null, customer_id: null, purpose: 'transactional', phone: '+8801700000000', body: 'x', status: 'sent', reason: null, provider: 'sandbox', provider_ref: null, cost_minor: 0, created_at: now, sent_at: now });
  });
}

export const tokenIn = (mail, route) => new RegExp(`/#/${route}/(\\S+)`).exec(mail?.body ?? '')?.[1] ?? null;
export const sandboxMail = (t, to, kind) => t.services.mail.lastSandbox(to, kind);
export { createClient };

/** Move the clock forward and sign the given people in again, because sessions do not last for days. */
export async function advance(t, ms, ...owners) {
  t.clock.advance(ms);
  await t.admin.login('admin@platform.test'); await t.admin.refresh();
  for (const o of owners) { await o.client.login(o.email); await o.client.post('/session/switch-business', { businessId: o.businessId }); await o.client.refresh(); }
}
