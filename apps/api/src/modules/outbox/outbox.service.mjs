import { AppError, newId, randomToken } from '../../common/platform.mjs';

const MAX_RELAY_ATTEMPTS = 10;

/**
 * Transactional outbox (plan section 7.3). A domain change and the event announcing it are written in the same database transaction,
 * so an event is never lost between "committed" and "published". A relay then hands each pending event to its subscribers
 * (the webhook module fans it out to endpoints). Subscribers are idempotent, so a relay that runs twice produces no duplicates.
 */
export function createOutboxService(core) {
  const { db, clock, queue, logger, metrics, services } = core;
  const table = db.table('outbox_events');
  const now = () => clock.now().toISOString();
  const relayed = metrics.counter('outbox_events_total', 'Outbox events by outcome', ['outcome']);
  const backlog = metrics.gauge('outbox_pending_events', 'Outbox events waiting to be relayed');
  /** @type {Map<string, (event: any) => Promise<Array<() => Promise<void>>> | Array<() => Promise<void>>>} */
  const subscribers = new Map();
  let tail = Promise.resolve();
  let queuedRun = null;

  const service = {
    /** Register a consumer. It runs inside the relay transaction and returns callbacks to run after the commit. */
    subscribe(name, fn) { subscribers.set(name, fn); },

    /**
     * Record an event for delivery. Call inside the transaction that changes the domain data.
     * @param {{ businessId: string, environment: 'test' | 'live', type: string, data: Record<string, unknown>, aggregateType?: string, aggregateId?: string, correlationId?: string | null, test?: boolean, targetEndpointId?: string | null }} input
     */
    enqueue({ businessId, environment, type, data, aggregateType = null, aggregateId = null, correlationId = null, test = false, targetEndpointId = null }) {
      const eventId = `evt_${randomToken(12).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`;
      const stamp = now();
      const envelope = { id: eventId, type, schema_version: '1.0', created_at: stamp, business_id: businessId, environment, test, correlation_id: correlationId, data };
      return table.insert({
        id: newId(), business_id: businessId, environment, event_id: eventId, event_type: type, aggregate_type: aggregateType, aggregate_id: aggregateId, correlation_id: correlationId,
        payload: envelope, is_test: test, target_endpoint_id: targetEndpointId, status: 'pending', attempts: 0, last_error: null, available_at: stamp, published_at: null, created_at: stamp,
      });
    },

    /** Enqueue in its own transaction and start the relay. For callers that have no transaction of their own. */
    async publish(input) {
      const row = await db.transaction(async () => service.enqueue(input));
      service.kick();
      return row;
    },

    /** Start a relay run without waiting. Runs are serialised and coalesced. */
    kick() { service.relay().catch((error) => logger.error('outbox relay failed', { error })); },

    /** Relay due events. Serialised: a second call waits for the run in progress and then runs once more. */
    relay(limit = 100) {
      if (queuedRun) return queuedRun;
      queuedRun = tail.then(() => { queuedRun = null; return service.relayOnce(limit); });
      tail = queuedRun.catch(() => undefined);
      return queuedRun;
    },

    async relayOnce(limit) {
      const due = table.find((r) => r.status === 'pending' && r.available_at <= now()).sort((a, b) => a.created_at.localeCompare(b.created_at)).slice(0, limit);
      let published = 0;
      let failed = 0;
      for (const row of due) {
        let after = [];
        try {
          await db.transaction(async () => {
            const fresh = table.get(row.id);
            if (!fresh || fresh.status !== 'pending') return;
            after = [];
            for (const fn of subscribers.values()) after.push(...await fn(fresh));
            table.update(row.id, { status: 'published', published_at: now(), attempts: fresh.attempts + 1, last_error: null });
          });
          for (const fn of after) await fn();
          published += 1;
          relayed.inc({ outcome: 'published' });
        } catch (error) {
          failed += 1;
          relayed.inc({ outcome: 'error' });
          logger.error('outbox event could not be relayed', { outboxId: row.id, error });
          await service.recordRelayFailure(row.id, error);
        }
      }
      backlog.set({}, table.count((r) => r.status === 'pending'));
      return { published, failed };
    },

    async recordRelayFailure(rowId, error) {
      await db.transaction(async () => {
        const row = table.get(rowId);
        if (!row || row.status !== 'pending') return;
        const attempts = row.attempts + 1;
        const message = String(error?.message ?? error).slice(0, 300);
        if (attempts >= MAX_RELAY_ATTEMPTS) {
          table.update(rowId, { status: 'failed', attempts, last_error: message });
          await services.deadLetters.record({ businessId: row.business_id, source: 'outbox', referenceId: row.id, eventType: row.event_type, reason: `Relay failed after ${attempts} attempts: ${message}`, payload: row.payload, attempts });
        } else {
          table.update(rowId, { attempts, last_error: message, available_at: new Date(clock.nowMs() + Math.min(1000 * 2 ** attempts, 300_000)).toISOString() });
        }
      });
    },

    /** Put a failed outbox event back in line (dead letter replay). */
    async requeue(businessId, outboxId) {
      return db.transaction(async () => {
        const row = table.get(outboxId);
        if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Outbox event not found');
        table.update(outboxId, { status: 'pending', attempts: 0, last_error: null, available_at: now() });
        return true;
      }).then((ok) => { service.kick(); return ok; });
    },

    stats(businessId) {
      const rows = table.find((r) => (!businessId || r.business_id === businessId));
      const pending = rows.filter((r) => r.status === 'pending');
      const oldest = pending.reduce((min, r) => (min === null || r.created_at < min ? r.created_at : min), null);
      return { pending: pending.length, failed: rows.filter((r) => r.status === 'failed').length, oldestPendingAgeSeconds: oldest ? Math.max(Math.round((clock.nowMs() - Date.parse(oldest)) / 1000), 0) : 0 };
    },

    /** Register the periodic safety net. The relay is also started right after each commit. */
    start() {
      queue.process('outbox.relay', async () => { await service.relay(); });
      return queue.repeat('outbox.relay', 5000);
    },
  };
  return service;
}
