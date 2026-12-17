import { AppError, PROVIDER_KINDS, assertProviderAdapter, generateSigningSecret, listProviderKinds, newId, secretHint, supportsAllCapabilities, checkNormalizedEvent } from '../../common/platform.mjs';

/**
 * Voice provider accounts and the webhook entry point (plan sections 6.2, 6.3, 7.3). An account binds a workspace and environment to one adapter.
 * The test environment only ever uses the sandbox; the live environment never does. Failures open a circuit breaker so a failing provider is
 * left alone for a while, and a call is only moved to another account when it is certain no call was created.
 */
export function createProvidersService(core) {
  const { db, clock, config, logger, metrics, services } = core;
  const table = db.table('provider_accounts');
  const now = () => clock.now().toISOString();
  const secretBox = () => core.secretBox;
  const ctx = (id, what) => `provider:${id}:${what}`;
  const hooks = metrics.counter('provider_webhooks_total', 'Provider callbacks by outcome', ['outcome']);
  const requests = metrics.counter('provider_requests_total', 'Requests to providers by result', ['result']);
  const circuitOpens = metrics.counter('provider_circuit_opened_total', 'Times a provider circuit breaker opened');
  /** @type {Map<string, any>} */
  const adapters = new Map();

  const owned = (businessId, id) => { const row = table.get(id); return row && row.business_id === businessId ? row : null; };

  const service = {
    kinds: () => listProviderKinds(),

    toPublic: (row) => ({
      id: row.id, environment: row.environment, provider: row.provider, label: row.label, status: row.status, isDefault: row.is_default, callerId: row.caller_id,
      webhookUrl: `${config.publicUrl.replace(/\/$/, '')}/api/v1/provider-webhooks/${row.id}`, webhookHint: row.webhook_hint,
      concurrencyLimit: row.concurrency_limit, rateLimitPerMinute: row.rate_limit_per_minute, ratePerMinuteMinor: row.rate_per_minute_minor, billingIncrementSeconds: row.billing_increment_seconds, attemptFeeMinor: row.attempt_fee_minor, currency: row.currency,
      capabilities: row.capabilities, consecutiveFailures: row.consecutive_failures, circuitOpenUntil: row.circuit_open_until && row.circuit_open_until > now() ? row.circuit_open_until : null,
      lastSuccessAt: row.last_success_at, lastFailureAt: row.last_failure_at, lastError: row.last_error, createdAt: row.created_at, updatedAt: row.updated_at,
    }),

    get: (businessId, id) => owned(businessId, id),
    getById: (id) => table.get(id),
    list: (businessId) => table.find((a) => a.business_id === businessId && a.status !== 'disabled').sort((a, b) => a.created_at.localeCompare(b.created_at)).map(service.toPublic),

    /** The adapter for an account, created once per process and rebuilt when the secret changes. */
    adapterFor(account) {
      const cached = adapters.get(account.id);
      if (cached && cached.sealed === account.webhook_secret_sealed) return cached.adapter;
      const kind = PROVIDER_KINDS[account.provider];
      if (!kind) throw new AppError('CONFLICT', `The adapter for provider "${account.provider}" is not installed`);
      const secret = secretBox().open(account.webhook_secret_sealed, ctx(account.id, 'webhook'));
      const adapter = assertProviderAdapter(kind.create({
        webhookSecrets: [secret], clock: { nowMs: () => clock.nowMs() }, stepDelayMs: 0,
        deliver: ({ rawBody, headers }) => service.handleWebhook({ accountId: account.id, headers, rawBody }),
      }));
      adapters.set(account.id, { sealed: account.webhook_secret_sealed, adapter });
      return adapter;
    },

    async create({ businessId, actorUser, environment, provider, label, callerId, concurrencyLimit = 5, rateLimitPerMinute = 60, ratePerMinuteMinor = 100, billingIncrementSeconds = 60, attemptFeeMinor = 0, currency = 'BDT', isDefault = true, managed = false }) {
      if (environment === 'live' && !managed) { services.billing.assertLiveAllowed(businessId, 'a live provider account'); services.billing.assertFeature(businessId, 'own_provider'); }
      const kind = PROVIDER_KINDS[provider];
      if (!kind) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'provider', message: `must be one of: ${Object.keys(PROVIDER_KINDS).join(', ') || 'none installed'}. A live provider adapter is added after the real-network provider test` }] });
      if (!kind.environments.includes(environment)) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'environment', message: provider === 'sandbox' ? 'The sandbox is only for the test environment. It never places real calls' : `${kind.label} cannot be used in the ${environment} environment` }] });
      return db.transaction(async () => {
        const id = newId();
        const secret = generateSigningSecret();
        const stamp = now();
        let row;
        try {
          row = table.insert({
            id, business_id: businessId, environment, provider, label, status: 'active', is_default: false, caller_id: callerId ?? null, credentials_sealed: null, webhook_secret_sealed: secretBox().seal(secret, ctx(id, 'webhook')), webhook_hint: secretHint(secret),
            concurrency_limit: concurrencyLimit, rate_limit_per_minute: rateLimitPerMinute, rate_per_minute_minor: ratePerMinuteMinor, billing_increment_seconds: billingIncrementSeconds, attempt_fee_minor: attemptFeeMinor, currency,
            capabilities: {}, consecutive_failures: 0, circuit_open_until: null, last_success_at: null, last_failure_at: null, last_error: null, created_by: actorUser.id, created_at: stamp, updated_at: stamp,
          });
        } catch (error) { if (error instanceof AppError && error.code === 'CONFLICT') throw new AppError('CONFLICT', 'A provider account with this name already exists for this environment'); throw error; }
        const adapter = service.adapterFor(row);
        row = table.update(id, { capabilities: { ...adapter.capabilities } });
        const hasDefault = table.count((a) => a.business_id === businessId && a.environment === environment && a.is_default && a.status !== 'disabled') > 0;
        if (isDefault || !hasDefault) service.setDefaultInternal(businessId, environment, id);
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'provider_account.created', targetType: 'provider_account', targetId: id, metadata: { provider, environment, label } });
        return { account: service.toPublic(table.get(id)), webhookSecret: secret };
      });
    },

    setDefaultInternal(businessId, environment, id) {
      for (const a of table.find((x) => x.business_id === businessId && x.environment === environment && x.is_default && x.id !== id)) table.update(a.id, { is_default: false });
      table.update(id, { is_default: true, updated_at: now() });
    },

    async update({ businessId, actorUser, id, patch }) {
      return db.transaction(async () => {
        const row = owned(businessId, id);
        if (!row) throw new AppError('NOT_FOUND', 'Provider account not found');
        const next = {};
        const map = { label: 'label', status: 'status', callerId: 'caller_id', concurrencyLimit: 'concurrency_limit', rateLimitPerMinute: 'rate_limit_per_minute', ratePerMinuteMinor: 'rate_per_minute_minor', billingIncrementSeconds: 'billing_increment_seconds', attemptFeeMinor: 'attempt_fee_minor' };
        for (const [k, col] of Object.entries(map)) if (patch[k] !== undefined) next[col] = patch[k];
        if (patch.status === 'active') Object.assign(next, { consecutive_failures: 0, circuit_open_until: null });
        let updated;
        try { updated = table.update(id, { ...next, updated_at: now() }); } catch (error) { if (error instanceof AppError && error.code === 'CONFLICT') throw new AppError('CONFLICT', 'A provider account with this name already exists for this environment'); throw error; }
        if (patch.isDefault) service.setDefaultInternal(businessId, row.environment, id);
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'provider_account.updated', targetType: 'provider_account', targetId: id, metadata: { fields: Object.keys(patch) } });
        return service.toPublic(table.get(updated.id));
      });
    },

    async rotateWebhookSecret({ businessId, actorUser, id }) {
      return db.transaction(async () => {
        const row = owned(businessId, id);
        if (!row) throw new AppError('NOT_FOUND', 'Provider account not found');
        const secret = generateSigningSecret();
        table.update(id, { webhook_secret_sealed: secretBox().seal(secret, ctx(id, 'webhook')), webhook_hint: secretHint(secret), updated_at: now() });
        adapters.delete(id);
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'provider_account.webhook_secret_rotated', targetType: 'provider_account', targetId: id, metadata: {} });
        return { account: service.toPublic(table.get(id)), webhookSecret: secret };
      });
    },

    /** Check that the adapter can be built and that the provider answers. */
    async test({ businessId, id }) {
      const row = owned(businessId, id);
      if (!row) throw new AppError('NOT_FOUND', 'Provider account not found');
      try {
        const adapter = service.adapterFor(row);
        const status = await adapter.getCallStatus({ clientReference: `connection-check-${newId()}` });
        return { ok: true, provider: adapter.key, capabilities: { ...adapter.capabilities }, detail: status.found === false ? 'The provider answered the status request' : 'The provider answered' };
      } catch (error) { return { ok: false, detail: String(error?.message ?? error).slice(0, 200) }; }
    },

    // ---- selection, breaker

    /**
     * Pick the account for a call: the preferred one, then the default, then any other active account of the same environment, skipping accounts whose
     * circuit is open or whose capacity is used up. `usage(accountId)` returns { active, startedLastMinute }.
     * @returns {{ ok: true, account: any, adapter: any } | { ok: false, reason: 'no_provider' | 'provider_unavailable' | 'capacity', untilMs: number | null }}
     */
    select({ businessId, environment, preferredId = null, requires = ['supportsDtmf'], usage, seed = null, purpose = null }) {
      const nowIso = now();
      const active = table.find((a) => a.business_id === businessId && a.environment === environment && a.status === 'active')
        .sort((a, b) => (a.id === preferredId ? -1 : b.id === preferredId ? 1 : Number(b.is_default) - Number(a.is_default) || a.created_at.localeCompare(b.created_at)));
      // Phase 8: a saved route (plan 6.3) orders and filters the accounts; without one the order above stands
      const routed = services.routing?.rank({ businessId, environment, accounts: active, preferredId, seed, purpose }) ?? null;
      const all = routed ? routed.accounts : active;
      const needs = routed ? [...new Set([...requires, ...routed.requires])] : requires;
      const capable = all.filter((a) => supportsAllCapabilities(a.capabilities, needs));
      if (capable.length === 0) return { ok: false, reason: 'no_provider', untilMs: null };
      let soonest = null; let capacityBlocked = false;
      for (const account of capable) {
        if (account.circuit_open_until && account.circuit_open_until > nowIso) { const t = Date.parse(account.circuit_open_until); soonest = soonest === null ? t : Math.min(soonest, t); continue; }
        const u = usage(account.id);
        if (u.active >= account.concurrency_limit || u.startedLastMinute >= account.rate_limit_per_minute) { capacityBlocked = true; continue; }
        return { ok: true, account, adapter: service.adapterFor(account) };
      }
      if (capacityBlocked) return { ok: false, reason: 'capacity', untilMs: clock.nowMs() + 20_000 };
      return { ok: false, reason: 'provider_unavailable', untilMs: soonest };
    },

    async recordSuccess(accountId) {
      await db.transaction(async () => { const a = table.get(accountId); if (a) table.update(accountId, { consecutive_failures: 0, circuit_open_until: null, last_success_at: now() }); });
      requests.inc({ result: 'ok' });
    },

    async recordFailure(accountId, error, { counts = true } = {}) {
      requests.inc({ result: error?.code === 'timeout' ? 'timeout' : 'error' });
      await db.transaction(async () => {
        const a = table.get(accountId);
        if (!a) return;
        const failures = counts ? a.consecutive_failures + 1 : a.consecutive_failures;
        const open = counts && failures >= config.calls.providerCircuitThreshold;
        if (open) { circuitOpens.inc(); logger.warn('provider circuit opened', { accountId, failures }); }
        table.update(accountId, { consecutive_failures: failures, circuit_open_until: open ? new Date(clock.nowMs() + config.calls.providerCircuitOpenMs).toISOString() : a.circuit_open_until, last_failure_at: now(), last_error: String(error?.message ?? error).slice(0, 300) });
      });
    },

    health(businessId) {
      const accounts = table.find((a) => a.business_id === businessId && a.status !== 'disabled');
      const open = accounts.filter((a) => a.circuit_open_until && a.circuit_open_until > now());
      return { total: accounts.length, active: accounts.filter((a) => a.status === 'active').length, circuitOpen: open.length };
    },

    // ---- webhook entry point (used by the HTTP route and by the sandbox simulator)

    /** Verify, normalise and process one provider callback. Returns an HTTP-ready response in the provider's own control format. */
    async handleWebhook({ accountId, headers, rawBody }) {
      const account = table.get(accountId);
      if (!account || account.status === 'disabled') { hooks.inc({ outcome: 'unknown_account' }); throw new AppError('NOT_FOUND', 'Unknown provider account'); }
      const adapter = service.adapterFor(account);
      let valid = false;
      try { valid = adapter.verifyWebhook({ headers, rawBody }); } catch { valid = false; }
      if (!valid) { hooks.inc({ outcome: 'bad_signature' }); throw new AppError('UNAUTHENTICATED', 'The callback signature is missing or invalid'); }
      let event;
      try { event = adapter.normalizeWebhook({ headers, rawBody }); } catch { hooks.inc({ outcome: 'malformed' }); throw new AppError('BAD_REQUEST', 'The callback could not be read'); }
      const problems = checkNormalizedEvent(event);
      if (problems.length) { hooks.inc({ outcome: 'malformed' }); throw new AppError('BAD_REQUEST', `The callback is not valid: ${problems[0]}`); }
      const result = await services.calls.processProviderEvent({ account, adapter, event });
      hooks.inc({ outcome: result.duplicate ? 'duplicate' : result.applied ? 'applied' : 'ignored' });
      const rendered = adapter.renderControl(result.instructions ?? []);
      return { status: 200, body: rendered.body, contentType: rendered.contentType };
    },
  };
  return service;
}
