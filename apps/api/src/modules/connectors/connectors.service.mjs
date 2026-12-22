import {
  AppError, CONNECTOR_CATEGORIES, CONNECTOR_GENERIC_EVENT, CONNECTOR_LIMITS, INBOUND_EVENTS, OUTBOUND_EVENTS, checkWebhookUrl, connectorKit, generateSigningSecret, newId, secretHint,
} from '../../common/platform.mjs';
import { createInbound } from './connectors.inbound.mjs';
import { createOutbound } from './connectors.outbound.mjs';

const HOUR_MS = 3_600_000;
const STANDARD_INBOUND = Object.freeze(Object.keys(INBOUND_EVENTS));
const STANDARD_OUTBOUND = Object.freeze(Object.keys(OUTBOUND_EVENTS));

/**
 * Connectors (plan 4.2 "CRM, ERP, payment and shipping connectors", 4.5 "inbound webhook"). A connector is one connected system with:
 *  - an inbound address that system calls, proved by a signature or secret, and mapping rules that turn each request into a standard platform event
 *    (so orders, workflows, retries, idempotency and the outbox all behave exactly as they do for the events API);
 *  - optional outbound rules that send chosen platform events to that system as a JSON request, with retries, a log and a circuit breaker.
 * Every connector belongs to a workspace and one environment. A connector is attached to a website record (its "connected system" in the integration hub),
 * so disabling that website also stops the connector.
 */
