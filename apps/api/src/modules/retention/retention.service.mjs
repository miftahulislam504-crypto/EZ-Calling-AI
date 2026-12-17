import { AppError, DEFAULT_RETENTION_POLICY, ERASED_NAME, RETENTION_LIMITS, newId } from '../../common/platform.mjs';
import { paginateNewest } from '../../common/pagination.mjs';

const DAY_MS = 86_400_000;
const OPEN_ORDER_STATUSES = ['PENDING', 'CONFIRMATION_PENDING', 'CANCELLATION_REQUESTED'];
const ACTIVE_CALL_STATES = ['SCHEDULED', 'QUEUED', 'SUBMITTING', 'RINGING', 'ANSWERED', 'IN_PROGRESS', 'TRANSFER_PENDING'];
const REDACTED = Object.freeze({ redacted: true });

/**
 * Data retention, export and erasure (plan 4.4 and 15.2).
 *
 * Retention redacts personal data and keeps the records: the call history, usage ledger and audit log stay intact, so reports and billing still add up.
 * Automatic purging is off until the owner turns it on. Export and erasure work on one customer at a time and are logged as data requests, which hold no
 * personal data themselves. A phone number on the suppression list is kept even after erasure, because the opt-out must keep being honoured.
 */
export function createRetentionService(core) {
  const { db, clock, services, metrics, logger, config } = core;
  const policies = db.table('retention_policies');
  const requests = db.table('data_requests');
  const now = () => clock.now().toISOString();
  const nowMs = () => clock.nowMs();
  const redacted = metrics.counter('retention_records_redacted_total', 'Records redacted by retention or erasure', ['kind']);

  const fromRow = (r) => ({ enabled: r.enabled, eventPayloadDays: r.event_payload_days, orderPersonalDataDays: r.order_personal_data_days, customerInactiveDays: r.customer_inactive_days, lastRunAt: r.last_run_at, lastRunSummary: r.last_run_summary });
  const policyOf = (businessId) => { const row = policies.findOne((p) => p.business_id === businessId); return row ? fromRow(row) : { ...DEFAULT_RETENTION_POLICY, lastRunAt: null, lastRunSummary: null }; };
  const cutoff = (days) => new Date(nowMs() - days * DAY_MS).toISOString();

  /** What the current policy would redact. Counts only; used by the preview and by the real run. */
  function candidates(businessId, policy) {
    const events = db.table('external_events').find((e) => e.business_id === businessId && e.received_at < cutoff(policy.eventPayloadDays) && e.payload && !e.payload.redacted);
    const deliveries = db.table('webhook_deliveries').find((d) => d.business_id === businessId && d.created_at < cutoff(policy.eventPayloadDays) && d.payload && !d.payload.redacted && ['delivered', 'dead', 'cancelled'].includes(d.status));
    const activeCustomers = new Set(db.table('calls').find((c) => c.business_id === businessId && ACTIVE_CALL_STATES.includes(c.status)).map((c) => c.customer_id).filter(Boolean));
    const orders = db.table('orders').find((o) => o.business_id === businessId && o.customer_phone && !OPEN_ORDER_STATUSES.includes(o.status) && (o.last_event_at ?? o.updated_at) < cutoff(policy.orderPersonalDataDays));
    const inactive = db.table('customers').find((c) => c.business_id === businessId && c.name !== ERASED_NAME && !activeCustomers.has(c.id) && (c.last_contacted_at ?? c.updated_at) < cutoff(policy.customerInactiveDays) && c.updated_at < cutoff(policy.customerInactiveDays));
    const connectorPayloads = services.connectors?.countOlder(businessId, cutoff(policy.eventPayloadDays)) ?? 0; // bodies kept with requests from connected systems follow the event payload period
    return { events, deliveries, orders, inactive, connectorPayloads };
  }

  function eraseCustomerRows(businessId, customer) {
    const counts = { customers: 0, orders: 0, calls: 0, aiConversations: 0 };
    const phone = customer.phone;
    // the AI assistant's transcripts and summaries first: they are matched to the customer through calls that still carry the phone number
    counts.aiConversations = services.aiAgent?.redactCustomer(businessId, customer) ?? 0;
    for (const o of db.table('orders').find((x) => x.business_id === businessId && x.customer_phone === phone)) { db.table('orders').update(o.id, { customer_name: ERASED_NAME, customer_phone: null, updated_at: now() }); counts.orders += 1; redacted.inc({ kind: 'order' }); }
    for (const c of db.table('calls').find((x) => x.business_id === businessId && (x.customer_id === customer.id || x.phone === phone) && x.phone)) {
      const snapshot = { ...(c.snapshot ?? {}) };
      if (snapshot.order) snapshot.order = { ...snapshot.order, items: [], customerName: null };
      if (snapshot.sampleOrder) snapshot.sampleOrder = null;
      db.table('calls').update(c.id, { phone: null, snapshot, updated_at: now() }); counts.calls += 1; redacted.inc({ kind: 'call' });
    }
    // workflow runs, messages and tickets that carry this person's details
    services.workflows?.redactCustomer(businessId, customer.id); services.messaging?.redactCustomer(businessId, customer.id); services.tickets?.redactCustomer(businessId, customer.id); services.contactCenter?.redactCustomer(businessId, customer); services.connectors?.redactCustomer(businessId, customer);
    db.table('customers').update(customer.id, { phone: `erased:${customer.id}`, name: ERASED_NAME, phone_verified: false, preferred_window_start: null, preferred_window_end: null, updated_at: now() });
    counts.customers = 1; redacted.inc({ kind: 'customer' });
    return counts;
  }

  const service = {
    policy: (businessId) => ({ ...policyOf(businessId), defaults: { ...DEFAULT_RETENTION_POLICY }, limits: { ...RETENTION_LIMITS } }),

    async updatePolicy({ businessId, actorUser, patch }) {
      const errors = [];
      const next = policyOf(businessId);
      if (patch.enabled !== undefined) next.enabled = Boolean(patch.enabled);
      for (const key of ['eventPayloadDays', 'orderPersonalDataDays', 'customerInactiveDays']) {
        if (patch[key] === undefined) continue;
        if (Number.isInteger(patch[key]) && patch[key] >= RETENTION_LIMITS.minDays && patch[key] <= RETENTION_LIMITS.maxDays) next[key] = patch[key];
        else errors.push({ path: key, message: `must be a whole number of days from ${RETENTION_LIMITS.minDays} to ${RETENTION_LIMITS.maxDays}` });
      }
      if (errors.length) throw new AppError('VALIDATION_FAILED', undefined, { details: errors });
      return db.transaction(async () => {
        const row = policies.findOne((p) => p.business_id === businessId);
        const cols = { enabled: next.enabled, event_payload_days: next.eventPayloadDays, order_personal_data_days: next.orderPersonalDataDays, customer_inactive_days: next.customerInactiveDays, updated_by: actorUser.id, updated_at: now() };
        if (row) policies.update(row.id, cols); else policies.insert({ id: newId(), business_id: businessId, ...cols, last_run_at: null, last_run_summary: null, created_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'retention_policy.updated', targetType: 'retention_policy', targetId: businessId, metadata: { fields: Object.keys(patch) } });
        return service.policy(businessId);
      });
    },

    preview(businessId) {
      const c = candidates(businessId, policyOf(businessId));
      return { eventPayloads: c.events.length, webhookPayloads: c.deliveries.length, orderPersonalData: c.orders.length, inactiveCustomers: c.inactive.length, connectorPayloads: c.connectorPayloads };
    },

    /** Redact what the policy says is old enough. Returns the counts. Runs for one workspace. */
    async run({ businessId, actorUser = null, force = false }) {
      const policy = policyOf(businessId);
      if (!policy.enabled && !force) throw new AppError('CONFLICT', 'Automatic purging is off. Turn it on in the retention policy first');
      return db.transaction(async () => {
        const c = candidates(businessId, policy);
        for (const e of c.events) { db.table('external_events').update(e.id, { payload: REDACTED }); redacted.inc({ kind: 'event_payload' }); }
        for (const d of c.deliveries) { db.table('webhook_deliveries').update(d.id, { payload: REDACTED, updated_at: now() }); redacted.inc({ kind: 'webhook_payload' }); }
        const connectorPayloads = services.connectors?.redactOlder(businessId, cutoff(policy.eventPayloadDays)) ?? 0;
        for (let i = 0; i < connectorPayloads; i += 1) redacted.inc({ kind: 'connector_payload' });
        const orderPhones = new Set(c.orders.map((o) => o.customer_phone));
        let orders = 0; let calls = 0;
        for (const o of c.orders) { db.table('orders').update(o.id, { customer_name: ERASED_NAME, customer_phone: null, updated_at: now() }); orders += 1; redacted.inc({ kind: 'order' }); services.workflows?.redactOrder(businessId, o.id); }
        for (const call of db.table('calls').find((x) => x.business_id === businessId && x.phone && orderPhones.has(x.phone) && !ACTIVE_CALL_STATES.includes(x.status))) {
          const snapshot = { ...(call.snapshot ?? {}) }; if (snapshot.order) snapshot.order = { ...snapshot.order, items: [], customerName: null };
          db.table('calls').update(call.id, { phone: null, snapshot, updated_at: now() }); calls += 1; redacted.inc({ kind: 'call' });
        }
        let customers = 0;
        for (const cust of c.inactive) { eraseCustomerRows(businessId, cust); customers += 1; }
        const summary = { eventPayloads: c.events.length, webhookPayloads: c.deliveries.length, connectorPayloads, orders, calls, customers, at: now() };
        const row = policies.findOne((p) => p.business_id === businessId);
        if (row) policies.update(row.id, { last_run_at: summary.at, last_run_summary: summary, updated_at: now() });
        else policies.insert({ id: newId(), business_id: businessId, enabled: policy.enabled, event_payload_days: policy.eventPayloadDays, order_personal_data_days: policy.orderPersonalDataDays, customer_inactive_days: policy.customerInactiveDays, last_run_at: summary.at, last_run_summary: summary, updated_by: actorUser?.id ?? null, created_at: now(), updated_at: now() });
        await services.audit.record({ businessId, actor: actorUser ? { userId: actorUser.id } : { system: 'retention' }, action: 'retention.run', targetType: 'retention_policy', targetId: businessId, metadata: summary });
        return summary;
      });
    },

    /** The scheduled job: every workspace whose policy is on. */
    async runDue() {
      let runs = 0;
      for (const p of policies.find((x) => x.enabled)) { try { await service.run({ businessId: p.business_id }); runs += 1; } catch (error) { logger.warn('retention run failed', { businessId: p.business_id, err: error.message }); } }
      return runs;
    },

    // ---- one customer: export and erasure

    async exportCustomer({ businessId, customerId, actorUser }) {
      const customer = db.table('customers').get(customerId);
      if (!customer || customer.business_id !== businessId) throw new AppError('NOT_FOUND', 'Customer not found');
      const phone = customer.phone;
      const data = await db.transaction(async () => {
        await services.audit.recordPiiAccess({ businessId, actor: { userId: actorUser.id }, subjectType: 'customer', subjectId: customerId, fields: ['name', 'phone', 'orders', 'calls'], purpose: 'data_export' });
        const out = {
          exportedAt: now(), customer: { name: customer.name, phone: customer.phone, language: customer.language, phoneVerified: customer.phone_verified, createdAt: customer.created_at, lastContactedAt: customer.last_contacted_at },
          consents: db.table('contact_consents').find((c) => c.business_id === businessId && c.customer_id === customerId).map((c) => ({ purpose: c.purpose, status: c.status, basis: c.basis, source: c.source, grantedAt: c.granted_at, withdrawnAt: c.withdrawn_at })),
          suppression: db.table('suppression_entries').find((s) => s.business_id === businessId && s.phone === phone).map((s) => ({ reason: s.reason, scope: s.scope, status: s.status, source: s.source, createdAt: s.created_at, liftedAt: s.lifted_at })),
          orders: db.table('orders').find((o) => o.business_id === businessId && o.customer_phone === phone).map((o) => ({ orderNumber: o.external_order_id, status: o.status, items: o.items, totalMinor: Number(o.total_minor), currency: o.currency, placedAt: o.placed_at })),
          aiConversations: services.aiAgent?.exportForCustomer(businessId, customer) ?? [],
          contactCenter: services.contactCenter?.exportForCustomer(businessId, customer) ?? { notes: [], dispositions: [] },
          calls: db.table('calls').find((c) => c.business_id === businessId && (c.customer_id === customerId || c.phone === phone)).map((c) => ({ id: c.id, purpose: c.purpose, status: c.status, outcome: c.final_outcome, customerResponse: c.customer_response, attempts: c.attempt_count, createdAt: c.created_at })),
        };
        requests.insert({ id: newId(), business_id: businessId, kind: 'export', customer_id: customerId, status: 'completed', requested_by: actorUser.id, summary: { orders: out.orders.length, calls: out.calls.length, consents: out.consents.length }, created_at: now(), completed_at: now() });
        return out;
      });
      return data;
    },

    /** Erase one customer: personal data goes, call history stays without it. Waiting calls are cancelled first; a call in progress blocks it. */
    async eraseCustomer({ businessId, customerId, actorUser }) {
      const customer = db.table('customers').get(customerId);
      if (!customer || customer.business_id !== businessId) throw new AppError('NOT_FOUND', 'Customer not found');
      if (customer.name === ERASED_NAME) throw new AppError('CONFLICT', 'This customer was already erased');
      const live = db.table('calls').find((c) => c.business_id === businessId && (c.customer_id === customerId || c.phone === customer.phone) && ['SUBMITTING', 'RINGING', 'ANSWERED', 'IN_PROGRESS', 'TRANSFER_PENDING'].includes(c.status));
      if (live.length) throw new AppError('CONFLICT', 'A call to this customer is in progress. Erase after it ends');
      return db.transaction(async () => {
        // calls still waiting for this customer are cancelled in the same transaction as the erasure, so none can be dialed in between
        await services.calls.cancelWaitingForPhone({ businessId, phone: customer.phone, reason: 'customer_erased', essentialOnly: false });
        const kept = db.table('suppression_entries').count((s) => s.business_id === businessId && s.phone === customer.phone && s.status === 'active');
        const counts = eraseCustomerRows(businessId, customer);
        requests.insert({ id: newId(), business_id: businessId, kind: 'erasure', customer_id: customerId, status: 'completed', requested_by: actorUser.id, summary: { ...counts, suppressionKept: kept }, created_at: now(), completed_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'customer.erased', targetType: 'customer', targetId: customerId, metadata: { ...counts, suppressionKept: kept } });
        return { erased: true, ...counts, suppressionKept: kept };
      });
    },

    /** @param {string} businessId @param {{ limit?: number, cursor?: string }} [filters] */
    listRequests(businessId, { limit, cursor } = {}) {
      const page = paginateNewest(requests.find((r) => r.business_id === businessId), { limit, cursor });
      return { items: page.items.map((r) => ({ id: r.id, kind: r.kind, customerId: r.customer_id, status: r.status, summary: r.summary, createdAt: r.created_at, completedAt: r.completed_at })), nextCursor: page.nextCursor };
    },

    async start() {
      core.queue.process('ops.retention', async () => { await service.runDue(); });
      await core.queue.repeat('ops.retention', config.ops.retentionIntervalMs);
    },
  };
  return service;
}
