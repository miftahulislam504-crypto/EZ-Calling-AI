import {
  AppError, OUTBOUND_EVENTS, OUTBOUND_SAMPLES, SIGNATURE_SPEC, TEST_EVENT_TYPE, buildSignatureHeader, checkWebhookUrl, generateSigningSecret, newId, postWebhook, secretHint,
} from '../../common/platform.mjs';
import { paginateNewest } from '../../common/pagination.mjs';

const HOUR_MS = 3_600_000;
const MAX_ENDPOINTS = 10;
const MAX_BACKOFF_MS = 6 * HOUR_MS;
const SUBSCRIBABLE = Object.freeze(['*', ...Object.keys(OUTBOUND_EVENTS)]);

/**
 * Outgoing webhooks (plan sections 4.2, 7.3, 11). Events from the outbox are fanned out to the business's endpoints, signed with HMAC,
 * and delivered by a worker. PostgreSQL is the source of truth: each delivery row carries its own attempt count and next attempt time,
 * the queue only triggers work, and a sweeper re-triggers anything the queue lost. Failures retry with exponential backoff; exhausted
 * deliveries go to the dead letter list and can be replayed. A circuit breaker pauses attempts to an endpoint that keeps failing.
 */
export function createWebhooksService(core) {
  const { db, clock, config, queue, logger, metrics, services } = core;
  const cfg = config.integrations;
  const endpoints = db.table('webhook_endpoints');
  const deliveries = db.table('webhook_deliveries');
  const attempts = db.table('webhook_attempts');
  const now = () => clock.now().toISOString();
  const secretBox = () => core.secretBox;
  const context = (id) => `webhook:${id}:signing`;
  const policy = { allowHttp: cfg.allowInsecureWebhookUrls, allowPrivate: cfg.allowPrivateWebhookTargets };
  const delivered = metrics.counter('webhook_deliveries_total', 'Webhook deliveries by final outcome', ['outcome']);
  const attemptsTotal = metrics.counter('webhook_attempts_total', 'Webhook delivery attempts by outcome', ['outcome']);
  const duration = metrics.histogram('webhook_attempt_duration_seconds', 'Webhook attempt duration', [], [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30]);
  const circuitOpens = metrics.counter('webhook_circuit_opened_total', 'Times an endpoint circuit breaker opened');

  const matches = (endpoint, type) => endpoint.event_types.includes('*') || endpoint.event_types.includes(type);
  const backoffMs = (attemptNo) => Math.min(cfg.webhookBackoffBaseMs * 2 ** (attemptNo - 1), MAX_BACKOFF_MS);
  const checkUrl = (url) => {
    const result = /** @type {any} */ (checkWebhookUrl(url, policy));
    if (!result.ok) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'url', message: result.reason }] });
    return result.url.toString();
  };
  const checkEventTypes = (types) => {
    const bad = types.filter((t) => !SUBSCRIBABLE.includes(t));
    if (bad.length) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'eventTypes', message: `unknown event type: ${bad[0]}` }] });
    return types.includes('*') ? ['*'] : [...new Set(types)];
  };
  const owned = (businessId, id) => { const row = endpoints.get(id); return row && row.business_id === businessId ? row : null; };
  const secretsFor = (endpoint) => {
    const list = [secretBox().open(endpoint.secret_sealed, context(endpoint.id))];
    if (endpoint.previous_secret_sealed && endpoint.previous_secret_expires_at > now()) list.push(secretBox().open(endpoint.previous_secret_sealed, context(endpoint.id)));
    return list;
  };

  const service = {
    SUBSCRIBABLE,
    countForWebsite: (websiteId) => endpoints.count((e) => e.website_id === websiteId && e.status !== 'disabled'),

    toPublicEndpoint: (row) => ({
      id: row.id, websiteId: row.website_id, environment: row.environment, url: row.url, description: row.description, eventTypes: row.event_types, status: row.status,
      signingHint: row.signing_hint, previousSecretExpiresAt: row.previous_secret_expires_at && row.previous_secret_expires_at > now() ? row.previous_secret_expires_at : null,
      consecutiveFailures: row.consecutive_failures, circuitOpenUntil: row.circuit_open_until && row.circuit_open_until > now() ? row.circuit_open_until : null,
      lastSuccessAt: row.last_success_at, lastFailureAt: row.last_failure_at, pausedReason: row.paused_reason, createdAt: row.created_at, updatedAt: row.updated_at,
      inFlight: deliveries.count((d) => d.endpoint_id === row.id && ['pending', 'sending', 'retrying'].includes(d.status)),
    }),

    toPublicDelivery: (row) => ({
      id: row.id, endpointId: row.endpoint_id, eventId: row.event_id, eventType: row.event_type, environment: row.environment, status: row.status, attemptCount: row.attempt_count,
      maxAttempts: row.max_attempts, nextAttemptAt: row.next_attempt_at, lastAttemptAt: row.last_attempt_at, lastStatusCode: row.last_status_code, lastError: row.last_error,
      deliveredAt: row.delivered_at, replayOf: row.replay_of, isTest: row.is_test, createdAt: row.created_at,
    }),

    // ---- endpoint management

    /** @param {string} businessId @param {any} [filters] */
    listEndpoints(businessId, { websiteId, environment, status } = {}) {
      return endpoints.find((e) => e.business_id === businessId && (!websiteId || e.website_id === websiteId) && (!environment || e.environment === environment) && (status ? e.status === status : e.status !== 'disabled'))
        .sort((a, b) => a.created_at.localeCompare(b.created_at)).map(service.toPublicEndpoint);
    },

    async createEndpoint({ businessId, actorUser, websiteId, environment, url, description, eventTypes }) {
      const normalizedUrl = checkUrl(url);
      const types = checkEventTypes(eventTypes ?? ['*']);
      return db.transaction(async () => {
        const website = services.websites.get(businessId, websiteId);
        if (!website) throw new AppError('NOT_FOUND', 'Website not found');
        if (website.status !== 'active') throw new AppError('CONFLICT', 'This website is disabled');
        if (endpoints.count((e) => e.business_id === businessId && e.environment === environment && e.status !== 'disabled') >= MAX_ENDPOINTS) throw new AppError('CONFLICT', `A workspace can have at most ${MAX_ENDPOINTS} ${environment} endpoints`);
        const id = newId();
        const secret = generateSigningSecret();
        const stamp = now();
        let row;
        try {
          row = endpoints.insert({
            id, business_id: businessId, website_id: websiteId, environment, url: normalizedUrl, description: description ?? null, event_types: types, status: 'active',
            secret_sealed: secretBox().seal(secret, context(id)), signing_hint: secretHint(secret), previous_secret_sealed: null, previous_secret_expires_at: null,
            consecutive_failures: 0, circuit_open_until: null, last_success_at: null, last_failure_at: null, paused_reason: null, created_by: actorUser.id, created_at: stamp, updated_at: stamp,
          });
        } catch (error) {
          if (error instanceof AppError && error.code === 'CONFLICT') throw new AppError('CONFLICT', 'This URL is already registered as an endpoint for this environment');
          throw error;
        }
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'webhook_endpoint.created', targetType: 'webhook_endpoint', targetId: id, metadata: { url: normalizedUrl, environment, eventTypes: types } });
        return { endpoint: service.toPublicEndpoint(row), signingSecret: secret };
      });
    },

    async updateEndpoint({ businessId, endpointId, actorUser, patch }) {
      const next = {};
      if (patch.url !== undefined) next.url = checkUrl(patch.url);
      if (patch.eventTypes !== undefined) next.event_types = checkEventTypes(patch.eventTypes);
      if (patch.description !== undefined) next.description = patch.description || null;
      if (patch.status !== undefined) {
        next.status = patch.status;
        if (patch.status === 'active') Object.assign(next, { consecutive_failures: 0, circuit_open_until: null, paused_reason: null });
        if (patch.status === 'paused') next.paused_reason = 'manual';
      }
      return db.transaction(async () => {
        const row = owned(businessId, endpointId);
        if (!row) throw new AppError('NOT_FOUND', 'Endpoint not found');
        let updated;
        try { updated = endpoints.update(endpointId, { ...next, updated_at: now() }); } catch (error) {
          if (error instanceof AppError && error.code === 'CONFLICT') throw new AppError('CONFLICT', 'This URL is already registered as an endpoint for this environment');
          throw error;
        }
        if (next.status === 'disabled') {
          for (const d of deliveries.find((x) => x.endpoint_id === endpointId && ['pending', 'retrying'].includes(x.status))) deliveries.update(d.id, { status: 'cancelled', last_error: 'The endpoint was disabled', next_attempt_at: null, updated_at: now() });
        }
        const changed = Object.fromEntries(Object.keys(next).filter((k) => JSON.stringify(row[k]) !== JSON.stringify(next[k])).map((k) => [k, { from: row[k], to: next[k] }]));
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'webhook_endpoint.updated', targetType: 'webhook_endpoint', targetId: endpointId, metadata: { changed } });
        return service.toPublicEndpoint(updated);
      });
    },

    /** New signing secret. During the grace period deliveries carry two signatures, so the receiver can switch without dropping events. */
    async rotateSecret({ businessId, endpointId, actorUser, graceHours }) {
      return db.transaction(async () => {
        const row = owned(businessId, endpointId);
        if (!row) throw new AppError('NOT_FOUND', 'Endpoint not found');
        const secret = generateSigningSecret();
        const updated = endpoints.update(endpointId, {
          secret_sealed: secretBox().seal(secret, context(endpointId)), signing_hint: secretHint(secret),
          previous_secret_sealed: graceHours > 0 ? row.secret_sealed : null, previous_secret_expires_at: graceHours > 0 ? new Date(clock.nowMs() + graceHours * HOUR_MS).toISOString() : null, updated_at: now(),
        });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'webhook_endpoint.secret_rotated', targetType: 'webhook_endpoint', targetId: endpointId, metadata: { graceHours } });
        return { endpoint: service.toPublicEndpoint(updated), signingSecret: secret };
      });
    },

    // ---- fan-out (called by the outbox relay inside its transaction)

    fanOut(event) {
      const targets = endpoints.find((e) => e.business_id === event.business_id && e.environment === event.environment && (event.target_endpoint_id
        ? e.id === event.target_endpoint_id && e.status !== 'disabled'
        : e.status !== 'disabled' && matches(e, event.event_type)))
        .filter((e) => services.websites.get(e.business_id, e.website_id)?.status === 'active');
      const after = [];
      for (const endpoint of targets) {
        const dedupeKey = `${event.id}:${endpoint.id}`;
        if (deliveries.findOne((d) => d.business_id === event.business_id && d.dedupe_key === dedupeKey)) continue; // relay ran twice: no duplicate delivery
        const row = service.insertDelivery({ event, endpoint, dedupeKey, replayOf: null });
        after.push(() => service.enqueueAttempt(row));
      }
      return after;
    },

    insertDelivery({ event, endpoint, dedupeKey, replayOf }) {
      const stamp = now();
      return deliveries.insert({
        id: newId(), business_id: event.business_id, endpoint_id: endpoint.id, outbox_event_id: event.id, event_id: event.event_id, event_type: event.event_type, environment: event.environment,
        status: 'pending', attempt_count: 0, max_attempts: event.is_test ? 1 : cfg.webhookMaxAttempts, next_attempt_at: stamp, last_attempt_at: null, last_status_code: null, last_error: null,
        delivered_at: null, payload: event.payload, replay_of: replayOf, dedupe_key: dedupeKey, is_test: event.is_test, created_at: stamp, updated_at: stamp,
      });
    },

    /** Ask the queue to run the next attempt of a delivery. The job id is stable per attempt, so asking twice queues one job. */
    /** @param {any} row @param {{ delayMs?: number, tag?: string }} [options] */
    async enqueueAttempt(row, { delayMs, tag } = {}) {
      const n = row.attempt_count + 1;
      const wait = delayMs ?? Math.max(Date.parse(row.next_attempt_at ?? now()) - clock.nowMs(), 0);
      await queue.add('webhook.deliver', { deliveryId: row.id, attempt: n }, { jobId: `${row.id}:a${n}${tag ? `:${tag}` : ''}`, delayMs: wait, attempts: 3, backoff: { type: 'exponential', delayMs: 1000 } });
    },

    // ---- delivery worker

    /** One delivery attempt. Idempotent: a duplicate job for the same attempt does nothing. */
    async attempt({ deliveryId, attempt }) {
      let rescheduleIn = null;
      const claim = await db.transaction(async () => {
        const d = deliveries.get(deliveryId);
        if (!d || !['pending', 'retrying'].includes(d.status) || d.attempt_count + 1 !== attempt) return null;
        const endpoint = endpoints.get(d.endpoint_id);
        const website = endpoint ? services.websites.get(endpoint.business_id, endpoint.website_id) : null;
        if (!endpoint || endpoint.status === 'disabled' || website?.status !== 'active') {
          deliveries.update(d.id, { status: 'cancelled', last_error: 'The endpoint or website is disabled', next_attempt_at: null, updated_at: now() });
          return null;
        }
        if (!d.is_test) {
          if (endpoint.status === 'paused') { rescheduleIn = 60_000; return null; }
          if (endpoint.circuit_open_until && endpoint.circuit_open_until > now()) { rescheduleIn = Math.max(Date.parse(endpoint.circuit_open_until) - clock.nowMs(), 1000); return null; }
        }
        return { delivery: deliveries.update(d.id, { status: 'sending', attempt_count: attempt, last_attempt_at: now(), updated_at: now() }), endpoint };
      });
      if (!claim) {
        if (rescheduleIn !== null) await service.enqueueAttempt(deliveries.get(deliveryId), { delayMs: rescheduleIn, tag: `w${clock.nowMs()}` });
        return null;
      }
      const result = await service.send(claim.delivery, claim.endpoint);
      return service.recordOutcome(claim.delivery, claim.endpoint, result);
    },

    async send(delivery, endpoint) {
      const check = /** @type {any} */ (checkWebhookUrl(endpoint.url, policy));
      if (!check.ok) return { outcome: 'blocked', statusCode: null, durationMs: 0, excerpt: null, error: check.reason };
      const body = JSON.stringify(delivery.payload);
      const timestamp = Math.floor(clock.nowMs() / 1000);
      const h = SIGNATURE_SPEC.headers;
      const headers = {
        'content-type': 'application/json', 'user-agent': 'VoiceAutomation-Webhooks/1',
        [SIGNATURE_SPEC.header]: buildSignatureHeader(secretsFor(endpoint), timestamp, body),
        [h.timestamp]: String(timestamp), [h.eventId]: delivery.event_id, [h.eventType]: delivery.event_type, [h.deliveryId]: delivery.id, [h.attempt]: String(delivery.attempt_count), [h.environment]: delivery.environment,
      };
      return postWebhook(check.url, { headers, body, timeoutMs: cfg.webhookTimeoutMs, allowPrivate: policy.allowPrivate, lookup: core.webhookLookup });
    },

    async recordOutcome(delivery, endpoint, result) {
      attemptsTotal.inc({ outcome: result.outcome });
      duration.observe({}, result.durationMs / 1000);
      let next = null;
      const final = await db.transaction(async () => {
        const fresh = deliveries.get(delivery.id);
        attempts.insert({
          id: newId(), business_id: delivery.business_id, delivery_id: delivery.id, attempt_no: delivery.attempt_count, started_at: delivery.last_attempt_at, duration_ms: Math.round(result.durationMs),
          outcome: result.outcome, status_code: result.statusCode, error: result.error, response_excerpt: result.excerpt,
        });
        const stamp = now();
        const ep = endpoints.get(endpoint.id);
        if (result.outcome === 'success') {
          if (!delivery.is_test) endpoints.update(ep.id, { consecutive_failures: 0, circuit_open_until: null, last_success_at: stamp });
          services.deadLetters.resolveFor({ businessId: delivery.business_id, source: 'webhook_delivery', referenceId: delivery.id });
          return deliveries.update(delivery.id, { status: 'delivered', delivered_at: stamp, last_status_code: result.statusCode, last_error: null, next_attempt_at: null, updated_at: stamp });
        }
        const reason = result.error ?? `The endpoint answered HTTP ${result.statusCode}`;
        const gone = result.statusCode === 410;
        const exhausted = fresh.attempt_count >= fresh.max_attempts;
        const failures = ep.consecutive_failures + 1;
        const opens = failures >= cfg.webhookCircuitThreshold && !(ep.circuit_open_until && ep.circuit_open_until > stamp);
        if (!delivery.is_test) {
          endpoints.update(ep.id, {
            consecutive_failures: failures, last_failure_at: stamp,
            circuit_open_until: opens ? new Date(clock.nowMs() + cfg.webhookCircuitOpenMs).toISOString() : ep.circuit_open_until,
            ...(gone ? { status: 'disabled', paused_reason: 'endpoint_gone' } : {}),
          });
        }
        if (opens && !delivery.is_test) { circuitOpens.inc(); logger.warn('webhook circuit opened', { endpointId: ep.id, failures }); }
        if (gone || exhausted) {
          const dead = deliveries.update(delivery.id, { status: 'dead', last_status_code: result.statusCode, last_error: gone ? 'The endpoint returned 410 Gone and was disabled' : reason, next_attempt_at: null, updated_at: stamp });
          if (!delivery.is_test) await services.deadLetters.record({ businessId: delivery.business_id, source: 'webhook_delivery', referenceId: delivery.id, eventType: delivery.event_type, reason: gone ? 'The endpoint returned 410 Gone and was disabled' : `Failed after ${fresh.attempt_count} attempt(s): ${reason}`, payload: delivery.payload, attempts: fresh.attempt_count });
          return dead;
        }
        const delay = backoffMs(fresh.attempt_count);
        next = delay;
        return deliveries.update(delivery.id, { status: 'retrying', last_status_code: result.statusCode, last_error: reason, next_attempt_at: new Date(clock.nowMs() + delay).toISOString(), updated_at: stamp });
      });
      if (['delivered', 'dead'].includes(final.status)) delivered.inc({ outcome: final.status });
      if (next !== null) await service.enqueueAttempt(final);
      return final;
    },

    /** Recovery: re-trigger deliveries the queue lost and release attempts that were interrupted mid-flight. */
    async sweep() {
      const stamp = now();
      const staleBefore = new Date(clock.nowMs() - (cfg.webhookTimeoutMs * 2 + 5000)).toISOString();
      const requeue = [];
      await db.transaction(async () => {
        for (const d of deliveries.find((x) => x.status === 'sending' && x.last_attempt_at <= staleBefore)) {
          const dead = d.attempt_count >= d.max_attempts;
          const updated = deliveries.update(d.id, dead ? { status: 'dead', last_error: 'The worker stopped during the attempt', next_attempt_at: null, updated_at: stamp } : { status: 'retrying', last_error: 'The worker stopped during the attempt', next_attempt_at: stamp, updated_at: stamp });
          if (dead) await services.deadLetters.record({ businessId: d.business_id, source: 'webhook_delivery', referenceId: d.id, eventType: d.event_type, reason: 'The worker stopped during the last attempt', payload: d.payload, attempts: d.attempt_count });
          else requeue.push(updated);
        }
      });
      const graceBefore = new Date(clock.nowMs() - 10_000).toISOString();
      const due = deliveries.find((d) => ['pending', 'retrying'].includes(d.status) && d.next_attempt_at && d.next_attempt_at <= graceBefore);
      for (const d of [...requeue, ...due]) await service.enqueueAttempt(d, { delayMs: 0, tag: `s${Math.floor(clock.nowMs() / 60_000)}` });
      return { requeued: requeue.length + due.length };
    },

    // ---- replay and test sender

    /** Deliver the same event again to the same endpoint. The event id is unchanged, so receivers that de-duplicate by id stay correct. */
    async replayDelivery({ businessId, deliveryId, actorUser }) {
      const row = await db.transaction(async () => {
        const original = deliveries.get(deliveryId);
        if (!original || original.business_id !== businessId) throw new AppError('NOT_FOUND', 'Delivery not found');
        if (['pending', 'sending', 'retrying'].includes(original.status)) throw new AppError('CONFLICT', 'This delivery is still in progress');
        const endpoint = endpoints.get(original.endpoint_id);
        if (!endpoint || endpoint.status === 'disabled') throw new AppError('CONFLICT', 'The endpoint is disabled. Enable it before replaying');
        const replays = deliveries.count((d) => d.business_id === businessId && d.outbox_event_id === original.outbox_event_id && d.endpoint_id === original.endpoint_id && d.replay_of !== null);
        const created = service.insertDelivery({
          event: { id: original.outbox_event_id, business_id: businessId, event_id: original.event_id, event_type: original.event_type, environment: original.environment, payload: original.payload, is_test: false },
          endpoint, dedupeKey: `${original.outbox_event_id}:${endpoint.id}:replay:${replays + 1}`, replayOf: original.id,
        });
        services.deadLetters.resolveFor({ businessId, source: 'webhook_delivery', referenceId: original.id, userId: actorUser.id });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'webhook.delivery_replayed', targetType: 'webhook_delivery', targetId: original.id, metadata: { newDeliveryId: created.id, eventId: original.event_id, eventType: original.event_type, endpointId: endpoint.id } });
        return created;
      });
      await service.enqueueAttempt(row);
      return { delivery: service.toPublicDelivery(row) };
    },

    /** Send one signed test event to one endpoint and report the result immediately. A test never retries. */
    async sendTest({ businessId, endpointId, actorUser, eventType = TEST_EVENT_TYPE }) {
      if (eventType !== TEST_EVENT_TYPE && !OUTBOUND_EVENTS[eventType]) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'eventType', message: 'is not a platform event type' }] });
      const created = await db.transaction(async () => {
        const endpoint = owned(businessId, endpointId);
        if (!endpoint) throw new AppError('NOT_FOUND', 'Endpoint not found');
        if (endpoint.status === 'disabled') throw new AppError('CONFLICT', 'The endpoint is disabled');
        const event = services.outbox.enqueue({ businessId, environment: endpoint.environment, type: eventType, data: OUTBOUND_SAMPLES[eventType], aggregateType: 'test', test: true, targetEndpointId: endpoint.id });
        const row = service.insertDelivery({ event, endpoint, dedupeKey: `${event.id}:${endpoint.id}`, replayOf: null });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'webhook_endpoint.test_sent', targetType: 'webhook_endpoint', targetId: endpointId, metadata: { eventType } });
        return row;
      });
      await service.attempt({ deliveryId: created.id, attempt: 1 });
      return service.deliveryDetail(businessId, created.id);
    },

    // ---- reading

    /** @param {string} businessId @param {any} [filters] */
    listDeliveries(businessId, { endpointId, status, eventType, environment, limit, cursor } = {}) {
      const rows = deliveries.find((d) => d.business_id === businessId && (!endpointId || d.endpoint_id === endpointId) && (!status || d.status === status) && (!eventType || d.event_type === eventType) && (!environment || d.environment === environment));
      const page = paginateNewest(rows, { limit, cursor }, (d) => d.created_at);
      return { items: page.items.map(service.toPublicDelivery), nextCursor: page.nextCursor };
    },

    deliveryDetail(businessId, deliveryId) {
      const row = deliveries.get(deliveryId);
      if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Delivery not found');
      const history = attempts.find((a) => a.delivery_id === deliveryId).sort((a, b) => a.attempt_no - b.attempt_no)
        .map((a) => ({ attemptNo: a.attempt_no, startedAt: a.started_at, durationMs: a.duration_ms, outcome: a.outcome, statusCode: a.status_code, error: a.error, responseExcerpt: a.response_excerpt }));
      return { delivery: service.toPublicDelivery(row), attempts: history, payload: row.payload };
    },

    stats(businessId, hours = 24) {
      const since = new Date(clock.nowMs() - hours * HOUR_MS).toISOString();
      const rows = deliveries.find((d) => d.business_id === businessId && d.created_at >= since);
      const count = (s) => rows.filter((d) => d.status === s).length;
      const finished = count('delivered') + count('dead');
      return { total: rows.length, delivered: count('delivered'), pending: count('pending') + count('sending'), retrying: count('retrying'), dead: count('dead'), cancelled: count('cancelled'), successRate: finished ? count('delivered') / finished : null };
    },

    /** Start the queue consumers. Called by the API process, or by apps/webhook-worker when workers run separately. */
    start() {
      queue.process('webhook.deliver', async (job) => { await service.attempt(job.data); }, { concurrency: 5 });
      queue.process('webhook.sweep', async () => { await service.sweep(); });
      return queue.repeat('webhook.sweep', 30_000);
    },
  };
  services.outbox.subscribe('webhooks', (event) => service.fanOut(event)); // the relay may run in the API process or in a worker; both fan out
  return service;
}
