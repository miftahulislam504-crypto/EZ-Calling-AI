import {
  AppError, OUTBOUND_EVENTS, OUTBOUND_SAMPLES, SIGNATURE_SPEC, buildSignatureHeader, checkWebhookUrl, connectorKit, newId, postWebhook,
} from '../../common/platform.mjs';
import { paginateNewest } from '../../common/pagination.mjs';

const MAX_BACKOFF_MS = 6 * 3_600_000;

/**
 * The outbound half of a connector: platform events (order confirmed, call failed, ...) are turned into a JSON request by the connector's rules and
 * sent to the other system. A delivery row carries its own attempt count and next attempt time (PostgreSQL is the source of truth, the queue only triggers work),
 * failures retry with exponential backoff, and a circuit breaker pauses a destination that keeps failing. The body is filled in again from the stored event on
 * every attempt, so no second copy of customer data is kept in the delivery log.
 */
export function createOutbound(parts) {
  const { core, table, now, owned } = parts;
  const { db, clock, config, queue, logger, metrics, services } = core;
  const cfg = config.integrations;
  const deliveries = db.table('connector_deliveries');
  const outboxTable = db.table('outbox_events');
  const attemptsTotal = metrics.counter('connector_delivery_attempts_total', 'Outbound connector attempts by outcome', ['outcome']);
  const finalTotal = metrics.counter('connector_deliveries_total', 'Outbound connector deliveries by final status', ['status']);
  const circuitOpens = metrics.counter('connector_circuit_opened_total', 'Times a connector destination circuit breaker opened');
  const backoffMs = (n) => Math.min(cfg.webhookBackoffBaseMs * 2 ** (n - 1), MAX_BACKOFF_MS);

  const toPublic = (d) => ({
    id: d.id, connectorId: d.connector_id, environment: d.environment, eventId: d.event_id, eventType: d.event_type, ruleId: d.rule_id, status: d.status, attemptCount: d.attempt_count, maxAttempts: d.max_attempts,
    nextAttemptAt: d.next_attempt_at, lastAttemptAt: d.last_attempt_at, deliveredAt: d.delivered_at, lastStatusCode: d.last_status_code, lastError: d.last_error, responseExcerpt: d.response_excerpt,
    durationMs: d.duration_ms, isTest: d.is_test, createdAt: d.created_at,
  });

  const ruleApplies = (rule, type, data) => (rule.events.includes('*') || rule.events.includes(type))
    && (!rule.when || connectorKit.ruleMatches({ source: 'body', ...rule.when }, { body: data ?? {}, headers: {} }));
  const contextOf = (payload) => ({ event: { id: payload.id, type: payload.type, created_at: payload.created_at, environment: payload.environment }, data: payload.data ?? {} });

  const api = {
    toPublicDelivery: toPublic,

    /** Called by the outbox relay inside its transaction. Returns callbacks to run after the commit. */
    fanOut(event) {
      if (event.target_endpoint_id || event.is_test) return [];
      const after = [];
      for (const c of table.find((r) => r.business_id === event.business_id && r.environment === event.environment && r.status === 'active' && r.outbound_enabled && r.direction !== 'inbound')) {
        if (services.websites.get(c.business_id, c.website_id)?.status !== 'active') continue;
        for (const rule of c.outbound_rules ?? []) {
          if (!ruleApplies(rule, event.event_type, event.payload?.data)) continue;
          if (deliveries.findOne((d) => d.connector_id === c.id && d.outbox_event_id === event.id && d.rule_id === rule.id)) continue; // the relay ran twice: no duplicate delivery
          const row = api.insertDelivery({ connector: c, outboxEventId: event.id, eventId: event.event_id, eventType: event.event_type, ruleId: rule.id, test: false });
          after.push(() => api.enqueueAttempt(row));
        }
      }
      return after;
    },

    insertDelivery({ connector, outboxEventId, eventId, eventType, ruleId, test }) {
      const stamp = now();
      return deliveries.insert({
        id: newId(), business_id: connector.business_id, connector_id: connector.id, environment: connector.environment, outbox_event_id: outboxEventId, event_id: eventId, event_type: eventType, rule_id: ruleId,
        status: 'pending', attempt_count: 0, max_attempts: test ? 1 : cfg.webhookMaxAttempts, next_attempt_at: stamp, last_attempt_at: null, delivered_at: null, last_status_code: null, last_error: null,
        response_excerpt: null, duration_ms: null, is_test: test, created_at: stamp, updated_at: stamp,
      });
    },

    /** @param {any} row @param {any} [options] */
    async enqueueAttempt(row, { delayMs, tag } = {}) {
      const n = row.attempt_count + 1;
      const wait = delayMs ?? Math.max(Date.parse(row.next_attempt_at ?? now()) - clock.nowMs(), 0);
      await queue.add('connector.deliver', { deliveryId: row.id, attempt: n }, { jobId: `${row.id}:a${n}${tag ? `:${tag}` : ''}`, delayMs: wait, attempts: 3, backoff: { type: 'exponential', delayMs: 1000 } });
    },

    /** Stop sending what is waiting (archive). A paused connector keeps its waiting deliveries; they run when it resumes. */
    async cancelOpen(connectorId, reason) {
      if (!reason) return 0;
      let n = 0;
      for (const d of deliveries.find((x) => x.connector_id === connectorId && ['pending', 'retrying'].includes(x.status))) { deliveries.update(d.id, { status: 'cancelled', last_error: reason, next_attempt_at: null, updated_at: now() }); n += 1; }
      return n;
    },

    /** One attempt. Idempotent: a duplicate job for the same attempt does nothing. `override.context` is used by the test sender, which has no stored event. */
    async attempt({ deliveryId, attempt, override = null }) {
      let rescheduleIn = null;
      const claim = await db.transaction(async () => {
        const d = deliveries.get(deliveryId);
        if (!d || !['pending', 'retrying'].includes(d.status) || d.attempt_count + 1 !== attempt) return null;
        const c = table.get(d.connector_id);
        const website = c ? services.websites.get(c.business_id, c.website_id) : null;
        if (!c || c.status === 'archived' || (!c.outbound_enabled && !d.is_test) || website?.status !== 'active') {
          deliveries.update(d.id, { status: 'cancelled', last_error: 'The connector or its website is disabled', next_attempt_at: null, updated_at: now() });
          return null;
        }
        if (!d.is_test) {
          if (c.status === 'paused') { rescheduleIn = 60_000; return null; }
          if (c.circuit_open_until && c.circuit_open_until > now()) { rescheduleIn = Math.max(Date.parse(c.circuit_open_until) - clock.nowMs(), 1000); return null; }
        }
        return { delivery: deliveries.update(d.id, { status: 'sending', attempt_count: attempt, last_attempt_at: now(), updated_at: now() }), connector: c };
      });
      if (!claim) { if (rescheduleIn !== null) await api.enqueueAttempt(deliveries.get(deliveryId), { delayMs: rescheduleIn, tag: `w${clock.nowMs()}` }); return null; }
      const { delivery, connector } = claim;

      const stop = (reason) => api.record(delivery, connector, { outcome: 'blocked', statusCode: null, durationMs: 0, excerpt: null, error: reason }, { fatal: true });
      let context = override?.context ?? null;
      if (!context) { const ob = outboxTable.get(delivery.outbox_event_id); if (!ob) return stop('The stored event is no longer available'); context = contextOf(ob.payload); }
      const rule = (connector.outbound_rules ?? []).find((r) => r.id === delivery.rule_id);
      if (!rule) return stop('The rule that created this delivery was removed');
      const rendered = connectorKit.renderTemplate(rule.body, context);
      if (!rendered.ok) return stop(`The body could not be filled in: ${rendered.error}`);
      const result = await api.send(delivery, connector, JSON.stringify(rendered.value));
      return api.record(delivery, connector, result, {});
    },

    async send(delivery, connector, body) {
      const check = /** @type {any} */ (checkWebhookUrl(connector.outbound_url, parts.policy));
      if (!check.ok) return { outcome: 'blocked', statusCode: null, durationMs: 0, excerpt: null, error: check.reason };
      const timestamp = Math.floor(clock.nowMs() / 1000); const h = SIGNATURE_SPEC.headers;
      const headers = {
        'content-type': 'application/json', 'user-agent': 'EZCallingAI-Connector/1', 'idempotency-key': delivery.id,
        [SIGNATURE_SPEC.header]: buildSignatureHeader(parts.service.inboundSecrets(connector), timestamp, body),
        [h.timestamp]: String(timestamp), [h.eventId]: delivery.event_id, [h.eventType]: delivery.event_type, [h.deliveryId]: delivery.id, [h.attempt]: String(delivery.attempt_count), [h.environment]: delivery.environment,
      };
      const credential = parts.service.outboundCredential(connector);
      if (credential) {
        if (connector.outbound_auth === 'bearer') headers.authorization = `Bearer ${credential}`;
        else if (connector.outbound_auth === 'header' && connector.outbound_auth_header) headers[connector.outbound_auth_header.toLowerCase()] = credential;
        else if (connector.outbound_auth === 'basic') headers.authorization = `Basic ${Buffer.from(credential).toString('base64')}`;
      }
      return postWebhook(check.url, { headers, body, timeoutMs: cfg.webhookTimeoutMs, allowPrivate: parts.policy.allowPrivate, lookup: core.webhookLookup });
    },

    async record(delivery, connector, result, { fatal = false }) {
      attemptsTotal.inc({ outcome: result.outcome });
      let next = null;
      const final = await db.transaction(async () => {
        const fresh = deliveries.get(delivery.id);
        const stamp = now();
        const c = table.get(connector.id);
        const base = { last_status_code: result.statusCode, response_excerpt: result.excerpt, duration_ms: Math.round(result.durationMs ?? 0), updated_at: stamp };
        if (result.outcome === 'success') {
          if (!delivery.is_test) table.update(c.id, { consecutive_failures: 0, circuit_open_until: null, last_delivery_at: stamp, updated_at: c.updated_at });
          return deliveries.update(delivery.id, { ...base, status: 'delivered', delivered_at: stamp, last_error: null, next_attempt_at: null });
        }
        const reason = result.error ?? `The system answered HTTP ${result.statusCode}`;
        const failures = c.consecutive_failures + 1;
        const opens = !delivery.is_test && !fatal && failures >= cfg.webhookCircuitThreshold && !(c.circuit_open_until && c.circuit_open_until > stamp);
        if (!delivery.is_test && !fatal) table.update(c.id, { consecutive_failures: failures, circuit_open_until: opens ? new Date(clock.nowMs() + cfg.webhookCircuitOpenMs).toISOString() : c.circuit_open_until, updated_at: c.updated_at });
        if (opens) { circuitOpens.inc(); logger.warn('connector circuit opened', { connectorId: c.id, failures }); }
        if (fatal || result.outcome === 'blocked' || fresh.attempt_count >= fresh.max_attempts) return deliveries.update(delivery.id, { ...base, status: 'dead', last_error: reason, next_attempt_at: null });
        const delay = backoffMs(fresh.attempt_count); next = delay;
        return deliveries.update(delivery.id, { ...base, status: 'retrying', last_error: reason, next_attempt_at: new Date(clock.nowMs() + delay).toISOString() });
      });
      if (['delivered', 'dead'].includes(final.status)) finalTotal.inc({ status: final.status });
      if (next !== null) await api.enqueueAttempt(final);
      return final;
    },

    /** Recovery: release attempts interrupted mid-flight and re-trigger deliveries the queue lost. */
    async sweep() {
      const stamp = now();
      const staleBefore = new Date(clock.nowMs() - (cfg.webhookTimeoutMs * 2 + 5000)).toISOString();
      const requeue = [];
      await db.transaction(async () => {
        for (const d of deliveries.find((x) => x.status === 'sending' && x.last_attempt_at <= staleBefore)) {
          const dead = d.attempt_count >= d.max_attempts;
          const updated = deliveries.update(d.id, dead ? { status: 'dead', last_error: 'The worker stopped during the attempt', next_attempt_at: null, updated_at: stamp } : { status: 'retrying', last_error: 'The worker stopped during the attempt', next_attempt_at: stamp, updated_at: stamp });
          if (!dead) requeue.push(updated);
        }
      });
      const graceBefore = new Date(clock.nowMs() - 10_000).toISOString();
      const due = deliveries.find((d) => ['pending', 'retrying'].includes(d.status) && d.next_attempt_at && d.next_attempt_at <= graceBefore);
      for (const d of [...requeue, ...due]) await api.enqueueAttempt(d, { delayMs: 0, tag: `s${Math.floor(clock.nowMs() / 60_000)}` });
      return { requeued: requeue.length + due.length };
    },

    /** @param {any} businessId @param {any} [options] */
    listDeliveries(businessId, { connectorId, status, eventType, limit, cursor } = {}) {
      const rows = deliveries.find((d) => d.business_id === businessId && (!connectorId || d.connector_id === connectorId) && (!status || d.status === status) && (!eventType || d.event_type === eventType));
      const page = paginateNewest(rows, { limit, cursor }, (d) => d.created_at);
      return { items: page.items.map(toPublic), nextCursor: page.nextCursor };
    },

    /** Send a dead or cancelled delivery again. The event and rule are the same, so a receiver that de-duplicates by the idempotency key stays correct. */
    async retryDelivery({ businessId, id, actorUser }) {
      const row = await db.transaction(async () => {
        const d = deliveries.get(id);
        if (!d || d.business_id !== businessId) throw new AppError('NOT_FOUND', 'Delivery not found');
        if (!['dead', 'cancelled'].includes(d.status) || d.is_test) throw new AppError('CONFLICT', 'Only a delivery that stopped can be sent again');
        const c = owned(businessId, d.connector_id);
        if (!c || c.status === 'archived' || !c.outbound_enabled) throw new AppError('CONFLICT', 'Turn sending on for this connector first');
        const updated = deliveries.update(id, { status: 'pending', attempt_count: 0, next_attempt_at: now(), last_error: null, updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'connector_delivery.retried', targetType: 'connector_delivery', targetId: id, metadata: { connectorId: d.connector_id, eventType: d.event_type } });
        return updated;
      });
      await api.enqueueAttempt(row);
      return { delivery: toPublic(row) };
    },

    /** Send one sample event through the connector's rules and report the answer straight away. A test never retries and never counts toward the circuit breaker. */
    async sendTest({ businessId, actorUser, id, eventType }) {
      if (!OUTBOUND_EVENTS[eventType]) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'eventType', message: 'is not a platform event type' }] });
      const connector = owned(businessId, id);
      if (!connector || connector.status === 'archived') throw new AppError('NOT_FOUND', 'Connector not found');
      if (!connector.outbound_url) throw new AppError('CONFLICT', 'Add the address to send to first');
      const data = OUTBOUND_SAMPLES[eventType];
      const rule = (connector.outbound_rules ?? []).find((r) => ruleApplies(r, eventType, data));
      if (!rule) throw new AppError('CONFLICT', `No outbound rule listens to ${eventType}`);
      const row = await db.transaction(async () => {
        const d = api.insertDelivery({ connector, outboxEventId: newId(), eventId: `test_${newId().slice(0, 8)}`, eventType, ruleId: rule.id, test: true });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'connector.test_sent', targetType: 'connector', targetId: id, metadata: { eventType, ruleId: rule.id } });
        return d;
      });
      const context = { event: { id: row.event_id, type: eventType, created_at: now(), environment: connector.environment }, data };
      const done = await api.attempt({ deliveryId: row.id, attempt: 1, override: { context } });
      return { delivery: toPublic(done ?? deliveries.get(row.id)) };
    },

    start() {
      queue.process('connector.deliver', async (job) => { await api.attempt(job.data); }, { concurrency: 5 });
      queue.process('connector.sweep', async () => { await api.sweep(); });
      return queue.repeat('connector.sweep', 30_000);
    },
  };
  services.outbox.subscribe('connectors', (event) => api.fanOut(event));
  return { api };
}
