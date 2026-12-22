import {
  AppError, CONNECTOR_GENERIC_EVENT, CONNECTOR_LIMITS, MAX_FUTURE_SKEW_SECONDS, connectorKit, maskPhone, newId, normalizePhone, sha256Hex, toErrorEnvelope, validate, verifySignatureHeader,
} from '../../common/platform.mjs';
import { paginateNewest } from '../../common/pagination.mjs';
import { dataSchemaFor, maskPayload } from '../../common/event-schemas.mjs';

const HOUR_MS = 3_600_000;
const REJECTED_PER_HOUR = 200; // beyond this a flood of bad signatures is counted but no longer stored
const maskAnyPhone = (raw) => { const n = normalizePhone(raw); return n.valid ? maskPhone(n.e164) : '[invalid-phone]'; };
const sanitizeKey = (raw) => String(raw).replace(/[^A-Za-z0-9._:-]/g, '_').slice(0, 64);
const storable = (value) => { try { return Buffer.byteLength(JSON.stringify(value)) <= CONNECTOR_LIMITS.maxStoredPayloadBytes ? value : { truncated: true }; } catch { return { truncated: true }; } };

/** Header names any rule of the connector looks at: only these are kept with a stored request, so a replay can use them. Credentials are never kept. */
function referencedHeaders(rules) {
  const names = new Set();
  const addField = (f) => { if (f?.header) names.add(String(f.header).toLowerCase()); (f?.fields ?? []).forEach(addField); };
  for (const r of rules ?? []) {
    if (r.when?.source === 'header') names.add(String(r.when.key).toLowerCase());
    if (r.eventId?.source === 'header') names.add(String(r.eventId.key).toLowerCase());
    if (r.occurredAt?.header) names.add(String(r.occurredAt.header).toLowerCase());
    (r.fields ?? []).forEach(addField);
  }
  for (const c of connectorKit.CREDENTIAL_HEADERS) names.delete(c);
  return names;
}
const lowerHeaders = (raw) => Object.fromEntries(Object.entries(raw ?? {}).filter(([, v]) => typeof v === 'string' || Array.isArray(v)).map(([k, v]) => [k.toLowerCase(), String(Array.isArray(v) ? v[0] : v).slice(0, 300)]));

