import { AppError, WORKFLOW_VARIABLES, checkTemplateText, maskPhone, newId, normalizePhone, renderText } from '../../common/platform.mjs';
import { evaluateWindow } from '../../common/time-zone.mjs';
import { paginateNewest } from '../../common/pagination.mjs';

const CHANNELS = ['sms', 'whatsapp'];
const MAX_BODY = 480;

/**
 * SMS and WhatsApp (plan 2.2 "fallback through approved providers"). Only approved templates can be sent. Every send passes the same consent,
 * opt-out, quiet-hours and pause checks as a call. The sandbox adapter simulates delivery for the test environment. A live provider adapter is
 * registered through `registerAdapter`; until one exists, live messages are blocked and say why instead of pretending to send.
 */
export function createMessagingService(core) {
  const { db, clock, services, metrics } = core;
  const templates = db.table('message_templates');
  const log = db.table('messages');
  const now = () => clock.now().toISOString();
  const sent = metrics.counter('messages_total', 'Messages by channel and result', ['channel', 'result']);
  const adapters = new Map();

  /** The sandbox adapter: accepts everything for numbers it is given and costs nothing. Numbers ending in 0000 fail, so failure paths can be tested. */
  const sandbox = { name: 'sandbox', supports: CHANNELS, async send({ to, channel }) { if (/0000$/.test(to)) throw Object.assign(new Error('The sandbox rejected this number'), { code: 'rejected' }); return { providerRef: `sbx_${newId().slice(0, 8)}`, costMinor: 0, channel }; } };
  adapters.set('test', sandbox);

  const publicTemplate = (t) => ({ id: t.id, channel: t.channel, name: t.name, language: t.language, body: t.body, status: t.status, variables: WORKFLOW_VARIABLES.filter((n) => t.body.includes(`{${n}}`)), approvedAt: t.approved_at, createdAt: t.created_at, updatedAt: t.updated_at });
  const publicMessage = (m) => ({ id: m.id, environment: m.environment, channel: m.channel, templateId: m.template_id, executionId: m.execution_id, customerId: m.customer_id, purpose: m.purpose, phone: m.phone ? maskPhone(m.phone) : null, status: m.status, reason: m.reason, provider: m.provider, costMinor: m.cost_minor, createdAt: m.created_at, sentAt: m.sent_at });
  const checkBody = (body, errors) => {
    for (const problem of checkTemplateText(body)) errors.push({ path: 'body', message: problem });
    if (body.length > MAX_BODY) errors.push({ path: 'body', message: `must be at most ${MAX_BODY} characters` });
  };

  const service = {
    channels: CHANNELS,
    registerAdapter(environment, adapter) { adapters.set(environment, adapter); },
    adapterFor: (environment) => adapters.get(environment) ?? null,

    /** @param {string} businessId @param {{ channel?: string, status?: string }} [query] */
    listTemplates(businessId, { channel, status } = {}) {
      return templates.find((t) => t.business_id === businessId && (!channel || t.channel === channel) && (!status || t.status === status)).sort((a, b) => a.name.localeCompare(b.name)).map(publicTemplate);
    },
    getTemplate: (businessId, id) => { const row = templates.get(id); return row && row.business_id === businessId ? row : null; },

    async createTemplate({ businessId, actorUser, channel, name, body, language = 'bn' }) {
      const errors = []; checkBody(body, errors);
      if (errors.length) throw new AppError('VALIDATION_FAILED', undefined, { details: errors });
      return db.transaction(async () => {
        if (templates.findOne((t) => t.business_id === businessId && t.channel === channel && t.name === name && t.language === language)) throw new AppError('CONFLICT', 'A template with this name already exists for this channel and language');
        const stamp = now();
        const row = templates.insert({ id: newId(), business_id: businessId, channel, name, language, body, status: 'draft', approved_by: null, approved_at: null, created_by: actorUser.id, created_at: stamp, updated_at: stamp });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'message_template.created', targetType: 'message_template', targetId: row.id, metadata: { channel, name } });
        return publicTemplate(row);
      });
    },

    /** Changing the wording of an approved template sends it back to draft: the approved text is exactly what customers receive. */
    async updateTemplate({ businessId, actorUser, id, patch }) {
      const errors = []; if (patch.body !== undefined) checkBody(patch.body, errors);
      if (errors.length) throw new AppError('VALIDATION_FAILED', undefined, { details: errors });
      return db.transaction(async () => {
        const row = service.getTemplate(businessId, id);
        if (!row) throw new AppError('NOT_FOUND', 'Message template not found');
        if (row.status === 'retired') throw new AppError('CONFLICT', 'A retired template cannot be changed. Create a new one');
        const next = { updated_at: now() };
        if (patch.name !== undefined) next.name = patch.name;
        if (patch.body !== undefined && patch.body !== row.body) Object.assign(next, { body: patch.body, status: 'draft', approved_by: null, approved_at: null });
        const updated = templates.update(id, next);
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'message_template.updated', targetType: 'message_template', targetId: id, metadata: { fields: Object.keys(patch), backToDraft: next.status === 'draft' } });
        return publicTemplate(updated);
      });
    },

    async setTemplateStatus({ businessId, actorUser, id, status }) {
      return db.transaction(async () => {
        const row = service.getTemplate(businessId, id);
        if (!row) throw new AppError('NOT_FOUND', 'Message template not found');
        if (row.status === status) return publicTemplate(row);
        if (status === 'approved' && row.status !== 'draft') throw new AppError('CONFLICT', 'Only a draft template can be approved');
        const updated = templates.update(id, status === 'approved' ? { status, approved_by: actorUser.id, approved_at: now(), updated_at: now() } : { status, updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: `message_template.${status}`, targetType: 'message_template', targetId: id, metadata: { channel: row.channel, name: row.name } });
        return publicTemplate(updated);
      });
    },

    list(businessId, query = {}) {
      const rows = log.find((m) => m.business_id === businessId && (!query.environment || m.environment === query.environment) && (!query.status || m.status === query.status) && (!query.executionId || m.execution_id === query.executionId) && (!query.customerId || m.customer_id === query.customerId));
      const page = paginateNewest(rows, query); return { items: page.items.map(publicMessage), nextCursor: page.nextCursor };
    },

    /**
     * Send one approved template to one customer. Returns { handle, reason } where handle is sent, failed or blocked. Always writes a row so the
     * history shows what happened and why. Runs inside the caller's transaction for the row, and calls the adapter outside any held lock.
     */
    async send({ businessId, environment, templateId, customer, variables, purpose, executionId = null }) {
      const template = service.getTemplate(businessId, templateId);
      const base = { id: newId(), business_id: businessId, environment, channel: template?.channel ?? 'sms', template_id: template?.id ?? null, execution_id: executionId, customer_id: customer?.id ?? null, purpose, phone: customer?.phone ?? null, body: null, provider: null, provider_ref: null, cost_minor: 0, created_at: now(), sent_at: null };
      const settle = async (status, reason, extra = {}) => { const row = await db.transaction(async () => log.insert({ ...base, status, reason, ...extra })); sent.inc({ channel: base.channel, result: status }); return { handle: status, reason, message: publicMessage(row) }; };
      if (!template || template.status !== 'approved') return settle('blocked', template ? 'template_not_approved' : 'template_missing');
      if (!customer?.phone || !normalizePhone(customer.phone).valid) return settle('blocked', 'invalid_number');
      if (!services.customers.hasConsent(businessId, customer.id, purpose, { explicitOnly: services.contactPolicy.effective(businessId).requireExplicitConsent })) return settle('blocked', 'no_consent');
      if (services.customers.findSuppression(businessId, customer.phone, { essential: purpose === 'transactional' })) return settle('blocked', 'suppressed');
      const policy = services.contactPolicy.effective(businessId);
      if (services.contactPolicy.emergencyStop().enabled) return settle('blocked', 'emergency_stop');
      if (policy.paused) return settle('blocked', 'business_paused');
      const business = services.businesses.get(businessId);
      const window = /** @type {any} */ (evaluateWindow({ ms: clock.nowMs(), timeZone: business.timezone, ...policy, customerStart: customer.preferred_window_start ?? null, customerEnd: customer.preferred_window_end ?? null }));
      if (!window.allowed) return settle('blocked', window.reason);
      const adapter = adapters.get(environment);
      if (!adapter || !adapter.supports.includes(template.channel)) return settle('blocked', 'no_live_messaging_provider');
      const planGate = await services.billing.checkMessage({ businessId, environment, channel: template.channel });
      if (!planGate.ok) return settle('blocked', planGate.reason);
      const rendered = renderText(template.body, variables);
      if (rendered.missing.length) return settle('blocked', `missing_value_${rendered.missing[0]}`);
      try {
        const out = await adapter.send({ to: customer.phone, body: rendered.text, channel: template.channel, clientReference: base.id });
        return settle('sent', null, { body: rendered.text, provider: adapter.name, provider_ref: out.providerRef, cost_minor: out.costMinor ?? 0, sent_at: now() });
      } catch (error) { return settle('failed', String(error?.code ?? 'provider_error'), { body: rendered.text, provider: adapter.name }); }
    },

    /** A plain text copy to a staff member who put their number in the notification settings. Staff opted in there, so customer consent does not apply. Nothing is logged when no provider exists. */
    async sendStaff({ businessId, environment, channel, phone, body }) {
      const adapter = adapters.get(environment);
      if (!adapter || !adapter.supports.includes(channel)) return { handle: 'skipped', reason: 'no_live_messaging_provider' };
      try {
        const out = await adapter.send({ to: phone, body: String(body).slice(0, MAX_BODY), channel, clientReference: newId() });
        await db.transaction(async () => log.insert({ id: newId(), business_id: businessId, environment, channel, template_id: null, execution_id: null, customer_id: null, purpose: 'staff', phone, body: String(body).slice(0, MAX_BODY), status: 'sent', reason: null, provider: adapter.name, provider_ref: out.providerRef, cost_minor: out.costMinor ?? 0, created_at: now(), sent_at: now() }));
        sent.inc({ channel, result: 'sent' }); return { handle: 'sent' };
      } catch (error) { sent.inc({ channel, result: 'failed' }); return { handle: 'failed', reason: String(error?.code ?? 'provider_error') }; }
    },

    /** Erase message content and numbers for one customer (privacy requests). The row stays so counts and costs remain correct. */
    redactCustomer(businessId, customerId) {
      let n = 0;
      for (const m of log.find((x) => x.business_id === businessId && x.customer_id === customerId && (x.phone || x.body))) { log.update(m.id, { phone: null, body: null }); n += 1; }
      return n;
    },
  };
  return service;
}
