import { AppError, CONSENT_PURPOSES, maskPhone, newId, normalizePhone } from '../../common/platform.mjs';
import { paginateNewest } from '../../common/pagination.mjs';
import { orderedId } from '../../common/ordered-id.mjs';

/**
 * Customer profiles, consent and suppression (plan sections 4.4, 15.2). Profiles are scoped to one workspace: the same phone number in two
 * workspaces is two unrelated customers and is never merged. Consent is recorded per purpose with its source and time; the latest record wins.
 */
export function createCustomersService(core) {
  const { db, clock, services, metrics } = core;
  const customers = db.table('customers');
  const consents = db.table('contact_consents');
  const suppression = db.table('suppression_entries');
  const now = () => clock.now().toISOString();
  const suppressed = metrics.counter('suppression_entries_total', 'Suppression entries added', ['reason']);

  const phoneOf = (raw) => { const n = normalizePhone(raw); if (!n.valid) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'phone', message: 'must be a valid phone number' }] }); return n.e164; };
  const latestConsent = (businessId, customerId, purpose) => consents.find((c) => c.business_id === businessId && c.customer_id === customerId && c.purpose === purpose)
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))[0] ?? null;

  const service = {
    toPublicConsent: (c) => ({ id: c.id, purpose: c.purpose, status: c.status, basis: c.basis, source: c.source, note: c.note, grantedAt: c.granted_at, withdrawnAt: c.withdrawn_at, createdAt: c.created_at }),
    toPublicSuppression: (s) => ({ id: s.id, phone: maskPhone(s.phone), reason: s.reason, scope: s.scope, source: s.source, note: s.note, status: s.status, createdAt: s.created_at, liftedAt: s.lifted_at }),
    toPublic(row) {
      const consent = Object.fromEntries(CONSENT_PURPOSES.map((p) => { const c = latestConsent(row.business_id, row.id, p); return [p, c ? c.status : 'none']; }));
      return { id: row.id, name: row.name, phone: maskPhone(row.phone), language: row.language, phoneVerified: row.phone_verified, preferredWindow: row.preferred_window_start ? { start: row.preferred_window_start, end: row.preferred_window_end } : null, lastContactedAt: row.last_contacted_at, consent, suppressed: Boolean(service.findSuppression(row.business_id, row.phone)), createdAt: row.created_at };
    },
    get: (businessId, id) => { const row = customers.get(id); return row && row.business_id === businessId ? row : null; },
    findByPhone: (businessId, phone) => customers.findOne((c) => c.business_id === businessId && c.phone === phone),

    /** Create or refresh the customer behind an order and record the consent that came with it. Runs inside the ingestion transaction. */
    upsertFromOrder({ businessId, order, consent, requireExplicitConsent = false }) {
      if (!order.customer_phone) return null;
      const stamp = now();
      let customer = service.findByPhone(businessId, order.customer_phone);
      if (!customer) {
        customer = customers.insert({ id: newId(), business_id: businessId, phone: order.customer_phone, name: order.customer_name, language: order.customer_language ?? 'bn', phone_verified: false, preferred_window_start: null, preferred_window_end: null, last_contacted_at: null, created_at: stamp, updated_at: stamp });
      } else if (customer.name !== order.customer_name || customer.language !== order.customer_language) {
        customer = customers.update(customer.id, { name: order.customer_name, language: order.customer_language ?? customer.language, updated_at: stamp });
      }
      const current = latestConsent(businessId, customer.id, 'transactional');
      if (consent && typeof consent.transactional === 'boolean') {
        const wanted = consent.transactional ? 'granted' : 'withdrawn';
        if (!current || current.status !== wanted) service.writeConsent({ businessId, customerId: customer.id, purpose: 'transactional', status: wanted, basis: 'explicit_checkout', source: `${consent.source ?? 'checkout'}:${order.external_order_id}`, note: consent.text_version ? `Wording version ${consent.text_version}` : null, recordedBy: null, at: consent.recorded_at ?? stamp });
      } else if (!current && !requireExplicitConsent) {
        service.writeConsent({ businessId, customerId: customer.id, purpose: 'transactional', status: 'granted', basis: 'order_relationship', source: `order:${order.external_order_id}`, note: 'The customer placed an order, which is the legal basis for confirming it', recordedBy: null, at: stamp });
      }
      if (consent && typeof consent.promotional === 'boolean') {
        const wanted = consent.promotional ? 'granted' : 'withdrawn';
        const cur = latestConsent(businessId, customer.id, 'promotional');
        if (!cur || cur.status !== wanted) service.writeConsent({ businessId, customerId: customer.id, purpose: 'promotional', status: wanted, basis: 'explicit_checkout', source: `${consent.source ?? 'checkout'}:${order.external_order_id}`, note: null, recordedBy: null, at: consent.recorded_at ?? stamp });
      }
      return customer;
    },

    /**
     * Create or refresh the customer behind a non-order event (a payment, a booking, a callback request) and record the consent that came with it.
     * Without an explicit statement the relationship is recorded as the basis, unless the workspace requires explicit consent. Runs inside a transaction.
     */
    upsertContact({ businessId, name, phone, language = 'bn', consent = null, source, requireExplicitConsent = false }) {
      const n = normalizePhone(phone);
      if (!n.valid) return null;
      const stamp = now();
      let customer = service.findByPhone(businessId, n.e164);
      if (!customer) customer = customers.insert({ id: newId(), business_id: businessId, phone: n.e164, name: name || 'Customer', language, phone_verified: false, preferred_window_start: null, preferred_window_end: null, last_contacted_at: null, created_at: stamp, updated_at: stamp });
      else if ((name && customer.name !== name) || (language && customer.language !== language)) customer = customers.update(customer.id, { name: name || customer.name, language: language || customer.language, updated_at: stamp });
      for (const purpose of ['transactional', 'promotional']) {
        const current = latestConsent(businessId, customer.id, purpose);
        if (consent && typeof consent[purpose] === 'boolean') {
          const wanted = consent[purpose] ? 'granted' : 'withdrawn';
          if (!current || current.status !== wanted) service.writeConsent({ businessId, customerId: customer.id, purpose, status: wanted, basis: 'explicit_api', source: `${consent.source ?? 'event'}:${source}`, note: consent.text_version ? `Wording version ${consent.text_version}` : null, recordedBy: null, at: consent.recorded_at ?? stamp });
        } else if (purpose === 'transactional' && !current && !requireExplicitConsent) {
          service.writeConsent({ businessId, customerId: customer.id, purpose, status: 'granted', basis: 'other', source: `event:${source}`, note: 'The customer has a relationship with the business that this event belongs to', recordedBy: null, at: stamp });
        }
      }
      return customer;
    },

    /** Append a consent record. A new record for the same purpose supersedes the previous one (history is kept). Runs inside a transaction. */
    writeConsent({ businessId, customerId, purpose, status, basis, source, note = null, recordedBy = null, at = now() }) {
      const stamp = now();
      for (const old of consents.find((c) => c.business_id === businessId && c.customer_id === customerId && c.purpose === purpose && !c.withdrawn_at && c.status === 'granted')) {
        if (status === 'withdrawn' || old.status === 'granted') consents.update(old.id, { withdrawn_at: at, updated_at: stamp });
      }
      return consents.insert({ id: orderedId(), business_id: businessId, customer_id: customerId, purpose, status, basis, source: String(source).slice(0, 120), note, recorded_by: recordedBy, granted_at: status === 'granted' ? at : null, withdrawn_at: status === 'withdrawn' ? at : null, created_at: stamp, updated_at: stamp });
    },

    hasConsent(businessId, customerId, purpose, { explicitOnly = false } = {}) { const c = latestConsent(businessId, customerId, purpose); return c?.status === 'granted' && (!explicitOnly || c.basis.startsWith('explicit')); },

    async setConsent({ businessId, customerId, purpose, granted, basis = 'explicit_dashboard', note, actorUser }) {
      return db.transaction(async () => {
        const customer = service.get(businessId, customerId);
        if (!customer) throw new AppError('NOT_FOUND', 'Customer not found');
        const row = service.writeConsent({ businessId, customerId, purpose, status: granted ? 'granted' : 'withdrawn', basis, source: `dashboard:${actorUser.id}`, note: note ?? null, recordedBy: actorUser.id });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: granted ? 'consent.granted' : 'consent.withdrawn', targetType: 'customer', targetId: customerId, metadata: { purpose, basis } });
        return service.toPublicConsent(row);
      });
    },

    async setPreferredWindow({ businessId, customerId, start, end, actorUser }) {
      return db.transaction(async () => {
        const customer = service.get(businessId, customerId);
        if (!customer) throw new AppError('NOT_FOUND', 'Customer not found');
        const updated = customers.update(customerId, { preferred_window_start: start ?? null, preferred_window_end: end ?? null, updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'customer.contact_window_changed', targetType: 'customer', targetId: customerId, metadata: { start: start ?? null, end: end ?? null } });
        return service.toPublic(updated);
      });
    },

    markContacted(customerId, atIso) { const c = customers.get(customerId); if (c) customers.update(customerId, { last_contacted_at: atIso, updated_at: now() }); },

    /** @param {string} businessId @param {{ search?: string, limit?: number, cursor?: string }} [filters] */
    list(businessId, { search, limit, cursor } = {}) {
      const needle = search?.toLowerCase();
      const rows = customers.find((c) => c.business_id === businessId && (!needle || c.name.toLowerCase().includes(needle) || c.phone.includes(needle.replace(/\s/g, ''))));
      const page = paginateNewest(rows, { limit, cursor }, (c) => c.updated_at);
      return { items: page.items.map(service.toPublic), nextCursor: page.nextCursor };
    },

    /**
     * Everything that happened with one customer in one list, newest first: calls, messages, tickets and workflow runs.
     * Each entry carries codes, not wording; the dashboard words them. Phone numbers are masked by the lists it reads.
     * @param {string} businessId @param {string} customerId @param {any[]} [calls] the customer's calls, when the caller already has them
     */
    interactions(businessId, customerId, calls = services.calls.timelineForCustomer(businessId, customerId)) {
      const own = { customerId, limit: 50 };
      const entries = [
        ...calls.map((c) => ({ kind: 'call', id: c.id, at: c.createdAt, title: c.externalOrderId ? `Call for order ${c.externalOrderId}` : 'Test call', status: c.status, detail: c.finalOutcome ?? null })),
        ...(services.messaging?.list(businessId, own).items ?? []).map((m) => ({ kind: 'message', id: m.id, at: m.createdAt, title: `${String(m.channel).toUpperCase()} message`, status: m.status, detail: m.reason ?? null })),
        ...(services.tickets?.list(businessId, own).items ?? []).map((t) => ({ kind: 'ticket', id: t.id, at: t.createdAt, title: t.title, status: t.status, detail: t.priority })),
        ...(services.workflows?.listRuns(businessId, own).items ?? []).map((r) => ({ kind: 'workflow_run', id: r.id, at: r.startedAt, title: r.workflowName ?? 'Workflow', status: r.status, detail: r.outcome ?? null })),
      ];
      return entries.filter((e) => e.at).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, 50);
    },

    async detail({ businessId, customerId, actorUser }) {
      const row = service.get(businessId, customerId);
      if (!row) throw new AppError('NOT_FOUND', 'Customer not found');
      await services.audit.recordPiiAccess({ businessId, actor: { userId: actorUser.id }, subjectType: 'customer', subjectId: customerId, fields: ['name', 'phone'], purpose: 'customer_detail' });
      const history = consents.find((c) => c.business_id === businessId && c.customer_id === customerId).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(service.toPublicConsent);
      const timeline = services.calls.timelineForCustomer(businessId, customerId);
      return { customer: service.toPublic(row), consents: history, timeline, interactions: service.interactions(businessId, customerId, timeline) };
    },

    // ---- suppression (opt-out and Do Not Call)

    findSuppression(businessId, phone, { essential = false } = {}) {
      return suppression.find((s) => s.business_id === businessId && s.phone === phone && s.status === 'active' && (!essential || s.scope === 'all'))[0] ?? null;
    },

    listSuppression(businessId, { status = 'active' } = {}) {
      return suppression.find((s) => s.business_id === businessId && (!status || s.status === status)).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(service.toPublicSuppression);
    },

    async suppress({ businessId, phone, reason, scope = 'all', source = 'dashboard', note = null, actorUser = null }) {
      const e164 = phoneOf(phone);
      const entry = await db.transaction(async () => {
        const existing = suppression.findOne((s) => s.business_id === businessId && s.phone === e164 && s.status === 'active');
        if (existing) {
          if (existing.scope === 'all' || scope === 'non_essential') return existing;
          suppression.update(existing.id, { status: 'lifted', lifted_at: now(), lifted_by: actorUser?.id ?? null });
        }
        const row = suppression.insert({ id: newId(), business_id: businessId, phone: e164, reason, scope, source: String(source).slice(0, 80), note, status: 'active', created_by: actorUser?.id ?? null, created_at: now(), lifted_at: null, lifted_by: null });
        suppressed.inc({ reason });
        await services.audit.record({ businessId, actor: actorUser ? { userId: actorUser.id } : { type: 'system' }, action: 'suppression.added', targetType: 'suppression_entry', targetId: row.id, metadata: { reason, scope, source } });
        // An opt-out takes effect at once: calls waiting for this number are stopped (plan 8.2).
        await services.calls.cancelWaitingForPhone({ businessId, phone: e164, reason: 'suppressed', essentialOnly: scope === 'all' ? false : true });
        return row;
      });
      return service.toPublicSuppression(entry);
    },

    async lift({ businessId, id, actorUser }) {
      return db.transaction(async () => {
        const row = suppression.get(id);
        if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Suppression entry not found');
        if (row.status !== 'active') throw new AppError('CONFLICT', 'This entry is already lifted');
        const updated = suppression.update(id, { status: 'lifted', lifted_at: now(), lifted_by: actorUser.id });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'suppression.lifted', targetType: 'suppression_entry', targetId: id, metadata: { reason: row.reason } });
        return service.toPublicSuppression(updated);
      });
    },

    stats(businessId) {
      return { customers: customers.count((c) => c.business_id === businessId), suppressed: suppression.count((s) => s.business_id === businessId && s.status === 'active') };
    },
  };
  return service;
}
