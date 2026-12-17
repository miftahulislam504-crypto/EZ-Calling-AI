import { AppError, CAMPAIGN_KINDS, DEFAULT_CONFIRMATION_DELAY_MINUTES, DEFAULT_GREETING, DEFAULT_RETRY_POLICY, newId, normalizePhone } from '../../common/platform.mjs';

const KIND_LABEL = { order_confirmation: 'Order confirmation', workflow: 'Workflow' };
const OWNED_BY_WORKFLOW = 'This campaign belongs to a workflow. Change it on the Workflows page';

/**
 * Campaigns (plan section 4.5, Phase 3 scope): the order confirmation campaign of each environment. A campaign holds the trigger, delay, retry
 * policy, spoken details and transfer number. It starts as a draft; nothing is dialed until it is activated, and activation needs a provider account.
 */
export function createCampaignsService(core) {
  const { db, clock, services } = core;
  const table = db.table('campaigns');
  const now = () => clock.now().toISOString();

  const service = {
    get: (businessId, id) => { const row = table.get(id); return row && row.business_id === businessId ? row : null; },
    /** The active campaign for new orders of an environment, or null. */
    activeFor(businessId, environment, kind = 'order_confirmation') { return table.findOne((c) => c.business_id === businessId && c.environment === environment && c.kind === kind && c.status === 'active'); },
    anyFor(businessId, environment, kind = 'order_confirmation') { return table.findOne((c) => c.business_id === businessId && c.environment === environment && c.kind === kind); },

    toPublic: (c) => ({
      id: c.id, environment: c.environment, kind: c.kind, name: c.name, status: c.status, triggerEvent: c.trigger_event, delayMinutes: c.delay_minutes, maxAttempts: c.max_attempts, retryGaps: c.retry_gaps, essential: c.essential,
      greeting: c.greeting, spokenName: c.spoken_name, transferNumber: c.transfer_number, callerId: c.caller_id, voice: c.voice, settings: c.settings, priority: c.settings?.priority ?? 'normal', providerAccountId: c.provider_account_id,
      activatedAt: c.activated_at, createdAt: c.created_at, updatedAt: c.updated_at,
    }),

    /** Create the draft order confirmation campaign of each environment when none exists. Idempotent. */
    async list(businessId) {
      await db.transaction(async () => {
        const stamp = now();
        for (const environment of ['test', 'live']) {
          if (table.findOne((c) => c.business_id === businessId && c.environment === environment && c.kind === 'order_confirmation')) continue;
          table.insert({
            id: newId(), business_id: businessId, environment, kind: 'order_confirmation', name: `${KIND_LABEL.order_confirmation} (${environment})`, status: 'draft', trigger_event: 'order.created', delay_minutes: DEFAULT_CONFIRMATION_DELAY_MINUTES,
            max_attempts: DEFAULT_RETRY_POLICY.maxAttempts, retry_gaps: { ...DEFAULT_RETRY_POLICY.gapMinutes }, essential: false, greeting: DEFAULT_GREETING, spoken_name: null, transfer_number: null, caller_id: null,
            voice: { id: null, language: 'bn' }, settings: { playTestNotice: false }, provider_account_id: null, created_by: null, created_at: stamp, updated_at: stamp, activated_at: null,
          });
        }
      });
      return table.find((c) => c.business_id === businessId).sort((a, b) => a.environment.localeCompare(b.environment)).map(service.toPublic);
    },

    async update({ businessId, actorUser, id, patch }) {
      const next = {};
      const errors = [];
      if (patch.delayMinutes !== undefined) next.delay_minutes = patch.delayMinutes;
      if (patch.maxAttempts !== undefined) next.max_attempts = patch.maxAttempts;
      if (patch.retryGaps !== undefined) {
        for (const [k, val] of Object.entries(patch.retryGaps)) if (!Object.keys(DEFAULT_RETRY_POLICY.gapMinutes).includes(k) || !Number.isInteger(val) || val < 1 || val > 1440) errors.push({ path: `retryGaps.${k}`, message: 'must be a whole number of minutes from 1 to 1440' });
        next.retry_gaps = patch.retryGaps;
      }
      if (patch.essential !== undefined) next.essential = patch.essential;
      if (patch.greeting !== undefined) next.greeting = patch.greeting;
      if (patch.spokenName !== undefined) next.spoken_name = patch.spokenName || null;
      if (patch.transferNumber !== undefined) {
        if (patch.transferNumber === '') next.transfer_number = null;
        else { const n = normalizePhone(patch.transferNumber); if (n.valid) next.transfer_number = n.e164; else errors.push({ path: 'transferNumber', message: 'must be a valid phone number' }); }
      }
      if (patch.callerId !== undefined) next.caller_id = patch.callerId || null;
      if (patch.voiceId !== undefined) next.voice = { id: patch.voiceId || null, language: 'bn' };
      const settingsPatch = {}; // merged into the stored settings below, so changing one setting keeps the others
      if (patch.playTestNotice !== undefined) settingsPatch.playTestNotice = patch.playTestNotice;
      if (patch.priority !== undefined) settingsPatch.priority = patch.priority;
      if (patch.providerAccountId !== undefined) next.provider_account_id = patch.providerAccountId;
      if (errors.length) throw new AppError('VALIDATION_FAILED', undefined, { details: errors });
      return db.transaction(async () => {
        const row = service.get(businessId, id);
        if (!row) throw new AppError('NOT_FOUND', 'Campaign not found');
        if (row.kind === 'workflow') throw new AppError('CONFLICT', OWNED_BY_WORKFLOW);
        if (Object.keys(settingsPatch).length) next.settings = { ...row.settings, ...settingsPatch };
        if (next.provider_account_id) { const acc = services.providers.get(businessId, next.provider_account_id); if (!acc || acc.environment !== row.environment) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'providerAccountId', message: 'choose a provider account of the same environment' }] }); }
        const updated = table.update(id, { ...next, updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'campaign.updated', targetType: 'campaign', targetId: id, metadata: { fields: Object.keys(patch) } });
        return service.toPublic(updated);
      });
    },

    /** Readiness checks shown before activation. */
    readiness(businessId, row) {
      const accounts = services.providers.list(businessId).filter((a) => a.environment === row.environment && a.status === 'active');
      const checks = [
        { id: 'provider', ok: accounts.length > 0, text: accounts.length ? `${accounts.length} active voice provider account${accounts.length === 1 ? '' : 's'}` : row.environment === 'test' ? 'Add a sandbox provider account in Integrations' : 'Add a live voice provider account in Integrations. No live adapter is installed until the real-network provider test is done' },
        { id: 'transfer', ok: Boolean(row.transfer_number), text: row.transfer_number ? 'Customer care number is set' : 'No customer care number. Pressing 2 will leave a callback request instead of transferring' },
        { id: 'prompts', ok: true, text: 'Prompts use the built-in Bangla wording until you publish your own versions' },
      ];
      return { ready: accounts.length > 0, checks };
    },

    async setStatus({ businessId, actorUser, id, status }) {
      return db.transaction(async () => {
        const row = service.get(businessId, id);
        if (!row) throw new AppError('NOT_FOUND', 'Campaign not found');
        if (row.kind === 'workflow') throw new AppError('CONFLICT', OWNED_BY_WORKFLOW);
        if (status === 'active' && services.workflows?.confirmsOrders(businessId, row.environment)) throw new AppError('CONFLICT', 'An active workflow already confirms orders in this environment. Pause that workflow first, otherwise customers would be called twice');
        if (status === 'active' && !service.readiness(businessId, row).ready) throw new AppError('CONFLICT', 'Add and activate a voice provider account for this environment before activating the campaign');
        if (row.status === status) return service.toPublic(row);
        const updated = table.update(id, { status, activated_at: status === 'active' ? now() : row.activated_at, updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: `campaign.${status === 'active' ? 'activated' : status === 'paused' ? 'paused' : 'moved_to_draft'}`, targetType: 'campaign', targetId: id, metadata: { environment: row.environment } });
        return service.toPublic(updated);
      });
    },
  };
  void CAMPAIGN_KINDS;
  return service;
}
