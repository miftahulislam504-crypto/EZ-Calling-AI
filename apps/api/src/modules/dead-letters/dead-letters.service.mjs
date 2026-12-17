import { AppError, newId } from '../../common/platform.mjs';
import { paginateNewest } from '../../common/pagination.mjs';

/** Events that could not be processed or delivered are kept apart so they never disappear and can be replayed by an authorised person (plan section 7.3). */
export function createDeadLettersService(core) {
  const { db, clock, services, metrics } = core;
  const table = db.table('dead_letter_events');
  const now = () => clock.now().toISOString();
  const recorded = metrics.counter('dead_letter_events_total', 'Dead letter events by source', ['source']);

  const service = {
    toPublic: (row) => ({
      id: row.id, source: row.source, referenceId: row.reference_id, eventType: row.event_type, reason: row.reason, attempts: row.attempts,
      status: row.status, createdAt: row.created_at, resolvedAt: row.resolved_at,
    }),

    /** Record or refresh the open dead letter for a source record. Must run inside a transaction. */
    async record({ businessId, source, referenceId, eventType, reason, payload, attempts }) {
      const open = table.findOne((d) => d.business_id === businessId && d.source === source && d.reference_id === referenceId && d.status === 'open');
      if (open) return table.update(open.id, { reason: reason.slice(0, 500), attempts, payload });
      recorded.inc({ source });
      return table.insert({ id: newId(), business_id: businessId, source, reference_id: referenceId, event_type: eventType ?? null, reason: reason.slice(0, 500), payload, attempts: attempts ?? 0, status: 'open', resolved_at: null, resolved_by: null, created_at: now() });
    },

    /** Mark open dead letters of a source record as resolved (the record later succeeded). */
    resolveFor({ businessId, source, referenceId, status = 'replayed', userId = null }) {
      for (const d of table.find((x) => x.business_id === businessId && x.source === source && x.reference_id === referenceId && x.status === 'open')) {
        table.update(d.id, { status, resolved_at: now(), resolved_by: userId });
      }
    },

    /** @param {string} businessId @param {any} [filters] */
    list(businessId, { status, source, limit, cursor } = {}) {
      const rows = table.find((d) => d.business_id === businessId && (!status || d.status === status) && (!source || d.source === source));
      const page = paginateNewest(rows, { limit, cursor });
      return { items: page.items.map(service.toPublic), nextCursor: page.nextCursor, open: table.count((d) => d.business_id === businessId && d.status === 'open') };
    },

    openCount: (businessId) => table.count((d) => d.business_id === businessId && d.status === 'open'),

    async replay({ businessId, id, actorUser }) {
      const row = table.get(id);
      if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Dead letter not found');
      if (row.status !== 'open') throw new AppError('CONFLICT', 'This item is already resolved');
      let result;
      if (row.source === 'webhook_delivery') result = await services.webhooks.replayDelivery({ businessId, deliveryId: row.reference_id, actorUser });
      else if (row.source === 'ingestion') result = await services.events.replay({ businessId, eventId: row.reference_id, actorUser });
      else if (row.source === 'call') result = await services.calls.replayFromDeadLetter({ businessId, callId: row.reference_id, actorUser });
      else result = { requeued: await services.outbox.requeue(businessId, row.reference_id) };
      if (result?.status === 'failed') return { deadLetter: service.toPublic(table.get(id)), result }; // failed again: it stays open
      await db.transaction(async () => {
        table.update(id, { status: 'replayed', resolved_at: now(), resolved_by: actorUser.id });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'deadletter.replayed', targetType: 'dead_letter', targetId: id, metadata: { source: row.source, referenceId: row.reference_id } });
      });
      return { deadLetter: service.toPublic(table.get(id)), result };
    },

    async dismiss({ businessId, id, actorUser }) {
      return db.transaction(async () => {
        const row = table.get(id);
        if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Dead letter not found');
        if (row.status !== 'open') throw new AppError('CONFLICT', 'This item is already resolved');
        const updated = table.update(id, { status: 'dismissed', resolved_at: now(), resolved_by: actorUser.id });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'deadletter.dismissed', targetType: 'dead_letter', targetId: id, metadata: { source: row.source, referenceId: row.reference_id } });
        return service.toPublic(updated);
      });
    },
  };
  return service;
}
