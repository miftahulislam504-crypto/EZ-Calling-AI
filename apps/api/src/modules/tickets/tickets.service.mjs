import { AppError, maskPhone, newId } from '../../common/platform.mjs';
import { paginateNewest } from '../../common/pagination.mjs';

const STATUSES = ['open', 'in_progress', 'resolved', 'closed'];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];

/** Support tickets opened by workflows or by hand. A ticket carries the order and the customer so a person never has to search for them. */
export function createTicketsService(core) {
  const { db, clock, services, metrics } = core;
  const table = db.table('support_tickets');
  const now = () => clock.now().toISOString();
  const opened = metrics.counter('tickets_created_total', 'Support tickets created', ['source', 'priority']);

  const toPublic = (t) => {
    const order = t.order_id ? services.orders.get(t.business_id, t.order_id) : null;
    return { id: t.id, environment: t.environment, title: t.title, description: t.description, priority: t.priority, status: t.status, source: t.source, orderId: t.order_id, externalOrderId: order?.external_order_id ?? null, customerId: t.customer_id, executionId: t.execution_id, callId: t.call_id, assigneeUserId: t.assignee_user_id, resolution: t.resolution, createdAt: t.created_at, updatedAt: t.updated_at, resolvedAt: t.resolved_at };
  };

  const service = {
    statuses: STATUSES, priorities: PRIORITIES, toPublic,
    /** Runs inside the caller's transaction. */
    create({ businessId, environment, executionId = null, callId = null, orderId = null, customerId = null, title, description = null, priority = 'normal', source = 'workflow', createdBy = null }) {
      const stamp = now();
      const row = table.insert({ id: newId(), business_id: businessId, environment, execution_id: executionId, call_id: callId, order_id: orderId, customer_id: customerId, title: String(title).slice(0, 120), description: description ? String(description).slice(0, 1000) : null, priority: PRIORITIES.includes(priority) ? priority : 'normal', status: 'open', source, assignee_user_id: null, resolution: null, created_by: createdBy, created_at: stamp, updated_at: stamp, resolved_at: null });
      opened.inc({ source, priority: row.priority });
      return row;
    },

    list(businessId, query = {}) {
      const term = query.search?.toLowerCase();
      const rows = table.find((t) => t.business_id === businessId && (!query.environment || t.environment === query.environment) && (!query.status || t.status === query.status) && (!query.priority || t.priority === query.priority) && (!query.customerId || t.customer_id === query.customerId) && (!term || t.title.toLowerCase().includes(term)));
      const page = paginateNewest(rows, query); return { items: page.items.map(toPublic), nextCursor: page.nextCursor };
    },
    counts(businessId, environment) {
      const rows = table.find((t) => t.business_id === businessId && (!environment || t.environment === environment));
      return Object.fromEntries(STATUSES.map((s) => [s, rows.filter((t) => t.status === s).length]));
    },

    /** Detail shows the customer's name and a masked number, and each look at a customer is recorded. */
    async detail({ businessId, id, actorUser }) {
      const row = table.get(id);
      if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Ticket not found');
      const customer = row.customer_id ? services.customers.get(businessId, row.customer_id) : null;
      if (customer) await services.audit.recordPiiAccess({ businessId, actor: { userId: actorUser.id }, subjectType: 'customer', subjectId: customer.id, fields: ['name', 'phone'], purpose: 'ticket_detail' });
      return { ticket: toPublic(row), customer: customer ? { id: customer.id, name: customer.name, phone: maskPhone(customer.phone) } : null };
    },

    async update({ businessId, actorUser, id, patch }) {
      return db.transaction(async () => {
        const row = table.get(id);
        if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Ticket not found');
        const next = { updated_at: now() };
        if (patch.priority) next.priority = patch.priority;
        if (patch.assigneeUserId !== undefined) next.assignee_user_id = patch.assigneeUserId || null;
        if (patch.status) {
          next.status = patch.status;
          if (['resolved', 'closed'].includes(patch.status)) { if (!row.resolved_at) next.resolved_at = now(); if (patch.resolution) next.resolution = String(patch.resolution).slice(0, 500); } else { next.resolved_at = null; }
        }
        const updated = table.update(id, next);
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'ticket.updated', targetType: 'support_ticket', targetId: id, metadata: { from: row.status, to: updated.status, priority: updated.priority } });
        return toPublic(updated);
      });
    },

    redactCustomer(businessId, customerId) {
      let n = 0;
      for (const t of table.find((x) => x.business_id === businessId && x.customer_id === customerId)) { table.update(t.id, { description: null, customer_id: null }); n += 1; }
      return n;
    },
  };
  return service;
}