/** The inbound half of a connector: check who sent the request, choose a rule, map it to a standard event and hand it to the events service. */
export function createInbound(parts) {
  const { core, table, now, owned } = parts;
  const { db, clock, services, metrics } = core;
  const requests = db.table('connector_requests');
  const counter = metrics.counter('connector_requests_total', 'Inbound connector requests by outcome', ['outcome']);

  const toPublic = (r) => ({
    id: r.id, connectorId: r.connector_id, environment: r.environment, status: r.status, reason: r.reason, ruleId: r.rule_id, eventName: r.event_name, eventType: r.event_type,
    externalEventId: r.external_event_id, eventRecordId: r.event_record_id, bodyBytes: r.body_bytes, duplicateCount: r.duplicate_count, replayCount: r.replay_count,
    receivedAt: r.received_at, processedAt: r.processed_at, errors: r.error_detail?.errors ?? null, canReplay: Boolean(r.payload && !r.payload.truncated && !r.payload.redacted && r.status !== 'rejected'),
  });

  async function persist(existing, connector, fields) {
    return db.transaction(async () => {
      if (existing) return requests.update(existing.id, { ...fields, replay_count: existing.replay_count + 1, processed_at: now() });
      const row = requests.insert({
        id: newId(), business_id: connector.business_id, connector_id: connector.id, environment: connector.environment, status: 'failed', reason: null, rule_id: null, event_name: null, event_type: null,
        external_event_id: null, event_record_id: null, payload_hash: null, body_bytes: 0, meta: {}, payload: null, error_detail: null, duplicate_count: 0, replay_count: 0, received_at: now(), processed_at: now(), ...fields,
      });
      if (fields.status !== 'rejected') table.update(connector.id, { last_received_at: row.received_at });
      return row;
    });
  }

  /** Map one request and give it to the events service. Used for a fresh request and for a replay of a stored one. */
  async function processRequest({ connector, body, headers, rawBody, existing = null, correlationId }) {
    if (body === undefined) { // not JSON (for example the form-encoded ping some stores send when a webhook is saved): acknowledged, never stored
      counter.inc({ outcome: 'ignored' });
      const row = await persist(existing, connector, { status: 'ignored', reason: 'not_json', payload_hash: sha256Hex(rawBody ?? ''), body_bytes: Buffer.byteLength(rawBody ?? ''), meta: {}, payload: null });
      return { status: 200, body: { requestId: row.id, status: 'ignored', reason: 'not_json' } };
    }
    const meta = { headers: Object.fromEntries([...referencedHeaders(connector.rules)].filter((h) => headers[h] !== undefined).map((h) => [h, headers[h]])) };
    const common = { payload_hash: sha256Hex(rawBody ?? JSON.stringify(body)), body_bytes: Buffer.byteLength(rawBody ?? JSON.stringify(body)), meta, payload: storable(body) };
    const outcome = async (status, fields, response, outcomeLabel = status) => {
      counter.inc({ outcome: outcomeLabel });
      const row = await persist(existing, connector, { ...common, status, ...fields });
      return typeof response === 'function' ? response(row) : response;
    };

    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      const errors = [{ path: '(root)', message: 'must be a JSON object' }];
      return outcome('invalid', { reason: 'not_an_object', error_detail: { errors } }, toErrorEnvelope(new AppError('VALIDATION_FAILED', undefined, { details: errors }), correlationId));
    }
    const rule = connectorKit.selectRule(connector.rules, { body, headers });
    if (!rule) return outcome('ignored', { reason: 'no_matching_rule' }, (row) => ({ status: 200, body: { requestId: row.id, status: 'ignored', reason: 'no_matching_rule' } }));

    const mapped = connectorKit.mapRequest(rule, { body, headers });
    const base = { rule_id: rule.id, event_name: mapped.eventName, event_type: rule.event };
    if (!mapped.ok) {
      return outcome('invalid', { ...base, reason: 'mapping_failed', error_detail: { errors: mapped.errors } }, toErrorEnvelope(new AppError('VALIDATION_FAILED', undefined, { details: mapped.errors.map((e) => ({ path: `data.${e.path}`, message: e.message })) }), correlationId));
    }
    const schema = validate(dataSchemaFor(rule.event), mapped.data);
    if (!schema.ok) {
      const errors = schema.errors.map((e) => ({ path: e.path === '(root)' ? 'data' : `data.${e.path}`, message: e.message }));
      return outcome('invalid', { ...base, reason: 'schema_failed', error_detail: { errors } }, toErrorEnvelope(new AppError('VALIDATION_FAILED', undefined, { details: errors }), correlationId));
    }

    const eventKey = sanitizeKey(existing?.external_event_id ?? mapped.eventId ?? `h${common.payload_hash.slice(0, 40)}`);
    const website = services.websites.get(connector.business_id, connector.website_id);
    const skew = mapped.occurredAt ? Date.parse(mapped.occurredAt) - clock.nowMs() : 0;
    const envelope = {
      event_id: `cx_${eventKey}`, event_type: rule.event, schema_version: '1.0', occurred_at: mapped.occurredAt && skew <= MAX_FUTURE_SKEW_SECONDS * 1000 ? mapped.occurredAt : now(),
      correlation_id: correlationId, external_entity_id: null, data: schema.value,
      source: { connector_id: connector.id, name: mapped.eventName, rule_id: rule.id, category: connector.category },
    };
    envelope.external_entity_id = schema.value.order_id ? String(schema.value.order_id).slice(0, 100) : schema.value.entity_id ? String(schema.value.entity_id).slice(0, 100) : null;
    const auth = { business: { id: connector.business_id }, website: { id: website.id }, key: { id: null }, environment: connector.environment };
    const result = await services.events.commit(auth, envelope, { idempotencyKey: `cx:${connector.id.slice(0, 8)}:${eventKey}`.slice(0, 128), correlationId, successStatus: () => 202 });
    const fields = { ...base, external_event_id: eventKey };

    if (result.status === 202) {
      return outcome('processed', { ...fields, event_record_id: result.body.id, reason: null, error_detail: null }, (row) => ({ status: 202, body: { requestId: row.id, status: 'processed', eventName: mapped.eventName, event: { id: result.body.id, type: result.body.eventType, status: result.body.status, orderId: result.body.order?.id ?? null } } }));
    }
    if (result.status === 200 && result.body?.duplicate) {
      return outcome('duplicate', { ...fields, event_record_id: result.body.id, reason: 'already_received' }, (row) => ({ status: 200, headers: { 'idempotent-replayed': 'true' }, body: { requestId: row.id, status: 'duplicate', event: { id: result.body.id, type: result.body.eventType, status: result.body.status } } }));
    }
    const reason = result.body?.error?.details?.reason ?? 'event_not_accepted';
    return outcome('failed', { ...fields, reason, error_detail: { message: result.body?.error?.message ?? null, retryable: Boolean(result.body?.error?.details?.retryable) } }, result);
  }

  async function reject(connector, reason, ip) {
    counter.inc({ outcome: 'rejected' });
    const since = new Date(clock.nowMs() - HOUR_MS).toISOString();
    if (requests.count((r) => r.connector_id === connector.id && r.status === 'rejected' && r.received_at >= since) >= REJECTED_PER_HOUR) return;
    await persist(null, connector, { status: 'rejected', reason, meta: { ip: String(ip ?? '').slice(0, 64) }, payload: null });
  }

  const api = {
    toPublicRequest: toPublic,

    /** The public inbound address. Authenticated by the connector's own signature or secret, never by a session. */
    async receive({ connectorId, req, body, rawBody, ip, correlationId }) {
      const connector = table.get(connectorId);
      if (!connector || connector.status === 'archived') throw new AppError('NOT_FOUND', 'Connector not found');
      if (connector.direction === 'outbound') throw new AppError('CONFLICT', 'This connector only sends; it does not receive');
      const website = services.websites.get(connector.business_id, connector.website_id);
      if (!website || website.status !== 'active') throw new AppError('SERVICE_UNAVAILABLE', 'The connected system is disabled');
      const headers = lowerHeaders(req.headers);
      const check = connectorKit.verifyRequest({
        scheme: connector.auth_scheme, secrets: parts.service.inboundSecrets(connector), headers, rawBody: rawBody ?? '', header: connector.auth_header, encoding: connector.auth_encoding, prefix: connector.auth_prefix,
        platformVerify: ({ header, secrets, body: text }) => verifySignatureHeader({ header, secrets, body: text, toleranceSeconds: CONNECTOR_LIMITS.replayWindowSeconds, nowMs: clock.nowMs() }),
      });
      if (!check.valid) { await reject(connector, check.reason ?? 'bad_signature', ip); throw new AppError('UNAUTHENTICATED', 'The request signature or secret is missing or invalid', { details: { reason: check.reason } }); }
      if (connector.status === 'paused') throw new AppError('SERVICE_UNAVAILABLE', 'This connector is paused. Send the request again later', { headers: { 'retry-after': '300' } });
      if (Buffer.byteLength(rawBody ?? '') > CONNECTOR_LIMITS.maxInboundBytes) throw new AppError('PAYLOAD_TOO_LARGE');
      return processRequest({ connector, body, headers, rawBody, correlationId });
    },

    /** Run a stored request again, for example after the rules were fixed. Events are de-duplicated, so a request that already worked changes nothing. */
    async replayRequest({ businessId, id, actorUser }) {
      const row = requests.get(id);
      if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Request not found');
      if (row.status === 'rejected') throw new AppError('CONFLICT', 'A request that failed its signature check cannot be replayed');
      if (!row.payload || row.payload.truncated || row.payload.redacted) throw new AppError('CONFLICT', 'The body of this request is no longer stored, so it cannot be replayed');
      const connector = owned(businessId, row.connector_id);
      if (!connector || connector.status === 'archived') throw new AppError('CONFLICT', 'The connector is archived');
      const response = await processRequest({ connector, body: row.payload, headers: row.meta?.headers ?? {}, rawBody: JSON.stringify(row.payload), existing: row, correlationId: `replay_${row.id.slice(0, 8)}` });
      await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'connector_request.replayed', targetType: 'connector_request', targetId: id, metadata: { connectorId: connector.id, resultStatus: requests.get(id).status } });
      return { request: toPublic(requests.get(id)), httpStatus: response.status };
    },

    /** @param {any} businessId @param {any} [options] */
    listRequests(businessId, { connectorId, status, search, limit, cursor } = {}) {
      const needle = search?.toLowerCase();
      const rows = requests.find((r) => r.business_id === businessId && (!connectorId || r.connector_id === connectorId) && (!status || r.status === status)
        && (!needle || [r.external_event_id, r.event_name, r.event_type, r.reason].some((x) => x && String(x).toLowerCase().includes(needle))));
      const page = paginateNewest(rows, { limit, cursor }, (r) => r.received_at);
      return { items: page.items.map(toPublic), nextCursor: page.nextCursor };
    },

    /** One stored request with its body. Phone numbers are masked and the view is recorded as access to personal data. */
    async requestDetail({ businessId, id, actorUser }) {
      const row = requests.get(id);
      if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Request not found');
      await services.audit.recordPiiAccess({ businessId, actor: { userId: actorUser.id }, subjectType: 'connector_request', subjectId: id, fields: ['payload'], purpose: 'connector_request_detail' });
      return { request: toPublic(row), payload: row.payload && !row.payload.redacted && !row.payload.truncated ? maskPayload(row.payload, maskAnyPhone) : row.payload, headers: row.meta?.headers ?? {} };
    },

    /** Try a request against the saved rules, or against rules still being edited. Nothing is created and nothing is sent. */
    testMapping({ connector, rules, headers = {}, body }) {
      const list = rules ?? connector.rules;
      const issues = connectorKit.validateInboundRules(list, parts.service.kitOptions);
      const problems = issues.filter((i) => i.severity === 'error');
      if (problems.length) return { ok: false, matched: null, event: null, eventName: null, data: {}, errors: problems.map((p) => ({ path: p.path, message: p.message })), warnings: [], occurredAt: null };
      const run = connectorKit.dryRun(list, { body, headers: lowerHeaders(headers) });
      const errors = [...run.errors];
      if (run.matched && run.ok) {
        const schema = validate(dataSchemaFor(run.event), run.data);
        if (!schema.ok) errors.push(...schema.errors.map((e) => ({ path: e.path === '(root)' ? 'data' : `data.${e.path}`, message: e.message })));
      }
      return {
        ok: Boolean(run.matched) && errors.length === 0, matched: run.matched, event: run.event, eventName: run.eventName, eventId: run.eventId, occurredAt: run.occurredAt,
        data: maskPayload(run.data, maskAnyPhone), errors, warnings: issues.filter((i) => i.severity === 'warning').map((w) => ({ path: w.path, message: w.message })),
        note: run.matched ? (run.event === CONNECTOR_GENERIC_EVENT ? 'No standard event fits this request, so it is kept as a connector event that workflows can use through the inbound webhook trigger.' : null) : 'No rule matched this request, so a real request like it would be ignored.',
      };
    },

    // ---- privacy (called by the retention module inside its transaction)

    /** Blank the stored body of every request that mentions this customer's phone number. */
    redactCustomer(businessId, customer) {
      const digits = String(customer.phone ?? '').replace(/\D/g, '').slice(-10);
      if (digits.length < 7) return 0;
      let n = 0;
      for (const r of requests.find((x) => x.business_id === businessId && x.payload && !x.payload.redacted)) {
        if (JSON.stringify(r.payload).replace(/[\s+-]/g, '').includes(digits)) { requests.update(r.id, { payload: { redacted: true } }); n += 1; }
      }
      return n;
    },
    countOlder(businessId, cutoffIso) { return requests.count((r) => r.business_id === businessId && r.received_at < cutoffIso && r.payload && !r.payload.redacted); },
    redactOlder(businessId, cutoffIso) {
      let n = 0;
      for (const r of requests.find((x) => x.business_id === businessId && x.received_at < cutoffIso && x.payload && !x.payload.redacted)) { requests.update(r.id, { payload: { redacted: true } }); n += 1; }
      return n;
    },
  };
  return { api, processRequest };
}
