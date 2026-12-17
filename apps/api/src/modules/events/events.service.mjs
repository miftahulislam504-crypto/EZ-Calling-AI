import { AppError, MAX_FUTURE_SKEW_SECONDS, maskPhone, newId, normalizePhone, sha256Hex, toErrorEnvelope, validate, verifySignatureHeader, IDEMPOTENCY_KEY_PATTERN } from '../../common/platform.mjs';
import { paginateNewest } from '../../common/pagination.mjs';
import { ORDER_EVENT_TYPES, dataSchemaFor, entityIdFor, envelopeSchema, maskPayload } from '../../common/event-schemas.mjs';

const MAX_STORED_BYTES = 65_536;
const sortKeys = (value) => (Array.isArray(value) ? value.map(sortKeys) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, sortKeys(value[k])])) : value);
const maskAnyPhone = (raw) => { const n = normalizePhone(raw); return n.valid ? maskPhone(n.e164) : '[invalid-phone]'; };

/**
 * Event ingestion (plan sections 4.2 and 4.3). Every request lands in the event log, whatever its fate:
 * accepted and processed, failed during processing, or rejected as invalid. Duplicates are counted on the original record.
 * Idempotency: the same event id with the same content returns the original result; the same id with different content is a conflict.
 */
export function createEventsService(core) {
  const { db, clock, metrics, services } = core;
  const table = db.table('external_events');
  const now = () => clock.now().toISOString();
  const ingested = metrics.counter('events_ingested_total', 'Inbound events by outcome', ['outcome', 'environment']);
  const signatureFailures = metrics.counter('event_signature_failures_total', 'Inbound requests with a missing or invalid request signature', ['reason']);

  const hashOf = (envelope, hashType) => sha256Hex(JSON.stringify(sortKeys({ t: hashType ?? envelope.event_type, v: envelope.schema_version, o: envelope.occurred_at, e: envelope.external_entity_id ?? null, d: envelope.data })));
  const storable = (value) => { try { return Buffer.byteLength(JSON.stringify(value)) <= MAX_STORED_BYTES ? value : { truncated: true }; } catch { return { truncated: true }; } };

  const service = {
    toPublic: (row) => ({
      id: row.id, eventId: row.event_id, eventType: row.event_type, status: row.status, environment: row.environment, websiteId: row.website_id, apiKeyId: row.api_key_id,
      entityId: row.external_entity_id, occurredAt: row.occurred_at, receivedAt: row.received_at, schemaVersion: row.schema_version, correlationId: row.correlation_id,
      idempotencyKey: row.idempotency_key, errorCode: row.error_code, errorDetail: row.error_detail, duplicateCount: row.duplicate_count, lastDuplicateAt: row.last_duplicate_at,
      processedAt: row.processed_at, replayCount: row.replay_count, lastReplayedAt: row.last_replayed_at, orderId: row.order_id,
    }),

    lastEventAt(businessId, websiteId) {
      return table.find((e) => e.business_id === businessId && e.website_id === websiteId && e.status !== 'rejected').reduce((max, e) => (max === null || e.received_at > max ? e.received_at : max), null);
    },

    /** @param {string} businessId @param {any} [filters] */
    list(businessId, { status, type, websiteId, environment, search, limit, cursor } = {}) {
      const needle = search?.toLowerCase();
      const rows = table.find((e) => e.business_id === businessId && (!status || e.status === status) && (!type || e.event_type === type) && (!websiteId || e.website_id === websiteId) && (!environment || e.environment === environment)
        && (!needle || [e.event_id, e.external_entity_id, e.event_type].some((x) => x && x.toLowerCase().includes(needle))));
      const page = paginateNewest(rows, { limit, cursor }, (e) => e.received_at);
      return { items: page.items.map(service.toPublic), nextCursor: page.nextCursor };
    },

    /** Event with its payload. Phone numbers are masked, and the view is recorded as access to personal data. */
    async detail({ businessId, id, actorUser }) {
      const row = table.get(id);
      if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Event not found');
      await services.audit.recordPiiAccess({ businessId, actor: { userId: actorUser.id }, subjectType: 'external_event', subjectId: id, fields: ['customer.name'], purpose: 'event_log_detail' });
      const order = row.order_id ? services.orders.get(businessId, row.order_id) : null;
      return { event: { ...service.toPublic(row), payload: maskPayload(row.payload, maskAnyPhone) }, order: order ? services.orders.toPublic(order) : null };
    },

    stats(businessId, hours = 24) {
      const since = new Date(clock.nowMs() - hours * 3_600_000).toISOString();
      const rows = table.find((e) => e.business_id === businessId && e.received_at >= since);
      const count = (status) => rows.filter((e) => e.status === status).length;
      return { received: rows.length, processed: count('processed'), accepted: count('accepted'), failed: count('failed'), rejected: count('rejected'), duplicates: rows.reduce((t, e) => t + e.duplicate_count, 0) };
    },

    // ---- request checks

    async verifyRequestSignature(auth, rawBody, header) {
      if (!auth.website.require_signed_events) return;
      const result = verifySignatureHeader({ header, secrets: services.websites.signingSecrets(auth.website), body: rawBody ?? '', nowMs: clock.nowMs() });
      if (result.valid) return;
      signatureFailures.inc({ reason: result.reason });
      await service.recordRejected(auth, { raw: null, errorCode: 'INVALID_SIGNATURE', detail: { reason: result.reason } });
      throw new AppError('UNAUTHENTICATED', 'The request signature is missing or invalid', { details: { reason: result.reason } });
    },

    idempotencyKeyFrom(header) {
      if (header === undefined) return null;
      if (!IDEMPOTENCY_KEY_PATTERN.test(String(header))) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'Idempotency-Key', message: 'may contain letters, digits and . _ : - (up to 128 characters)' }] });
      return String(header);
    },

    // ---- ingestion

    /** POST /events: a full envelope. Returns an HTTP-ready response. */
    async ingestEnvelope(auth, { body, correlationId, idempotencyKey }) {
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        return service.rejected(auth, correlationId, { raw: body, errors: [{ path: '(root)', message: 'must be a JSON object' }] });
      }
      const envelopeResult = validate(envelopeSchema, body);
      if (!envelopeResult.ok) return service.rejected(auth, correlationId, { raw: body, errors: envelopeResult.errors });
      const envelope = envelopeResult.value;
      const dataResult = validate(dataSchemaFor(envelope.event_type), envelope.data);
      if (!dataResult.ok) return service.rejected(auth, correlationId, { raw: body, errors: dataResult.errors.map((e) => ({ ...e, path: `data${e.path === '(root)' ? '' : `.${e.path}`}` })) });
      const skew = Date.parse(envelope.occurred_at) - clock.nowMs();
      if (skew > MAX_FUTURE_SKEW_SECONDS * 1000) return service.rejected(auth, correlationId, { raw: body, errors: [{ path: 'occurred_at', message: `must not be more than ${MAX_FUTURE_SKEW_SECONDS / 60} minutes in the future` }] });
      const normalized = { ...envelope, data: dataResult.value, external_entity_id: entityIdFor(dataResult.value, envelope.external_entity_id), correlation_id: envelope.correlation_id ?? correlationId };
      return service.commit(auth, normalized, { idempotencyKey: idempotencyKey ?? normalized.event_id, correlationId, successStatus: () => 202 });
    },

    /** An event built by the order endpoints. `data` is validated against the schema of `type`. */
    async ingestOrderCall(auth, { type, data, schema, hashType, correlationId, idempotencyKey, successStatus }) {
      const dataResult = validate(schema ?? dataSchemaFor(type), data);
      if (!dataResult.ok) return service.rejected(auth, correlationId, { raw: { event_type: type, data }, errors: dataResult.errors });
      const eventId = idempotencyKey ? `api_${idempotencyKey}`.slice(0, 128) : `api_${newId()}`;
      const normalized = { event_id: eventId, event_type: type, schema_version: '1.0', occurred_at: now(), correlation_id: correlationId, external_entity_id: entityIdFor(dataResult.value, null), data: dataResult.value };
      return service.commit(auth, normalized, { idempotencyKey: idempotencyKey ?? eventId, correlationId, successStatus, hashType });
    },

    async rejected(auth, correlationId, { raw, errors }) {
      const row = await service.recordRejected(auth, { raw, errorCode: 'VALIDATION_FAILED', detail: { errors } });
      ingested.inc({ outcome: 'rejected', environment: auth.environment });
      const envelope = toErrorEnvelope(new AppError('VALIDATION_FAILED', undefined, { details: errors }), correlationId);
      /** @type {any} */ (envelope.body.error).eventRecordId = row.id;
      return envelope;
    },

    async recordRejected(auth, { raw, errorCode, detail }) {
      return db.transaction(async () => table.insert({
        id: newId(), business_id: auth.business.id, environment: auth.environment, website_id: auth.website.id, api_key_id: auth.key.id, event_id: null,
        event_type: typeof raw?.event_type === 'string' ? raw.event_type.slice(0, 64) : null, external_entity_id: null, occurred_at: null, received_at: now(),
        schema_version: typeof raw?.schema_version === 'string' ? raw.schema_version.slice(0, 16) : null, correlation_id: null, idempotency_key: null,
        payload: storable(raw ?? {}), payload_hash: null, status: 'rejected', error_code: errorCode, error_detail: detail, duplicate_count: 0, last_duplicate_at: null,
        processed_at: null, replay_count: 0, last_replayed_at: null, order_id: null,
      }));
    },

    /** @param {any} auth @param {any} envelope @param {any} options */
    async commit(auth, envelope, { idempotencyKey, correlationId, successStatus, hashType }) {
      const hash = hashOf(envelope, hashType);
      const attempt = () => db.transaction(async () => {
        const existing = table.findOne((r) => r.business_id === auth.business.id && r.environment === auth.environment && r.status !== 'rejected'
          && ((r.website_id === auth.website.id && r.event_id === envelope.event_id) || r.idempotency_key === idempotencyKey));
        if (existing) {
          if (existing.payload_hash !== hash) return { kind: 'conflict', row: existing };
          // A retry of an event that failed processing (for example an update that arrived before its order) is processed again.
          if (existing.status === 'failed') {
            const retried = table.update(existing.id, { duplicate_count: existing.duplicate_count + 1, last_duplicate_at: now() });
            return { kind: 'new', ...await service.project(retried, { businessId: auth.business.id }) };
          }
          return { kind: 'duplicate', row: table.update(existing.id, { duplicate_count: existing.duplicate_count + 1, last_duplicate_at: now() }) };
        }
        const stamp = now();
        const row = table.insert({
          id: newId(), business_id: auth.business.id, environment: auth.environment, website_id: auth.website.id, api_key_id: auth.key.id, event_id: envelope.event_id, event_type: envelope.event_type,
          external_entity_id: envelope.external_entity_id, occurred_at: envelope.occurred_at, received_at: stamp, schema_version: envelope.schema_version, correlation_id: envelope.correlation_id,
          idempotency_key: idempotencyKey, payload: storable(envelope), payload_hash: hash, status: 'accepted', error_code: null, error_detail: null, duplicate_count: 0, last_duplicate_at: null,
          processed_at: null, replay_count: 0, last_replayed_at: null, order_id: null,
        });
        return { kind: 'new', ...await service.project(row, { businessId: auth.business.id }) };
      });
      let result;
      try { result = await attempt(); } catch (error) {
        // Two identical requests racing: the unique constraint stops the second insert; running again returns it as a duplicate.
        if (error instanceof AppError && error.code === 'CONFLICT') result = await attempt(); else throw error;
      }
      return service.toResponse(result, { correlationId, successStatus, environment: auth.environment });
    },

    /** Apply an event to the business data (orders). Runs inside the caller's transaction. */
    async project(row, { businessId, replay = false }) {
      let outcome = { status: 'accepted', order: null, transition: null, created: false, error: null };
      if (ORDER_EVENT_TYPES.includes(row.event_type)) {
        const result = services.orders.applyEvent(row);
        outcome = result.ok
          ? { status: 'processed', order: result.order, transition: result.transition, created: result.created, error: null }
          : { status: 'failed', order: null, transition: null, created: false, error: { code: result.code, message: result.message } };
      }
      const patch = { status: outcome.status, processed_at: outcome.status === 'failed' ? null : now(), order_id: outcome.order?.id ?? row.order_id, error_code: outcome.error?.code ?? null, error_detail: outcome.error ?? null };
      if (replay) { patch.replay_count = row.replay_count + 1; patch.last_replayed_at = now(); }
      const updated = table.update(row.id, patch);
      if (outcome.status === 'failed') await services.deadLetters.record({ businessId, source: 'ingestion', referenceId: row.id, eventType: row.event_type, reason: outcome.error.message, payload: row.payload, attempts: updated.replay_count + 1 });
      else services.deadLetters.resolveFor({ businessId, source: 'ingestion', referenceId: row.id });
      // The voice layer reacts to the order inside the same transaction: the order and its confirmation call are created together or not at all.
      if (outcome.status === 'processed' && outcome.order && services.calls) await services.calls.onOrderProjected({ eventRow: updated, result: outcome });
      // Workflows react to every accepted event, orders or not (plan 4.5 triggers). A workflow problem never fails ingestion.
      if (outcome.status !== 'failed' && services.workflows) await services.workflows.onEvent({ eventRow: updated, result: outcome, replay });
      return { row: updated, ...outcome };
    },

    toResponse(result, { correlationId, successStatus, environment }) {
      const { row } = result;
      if (result.kind === 'conflict') {
        ingested.inc({ outcome: 'conflict', environment });
        return toErrorEnvelope(new AppError('CONFLICT', 'This event id was already used with different content', { details: { reason: 'idempotency_key_reuse', eventRecordId: row.id } }), correlationId);
      }
      if (result.kind === 'duplicate') {
        ingested.inc({ outcome: 'duplicate', environment });
        return { status: 200, headers: { 'idempotent-replayed': 'true' }, body: service.responseBody(row, { duplicate: true, order: row.order_id ? services.orders.get(row.business_id, row.order_id) : null, transition: null }) };
      }
      if (result.status === 'failed') {
        ingested.inc({ outcome: 'failed', environment });
        const envelope = toErrorEnvelope(new AppError('CONFLICT', result.error.message, { details: { reason: result.error.code, eventRecordId: row.id, retryable: true } }), correlationId);
        return envelope;
      }
      ingested.inc({ outcome: result.status, environment });
      return { status: successStatus(result), body: service.responseBody(row, { duplicate: false, order: result.order, transition: result.transition }) };
    },

    responseBody: (row, { duplicate, order, transition }) => ({
      id: row.id, eventId: row.event_id, eventType: row.event_type, status: row.status, duplicate, receivedAt: row.received_at,
      order: order ? services.orders.toPublic(order) : null, transition,
    }),

    /** Re-run processing for a stored event. Safe to repeat: stale and duplicate effects are ignored by the order rules. */
    async replay({ businessId, eventId, actorUser }) {
      const result = await db.transaction(async () => {
        const row = table.get(eventId);
        if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Event not found');
        if (row.status === 'rejected') throw new AppError('CONFLICT', 'Rejected events cannot be replayed. Send a corrected event instead');
        const outcome = await service.project(row, { businessId, replay: true });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'event.replayed', targetType: 'external_event', targetId: eventId, metadata: { eventType: row.event_type, outcome: outcome.status, replayCount: outcome.row.replay_count } });
        return outcome;
      });
      return { event: service.toPublic(result.row), status: result.status, error: result.error, transition: result.transition };
    },
  };
  return service;
}