export function createConnectorsService(core) {
  const { db, clock, services, metrics, config } = core;
  const table = db.table('connectors');
  const now = () => clock.now().toISOString();
  const secretBox = () => core.secretBox;
  const policy = { allowHttp: config.integrations.allowInsecureWebhookUrls, allowPrivate: config.integrations.allowPrivateWebhookTargets };
  const created = metrics.counter('connectors_created_total', 'Connectors created by category', ['category']);

  const ctxIn = (id) => `connector:${id}:inbound`;
  const ctxOut = (id) => `connector:${id}:outbound`;
  const owned = (businessId, id) => { const row = table.get(id); return row && row.business_id === businessId ? row : null; };
  /** @type {any} */
  const kitOptions = { eventTypes: STANDARD_INBOUND, genericEvent: CONNECTOR_GENERIC_EVENT };
  const issuesToDetails = (issues) => issues.filter((i) => i.severity === 'error').map((i) => ({ path: i.path, message: i.message }));

  const parts = { core, table, now, owned, ctxIn, ctxOut, policy };
  const service = {
    owned, ctxIn, ctxOut, policy, kitOptions,
    categories: CONNECTOR_CATEGORIES,

    /** Secrets for checking an inbound request: the current one, and the previous one while its grace period lasts. */
    inboundSecrets(row) {
      const list = [secretBox().open(row.secret_sealed, ctxIn(row.id))];
      if (row.previous_secret_sealed && row.previous_secret_expires_at > now()) list.push(secretBox().open(row.previous_secret_sealed, ctxIn(row.id)));
      return list;
    },
    outboundCredential: (row) => (row.outbound_credential_sealed ? secretBox().open(row.outbound_credential_sealed, ctxOut(row.id)) : null),

    toPublic(row) {
      return {
        id: row.id, name: row.name, environment: row.environment, websiteId: row.website_id, category: row.category, profile: row.profile, direction: row.direction, status: row.status,
        auth: { scheme: row.auth_scheme, header: row.auth_header, encoding: row.auth_encoding, prefix: row.auth_prefix },
        signingHint: row.signing_hint, previousSecretExpiresAt: row.previous_secret_expires_at && row.previous_secret_expires_at > now() ? row.previous_secret_expires_at : null,
        inboundPath: `/api/v1/connector-inbound/${row.id}`, rules: row.rules,
        outbound: {
          enabled: row.outbound_enabled, url: row.outbound_url, auth: row.outbound_auth, authHeader: row.outbound_auth_header, credentialHint: row.outbound_credential_hint,
          rules: row.outbound_rules, consecutiveFailures: row.consecutive_failures, circuitOpenUntil: row.circuit_open_until && row.circuit_open_until > now() ? row.circuit_open_until : null,
        },
        lastReceivedAt: row.last_received_at, lastDeliveryAt: row.last_delivery_at, createdAt: row.created_at, updatedAt: row.updated_at, archivedAt: row.archived_at,
      };
    },

    catalog() {
      return {
        categories: CONNECTOR_CATEGORIES, profiles: connectorKit.CONNECTOR_PROFILES.map((p) => ({ id: p.id, label: p.label, category: p.category, direction: p.direction, verified: p.verified, summary: p.summary, notes: p.notes, auth: p.auth, rules: p.rules, outboundRules: p.outboundRules, samples: p.samples })),
        inboundEvents: INBOUND_EVENTS, genericEvent: CONNECTOR_GENERIC_EVENT, outboundEvents: OUTBOUND_EVENTS, transforms: connectorKit.TRANSFORM_NAMES, requiredTargets: connectorKit.REQUIRED_TARGETS,
      };
    },

    /** @param {any} businessId @param {any} [options] */
    list(businessId, { environment, includeArchived = false } = {}) {
      return table.find((r) => r.business_id === businessId && (!environment || r.environment === environment) && (includeArchived || r.status !== 'archived'))
        .sort((a, b) => a.created_at.localeCompare(b.created_at)).map((r) => ({ ...service.toPublic(r), activity: service.activity(r) }));
    },

    get(businessId, id) {
      const row = owned(businessId, id);
      if (!row) throw new AppError('NOT_FOUND', 'Connector not found');
      return { ...service.toPublic(row), activity: service.activity(row) };
    },

    /** Checks the rules and the destination of an outbound setup; throws VALIDATION_FAILED with every problem found. */
    checkConfig({ rules, outboundRules, outboundUrl, outboundAuth, outboundAuthHeader, outboundCredential, outboundEnabled, direction }) {
      const details = [];
      if (rules !== undefined) details.push(...issuesToDetails(connectorKit.validateInboundRules(rules, kitOptions)));
      if (outboundRules !== undefined) details.push(...issuesToDetails(connectorKit.validateOutboundRules(outboundRules, { eventTypes: STANDARD_OUTBOUND })));
      if (outboundUrl) { const check = /** @type {any} */ (checkWebhookUrl(outboundUrl, policy)); if (!check.ok) details.push({ path: 'outbound.url', message: check.reason }); }
      if (outboundEnabled && !outboundUrl) details.push({ path: 'outbound.url', message: 'add the address to send to before turning sending on' });
      if (outboundAuth === 'header' && !/^[A-Za-z0-9-]{1,64}$/.test(String(outboundAuthHeader ?? ''))) details.push({ path: 'outbound.authHeader', message: 'must be a header name' });
      if (['bearer', 'header', 'basic'].includes(outboundAuth) && outboundCredential !== undefined && String(outboundCredential).length < 1) details.push({ path: 'outbound.credential', message: 'is empty' });
      if (outboundAuth === 'basic' && outboundCredential && !String(outboundCredential).includes(':')) details.push({ path: 'outbound.credential', message: 'must be username:password' });
      if (direction === 'inbound' && outboundEnabled) details.push({ path: 'outbound.enabled', message: 'an inbound-only connector cannot send' });
      if (details.length) throw new AppError('VALIDATION_FAILED', undefined, { details });
    },

    async create({ businessId, actorUser, environment, name, profile: profileId, category, direction, websiteId, auth, rules, outbound }) {
      const profile = profileId ? connectorKit.profileById(profileId) : null;
      if (profileId && !profile) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'profile', message: 'is not a known starter profile' }] });
      const chosen = {
        category: category ?? profile?.category ?? 'other', direction: direction ?? profile?.direction ?? 'both',
        auth: { ...(profile?.auth ?? { scheme: 'hmac_sha256', header: 'x-signature', encoding: 'hex', prefix: '' }), ...(auth ?? {}) },
        rules: rules ?? structuredClone(profile?.rules ?? []), outboundRules: outbound?.rules ?? structuredClone(profile?.outboundRules ?? []),
      };
      const out = outbound ?? {};
      service.checkConfig({ rules: chosen.rules, outboundRules: chosen.outboundRules, outboundUrl: out.url, outboundAuth: out.auth, outboundAuthHeader: out.authHeader, outboundCredential: out.credential, outboundEnabled: out.enabled, direction: chosen.direction });
      return db.transaction(async () => {
        if (table.count((r) => r.business_id === businessId && r.status !== 'archived') >= CONNECTOR_LIMITS.maxPerWorkspace) throw new AppError('CONFLICT', `A workspace can have at most ${CONNECTOR_LIMITS.maxPerWorkspace} connectors`);
        if (table.findOne((r) => r.business_id === businessId && r.environment === environment && r.name === name)) throw new AppError('CONFLICT', 'A connector with this name already exists in this environment');
        let website;
        if (websiteId) { website = services.websites.get(businessId, websiteId); if (!website) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'websiteId', message: 'is not a website of this workspace' }] }); } else {
          const made = await services.websites.create({ businessId, actorUser, name: `Connector: ${name}`.slice(0, 80), kind: chosen.category === 'ecommerce' ? 'website' : 'other', baseUrl: undefined, requireSignedEvents: false });
          website = services.websites.get(businessId, made.website.id);
        }
        const id = newId(); const secret = generateSigningSecret(); const stamp = now();
        const credential = out.credential ? String(out.credential) : null;
        const row = table.insert({
          id, business_id: businessId, environment, website_id: website.id, name, category: chosen.category, profile: profile?.id ?? null, direction: chosen.direction, status: 'active',
          auth_scheme: chosen.auth.scheme, auth_header: chosen.auth.header ?? 'x-signature', auth_encoding: chosen.auth.encoding ?? 'hex', auth_prefix: chosen.auth.prefix ?? '',
          secret_sealed: secretBox().seal(secret, ctxIn(id)), signing_hint: secretHint(secret), previous_secret_sealed: null, previous_secret_expires_at: null,
          rules: chosen.rules, outbound_enabled: Boolean(out.enabled), outbound_url: out.url ?? null, outbound_auth: out.auth ?? 'none', outbound_auth_header: out.authHeader ?? null,
          outbound_credential_sealed: credential ? secretBox().seal(credential, ctxOut(id)) : null, outbound_credential_hint: credential ? secretHint(credential) : null,
          outbound_rules: chosen.outboundRules, consecutive_failures: 0, circuit_open_until: null, last_received_at: null, last_delivery_at: null,
          created_by: actorUser.id, created_at: stamp, updated_at: stamp, archived_at: null,
        });
        created.inc({ category: row.category });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'connector.created', targetType: 'connector', targetId: id, metadata: { name, environment, category: row.category, profile: row.profile, direction: row.direction } });
        return { connector: service.toPublic(row), signingSecret: secret };
      });
    },

    async update({ businessId, actorUser, id, patch }) {
      const current = owned(businessId, id);
      if (!current) throw new AppError('NOT_FOUND', 'Connector not found');
      if (current.status === 'archived') throw new AppError('CONFLICT', 'An archived connector cannot be changed');
      const out = patch.outbound ?? {};
      const direction = patch.direction ?? current.direction;
      service.checkConfig({
        rules: patch.rules, outboundRules: out.rules, outboundUrl: (out.url !== undefined ? out.url : current.outbound_url) || undefined, outboundAuth: out.auth ?? current.outbound_auth, outboundAuthHeader: out.authHeader ?? current.outbound_auth_header, outboundCredential: out.credential,
        outboundEnabled: out.enabled ?? current.outbound_enabled, direction,
      });
      return db.transaction(async () => {
        const row = owned(businessId, id);
        const next = { updated_at: now() };
        if (patch.name !== undefined) {
          if (table.findOne((r) => r.business_id === businessId && r.environment === row.environment && r.name === patch.name && r.id !== id)) throw new AppError('CONFLICT', 'A connector with this name already exists in this environment');
          next.name = patch.name;
        }
        if (patch.status !== undefined) next.status = patch.status;
        if (patch.direction !== undefined) next.direction = patch.direction;
        if (patch.category !== undefined) next.category = patch.category;
        // the platform's own signed format has its own header unless one is given
        if (patch.auth) { const a = patch.auth; if (a.scheme !== undefined) next.auth_scheme = a.scheme; if (a.header !== undefined) next.auth_header = a.header; else if (a.scheme === 'platform_signature') next.auth_header = 'x-vap-signature'; if (a.encoding !== undefined) next.auth_encoding = a.encoding; if (a.prefix !== undefined) next.auth_prefix = a.prefix; }
        if (patch.rules !== undefined) next.rules = patch.rules;
        if (patch.outbound) {
          if (out.enabled !== undefined) next.outbound_enabled = out.enabled;
          if (out.url !== undefined) next.outbound_url = out.url || null;
          if (out.auth !== undefined) next.outbound_auth = out.auth;
          if (out.authHeader !== undefined) next.outbound_auth_header = out.authHeader || null;
          if (out.rules !== undefined) next.outbound_rules = out.rules;
          if (out.credential !== undefined) {
            next.outbound_credential_sealed = out.credential ? secretBox().seal(String(out.credential), ctxOut(id)) : null;
            next.outbound_credential_hint = out.credential ? secretHint(String(out.credential)) : null;
          }
          if (out.auth === 'none') { next.outbound_credential_sealed = null; next.outbound_credential_hint = null; }
        }
        const updated = table.update(id, next);
        if (next.status === 'paused' || next.status === 'archived') await parts.outbound.api.cancelOpen(id, next.status === 'archived' ? 'The connector was archived' : null);
        const changed = Object.keys(next).filter((k) => k !== 'updated_at' && !/sealed/.test(k));
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: next.status && next.status !== row.status ? `connector.${next.status === 'active' ? 'resumed' : next.status}` : 'connector.updated', targetType: 'connector', targetId: id, metadata: { fields: changed, credentialChanged: out.credential !== undefined } });
        return service.toPublic(updated);
      });
    },

    async archive({ businessId, actorUser, id }) {
      return service.update({ businessId, actorUser, id, patch: { status: 'archived' } });
    },

    /** New inbound secret. For the grace period requests signed with the old one are still accepted, so the other system can switch without dropping events. */
    async rotateSecret({ businessId, actorUser, id, graceHours = 24 }) {
      return db.transaction(async () => {
        const row = owned(businessId, id);
        if (!row || row.status === 'archived') throw new AppError('NOT_FOUND', 'Connector not found');
        const secret = generateSigningSecret();
        const updated = table.update(id, {
          secret_sealed: secretBox().seal(secret, ctxIn(id)), signing_hint: secretHint(secret),
          previous_secret_sealed: graceHours > 0 ? row.secret_sealed : null, previous_secret_expires_at: graceHours > 0 ? new Date(clock.nowMs() + graceHours * HOUR_MS).toISOString() : null, updated_at: now(),
        });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'connector.secret_rotated', targetType: 'connector', targetId: id, metadata: { graceHours } });
        return { connector: service.toPublic(updated), signingSecret: secret };
      });
    },

    /** Numbers for the last 24 hours, shown on the connector card. */
    activity(row) {
      const since = new Date(clock.nowMs() - 24 * HOUR_MS).toISOString();
      const requests = db.table('connector_requests').find((r) => r.connector_id === row.id && r.received_at >= since);
      const deliveries = db.table('connector_deliveries').find((d) => d.connector_id === row.id && d.created_at >= since);
      const n = (rows, key, value) => rows.filter((r) => r[key] === value).length;
      return {
        received: requests.length, processed: n(requests, 'status', 'processed'), problems: requests.filter((r) => ['invalid', 'failed', 'rejected'].includes(r.status)).length,
        sent: n(deliveries, 'status', 'delivered'), sendFailures: n(deliveries, 'status', 'dead'), sendPending: deliveries.filter((d) => ['pending', 'sending', 'retrying'].includes(d.status)).length,
      };
    },

    /** Everything the connectors saw over a window, for the overview. */
    stats(businessId, hours = 24) {
      const since = new Date(clock.nowMs() - hours * HOUR_MS).toISOString();
      const requests = db.table('connector_requests').find((r) => r.business_id === businessId && r.received_at >= since);
      const deliveries = db.table('connector_deliveries').find((d) => d.business_id === businessId && d.created_at >= since);
      const by = (rows, key) => rows.reduce((o, r) => { o[r[key]] = (o[r[key]] ?? 0) + 1; return o; }, {});
      return { hours, connectors: table.count((r) => r.business_id === businessId && r.status !== 'archived'), requests: { total: requests.length, ...by(requests, 'status') }, deliveries: { total: deliveries.length, ...by(deliveries, 'status') } };
    },

    /** The connector row for a workflow trigger or dropdown: id and name only. */
    options(businessId, environment) {
      return table.find((r) => r.business_id === businessId && r.status !== 'archived' && (!environment || r.environment === environment) && r.direction !== 'outbound').map((r) => ({ id: r.id, name: r.name, category: r.category, environment: r.environment, eventNames: [...new Set((r.rules ?? []).map((x) => x.eventName ?? x.id))] }));
    },
  };

  parts.service = service;
  parts.inbound = createInbound(parts);
  parts.outbound = createOutbound(parts);
  Object.assign(service, parts.inbound.api, parts.outbound.api);
  return service;
}
