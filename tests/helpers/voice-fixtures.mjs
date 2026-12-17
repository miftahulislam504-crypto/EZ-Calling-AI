import { integrationApi, mfaOff, sampleEvent, sampleOrder, setupIntegration, settle } from './integration-fixtures.mjs';
import { startTestApp } from './test-app.mjs';

export { mfaOff, sampleEvent, sampleOrder, settle };

/** Sandbox scenario by the last digit of the phone number (see packages/provider-sdk/src/adapters/sandbox.mjs). */
export const phoneFor = (digit, base = '+880171234567') => `${base}${digit}`;

export const voiceEnv = { ...mfaOff, SESSION_IDLE_MINUTES: '20000', PROVIDER_TIMEOUT_MS: '1000', CALL_RECONCILE_AFTER_SECONDS: '0', CALL_RECONCILE_MAX_CHECKS: '3' };

export const startVoiceApp = (env = {}) => startTestApp({ env: { ...voiceEnv, ...env } });

/** Workspace with an integration key, a sandbox provider account and an active test-environment confirmation campaign. */
export async function setupVoice(t, { transferNumber = '+8801999000111', activate = true, campaign = {}, environment = 'test' } = {}) {
  const s = await setupIntegration(t, { environment });
  const { owner, businessId } = s;
  const account = await owner.client.post(`/businesses/${businessId}/provider-accounts`, { environment: 'test', provider: 'sandbox', label: 'Sandbox line', callerId: '+8809600000000' });
  if (account.status !== 201) throw new Error(`provider account failed: ${account.status} ${account.text}`);
  const list = await owner.client.get(`/businesses/${businessId}/campaigns`);
  const testCampaign = list.json.items.find((c) => c.environment === 'test');
  const patch = await owner.client.patch(`/businesses/${businessId}/campaigns/${testCampaign.id}`, { transferNumber, ...campaign });
  if (patch.status !== 200) throw new Error(`campaign patch failed: ${patch.status} ${patch.text}`);
  if (activate) {
    const on = await owner.client.post(`/businesses/${businessId}/campaigns/${testCampaign.id}/status`, { status: 'active' });
    if (on.status !== 200) throw new Error(`activation failed: ${on.status} ${on.text}`);
  }
  const api = integrationApi(t, s.apiKey);
  const accountRow = () => t.services.providers.getById(account.json.account.id);
  const sandbox = () => t.services.providers.adapterFor(accountRow()).sandbox;
  let counter = 0;
  const place = async (digit = 1, overrides = {}) => {
    counter += 1;
    const order = sampleOrder({ order_id: `ORD-${20000 + counter}`, customer: { name: 'Rahim Uddin', phone: phoneFor(digit), language: 'bn' }, ...overrides });
    const r = await api.post('/events', sampleEvent('order.created', order, { event_id: `evt_voice_${counter}_${Math.random().toString(36).slice(2, 7)}`, occurred_at: new Date(t.clock.nowMs() - 30_000).toISOString() }));
    if (r.status !== 202) throw new Error(`order failed: ${r.status} ${r.text}`);
    return { order: r.json.order, orderId: order.order_id, internalId: r.json.order.id ?? r.json.order.internalId };
  };
  const calls = () => t.services.calls.list(businessId, {}).items;
  const detail = (id) => t.services.calls.detail(businessId, id);
  /** Let everything that can happen at the current (manual) time happen: scheduler, workers, simulated provider callbacks, outbox. */
  const drive = async (rounds = 6) => {
    for (let i = 0; i < rounds; i += 1) {
      await t.services.calls.tick();
      await t.app.core.queue.idle();
      await sandbox().idle();
      await settle(t);
    }
  };
  const advance = async (minutes) => { t.clock.advance(minutes * 60_000); await drive(); };
  return { ...s, api, account: account.json.account, webhookSecret: account.json.webhookSecret, campaign: testCampaign, accountRow, sandbox, place, calls, detail, drive, advance };
}

/** Event types written to the outbox for a workspace, in order. */
export const outboxTypes = (t, businessId) => t.app.core.db.table('outbox_events').find((e) => e.business_id === businessId).sort((a, b) => a.created_at.localeCompare(b.created_at)).map((e) => e.event_type);
export const outboxEvents = (t, businessId, type) => t.app.core.db.table('outbox_events').find((e) => e.business_id === businessId && e.event_type === type);
export const orderStatus = (t, businessId, orderId) => t.services.orders.get(businessId, orderId)?.status;
