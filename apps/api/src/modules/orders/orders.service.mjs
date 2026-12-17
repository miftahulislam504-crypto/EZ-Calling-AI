import { AppError, ORDER_INITIAL_STATE, ORDER_TERMINAL_STATES, evaluateWebsiteEvent, findTransition, maskPhone, newId, normalizePhone } from '../../common/platform.mjs';
import { paginateNewest } from '../../common/pagination.mjs';

const EXTERNAL_STATUS_BY_EVENT = Object.freeze({
  'order.processing': 'processing', 'order.cancelled': 'cancelled', 'order.cancellation_requested': 'cancellation_requested',
  'shipment.shipped': 'shipped', 'shipment.out_for_delivery': 'out_for_delivery', 'order.delivered': 'delivered',
});
const DETAIL_EVENTS = ['order.created', 'order.updated'];

/**
 * Order mirror and lifecycle (plan sections 4.2, 8.1, 8.2). The website is the source of truth for its own order status, which is kept as
 * external_status. The platform keeps its own lifecycle state and moves it only through the server-side transition table; an event that
 * does not fit is recorded with applied=false and changes nothing. Cancellation requested and cancelled are separate states.
 */
export function createOrdersService(core) {
  const { db, clock, services } = core;
  const table = db.table('orders');
  const history = db.table('order_events');
  const now = () => clock.now().toISOString();
  const minor = (amount) => Math.round(amount * 100);

  const find = (businessId, environment, websiteId, ref) => table.findOne((o) => o.business_id === businessId && o.environment === environment && o.website_id === websiteId && o.external_order_id === ref);
  const phoneFields = (raw) => { const n = normalizePhone(raw); return n.valid ? { customer_phone: n.e164, phone_status: 'valid' } : { customer_phone: null, phone_status: 'invalid' }; };
  /** @param {any} order @param {any} row @param {any} info */
  const record = (order, row, { type, from, to, applied, reason, actor = 'website' }) => history.insert({
    id: newId(), business_id: order.business_id, order_id: order.id, external_event_id: row?.id ?? null, event_type: type, from_status: from, to_status: to, applied, reason: reason ?? null, actor,
    occurred_at: row?.occurred_at ?? now(), created_at: now(),
  });

  const service = {
    get: (businessId, orderId) => { const row = table.get(orderId); return row && row.business_id === businessId ? row : null; },
    findByRef: (apiAuth, ref) => find(apiAuth.business.id, apiAuth.environment, apiAuth.website.id, ref),
    countForPhone: (businessId, phone) => table.count((o) => o.business_id === businessId && o.customer_phone === phone),
    /** An order by the number the website uses, in one environment (any connected website). */
    findByExternalId: (businessId, environment, externalId) => table.findOne((o) => o.business_id === businessId && o.environment === environment && o.external_order_id === externalId) ?? null,

    toPublic: (row) => ({
      id: row.id, orderId: row.external_order_id, environment: row.environment, websiteId: row.website_id, status: row.status, externalStatus: row.external_status,
      customer: { name: row.customer_name, phone: row.customer_phone ? maskPhone(row.customer_phone) : null, phoneStatus: row.phone_status, language: row.customer_language },
      items: row.items, total: { amount: Number(row.total_minor) / 100, currency: row.currency }, placedAt: row.placed_at, version: row.version,
      lastEventAt: row.last_event_at, cancelledAt: row.cancelled_at, createdAt: row.created_at, updatedAt: row.updated_at,
    }),

    /** @param {string} businessId @param {any} [filters] */
    list(businessId, { status, environment, websiteId, search, limit, cursor } = {}) {
      const needle = search?.toLowerCase();
      const rows = table.find((o) => o.business_id === businessId && (!status || o.status === status) && (!environment || o.environment === environment) && (!websiteId || o.website_id === websiteId)
        && (!needle || o.external_order_id.toLowerCase().includes(needle) || o.customer_name.toLowerCase().includes(needle)));
      const page = paginateNewest(rows, { limit, cursor }, (o) => o.updated_at);
      return { items: page.items.map(service.toPublic), nextCursor: page.nextCursor };
    },

    counts(businessId, environment) {
      const rows = table.find((o) => o.business_id === businessId && (!environment || o.environment === environment));
      return Object.fromEntries(['PENDING', 'CONFIRMATION_PENDING', 'CONFIRMED', 'CANCELLATION_REQUESTED', 'CANCELLED', 'PROCESSING', 'SHIPPED', 'DELIVERED'].map((s) => [s, rows.filter((o) => o.status === s).length]));
    },

    async detail({ businessId, orderId, actorUser }) {
      const row = service.get(businessId, orderId);
      if (!row) throw new AppError('NOT_FOUND', 'Order not found');
      await services.audit.recordPiiAccess({ businessId, actor: { userId: actorUser.id }, subjectType: 'order', subjectId: orderId, fields: ['customer.name'], purpose: 'order_detail' });
      const events = history.find((h) => h.order_id === orderId).sort((a, b) => a.occurred_at.localeCompare(b.occurred_at) || a.created_at.localeCompare(b.created_at));
      return { order: service.toPublic(row), history: events.map((h) => ({ id: h.id, eventType: h.event_type, from: h.from_status, to: h.to_status, applied: h.applied, reason: h.reason, actor: h.actor, occurredAt: h.occurred_at, externalEventId: h.external_event_id })) };
    },

    /**
     * Apply an inbound website event. Runs inside the ingestion transaction.
     * @returns {{ ok: true, order: any, created: boolean, transition: { applied: boolean, from: string | null, to: string, reason: string | null } } | { ok: false, code: string, message: string }}
     */
    applyEvent(eventRow) {
      const { business_id: businessId, environment, website_id: websiteId } = eventRow;
      const type = eventRow.event_type;
      const data = eventRow.payload.data;
      const occurred = eventRow.occurred_at;
      const stamp = now();
      let order = find(businessId, environment, websiteId, data.order_id);

      if (!order) {
        const canCreate = type === 'order.created' || (type === 'order.updated' && data.customer?.name && data.customer?.phone && data.items && data.total_amount !== undefined);
        if (!canCreate) return { ok: false, code: 'order_not_found', message: 'This order is not known yet. Send order.created first, then retry this event' };
        const created = table.insert({
          id: newId(), business_id: businessId, environment, website_id: websiteId, external_order_id: data.order_id, status: ORDER_INITIAL_STATE, external_status: data.status ?? 'pending',
          customer_name: data.customer.name, ...phoneFields(data.customer.phone), customer_language: data.customer.language ?? 'bn', items: data.items, total_minor: minor(data.total_amount),
          currency: (data.currency ?? 'BDT').toUpperCase(), placed_at: data.placed_at ?? occurred, version: 1, last_event_at: occurred, last_event_id: eventRow.id, cancelled_at: null, created_at: stamp, updated_at: stamp,
        });
        record(created, eventRow, { type, from: null, to: ORDER_INITIAL_STATE, applied: true });
        return { ok: true, created: true, order: created, transition: { applied: true, from: null, to: ORDER_INITIAL_STATE, reason: null } };
      }

      const fromState = order.status;
      const stale = occurred < order.last_event_at;
      const terminal = ORDER_TERMINAL_STATES.includes(order.status);
      const patch = {};
      let outcome;
      if (DETAIL_EVENTS.includes(type)) {
        const reason = terminal ? 'terminal_state' : stale ? 'stale' : null;
        if (!reason) {
          if (data.customer?.name) patch.customer_name = data.customer.name;
          if (data.customer?.phone !== undefined) Object.assign(patch, phoneFields(data.customer.phone));
          if (data.customer?.language) patch.customer_language = data.customer.language;
          if (data.items) patch.items = data.items;
          if (data.total_amount !== undefined) patch.total_minor = minor(data.total_amount);
          if (data.currency) patch.currency = data.currency.toUpperCase();
          if (data.placed_at) patch.placed_at = data.placed_at;
          if (data.status) patch.external_status = data.status;
        }
        outcome = { applied: !reason, to: order.status, reason };
      } else {
        outcome = evaluateWebsiteEvent(order.status, type);
        if (!stale) patch.external_status = data.status ?? EXTERNAL_STATUS_BY_EVENT[type] ?? order.external_status;
        if (outcome.applied) { patch.status = outcome.to; if (outcome.to === 'CANCELLED') patch.cancelled_at = stamp; }
      }
      if (!stale) { patch.last_event_at = occurred; patch.last_event_id = eventRow.id; }
      const changed = Object.keys(patch).some((k) => !['last_event_at', 'last_event_id'].includes(k) && patch[k] !== order[k]);
      if (changed || !stale) order = table.update(order.id, { ...patch, version: changed ? order.version + 1 : order.version, updated_at: stamp });
      record(order, eventRow, { type, from: fromState, to: outcome.to, applied: outcome.applied, reason: outcome.reason });
      return { ok: true, created: false, order, transition: { applied: outcome.applied, from: fromState, to: outcome.to, reason: outcome.reason } };
    },

    /**
     * Move an order with a non-website actor (customer keypad, agent, business policy). Used by the voice workflow in Phase 3.
     * The state change and the outbound event are committed together through the outbox, so the website is told exactly once per change.
     */
    async transition({ businessId, orderId, actor, trigger, correlationId = null }) {
      const result = await db.transaction(async () => {
        const order = service.get(businessId, orderId);
        if (!order) throw new AppError('NOT_FOUND', 'Order not found');
        const t = findTransition(order.status, actor, trigger);
        if (!t) throw new AppError('CONFLICT', 'This change is not allowed from the current order state', { details: { from: order.status, actor, trigger } });
        const stamp = now();
        const updated = table.update(order.id, { status: t.to, cancelled_at: t.to === 'CANCELLED' ? stamp : order.cancelled_at, version: order.version + 1, updated_at: stamp });
        record(updated, null, { type: trigger, from: order.status, to: t.to, applied: true, actor });
        const byCustomer = actor === 'customer_ivr' || actor === 'agent';
        if (byCustomer && t.to === 'CONFIRMED' && trigger !== 'cancellation_withdrawn') {
          services.outbox.enqueue({ businessId, environment: order.environment, type: 'order.confirmed', aggregateType: 'order', aggregateId: order.id, correlationId, data: { order_id: order.external_order_id, confirmed_by: actor === 'customer_ivr' ? 'customer_keypad' : 'agent', confirmed_at: stamp } });
        }
        if (byCustomer && t.to === 'CANCELLATION_REQUESTED') {
          services.outbox.enqueue({ businessId, environment: order.environment, type: 'order.cancellation_requested', aggregateType: 'order', aggregateId: order.id, correlationId, data: { order_id: order.external_order_id, requested_by: actor === 'customer_ivr' ? 'customer_keypad' : 'agent', requested_at: stamp, note: 'The order is not cancelled until you decide.' } });
        }
        // Workflows watch order states too: a change made by the customer, an agent or the platform can start or stop a run (inside this transaction).
        if (services.workflows) await services.workflows.onOrderStatusChanged({ order: updated, from: order.status, to: t.to, actor, trigger });
        return updated;
      });
      services.outbox.kick();
      return service.toPublic(result);
    },
  };
  return service;
}
