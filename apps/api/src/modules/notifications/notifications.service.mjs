import { AppError, ROLES, maskPhone, newId, normalizePhone } from '../../common/platform.mjs';
import { paginateNewest } from '../../common/pagination.mjs';

const SEVERITY_RANK = { info: 0, warning: 1, critical: 2 };
const DEFAULT_SETTINGS = { minSeverityForCopies: 'warning', sms: { enabled: false, numbers: [] }, whatsapp: { enabled: false, numbers: [] }, email: { enabled: false, addresses: [] } };
const MAX_NUMBERS = 5;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const maskEmail = (a) => { const [local, domain] = String(a).split('@'); return `${local.slice(0, 1)}***@${domain}`; };

/**
 * Staff notifications (Phase 4 deferred item "notifications for alerts"). Every notice lands in the dashboard inbox of the roles it is addressed to.
 * Copies by SMS or WhatsApp go to numbers staff chose in the notification settings, and only when a messaging provider exists for the environment.
 * Phase 8 part 2 adds email as a third copy channel: the addresses staff chose, sent through the mail service (which sends nothing until a real mail adapter is registered).
 */
export function createNotificationsService(core) {
  const { db, clock, services, metrics } = core;
  const table = db.table('notifications');
  const reads = db.table('notification_reads');
  const settingsTable = db.table('notification_settings');
  const now = () => clock.now().toISOString();
  const created = metrics.counter('notifications_total', 'Staff notifications by kind and severity', ['kind', 'severity']);
  const roleValues = Object.values(ROLES);

  const settingsOf = (businessId) => ({ ...DEFAULT_SETTINGS, ...(settingsTable.findOne((s) => s.business_id === businessId)?.settings ?? {}) });
  const publicSettings = (businessId) => {
    const s = settingsOf(businessId);
    return {
      minSeverityForCopies: s.minSeverityForCopies,
      sms: { enabled: s.sms.enabled, numbers: s.sms.numbers.map(maskPhone), count: s.sms.numbers.length },
      whatsapp: { enabled: s.whatsapp.enabled, numbers: s.whatsapp.numbers.map(maskPhone), count: s.whatsapp.numbers.length },
      email: { enabled: s.email.enabled, addresses: s.email.addresses.map(maskEmail), count: s.email.addresses.length },
      liveMessagingAvailable: Boolean(services.messaging.adapterFor('live')), liveEmailAvailable: services.mail.isLive(), maxNumbersPerChannel: MAX_NUMBERS,
    };
  };
  const toPublic = (n, readSet) => ({ id: n.id, kind: n.kind, severity: n.severity, title: n.title, body: n.body, link: n.link, sourceType: n.source_type, sourceRef: n.source_ref, createdAt: n.created_at, read: readSet.has(n.id) });
  const visibleTo = (businessId, role) => table.find((n) => n.business_id === businessId && n.audience_roles.includes(role));

  const service = {
    /**
     * Add a notice. The same source and title is not added twice within an hour, so a flapping rule does not fill the inbox.
     * Copies by SMS or WhatsApp are sent after the notice is stored and never fail the caller.
     */
    async notify({ businessId, kind, severity = 'info', title, body = null, link = null, roles, sourceType = null, sourceRef = null, environment = 'live', alsoSend = false }) {
      const audience = (roles ?? []).filter((r) => roleValues.includes(r));
      if (!audience.length) return null;
      const cutoff = new Date(clock.nowMs() - 3_600_000).toISOString();
      const same = sourceRef ? table.findOne((n) => n.business_id === businessId && n.kind === kind && n.source_type === sourceType && n.source_ref === sourceRef && n.title === title && n.created_at >= cutoff) : null;
      if (same) return same;
      const row = await db.transaction(async () => table.insert({ id: newId(), business_id: businessId, kind, severity, title: String(title).slice(0, 120), body: body ? String(body).slice(0, 500) : null, link, audience_roles: audience, source_type: sourceType, source_ref: sourceRef, created_at: now() }));
      created.inc({ kind, severity });
      const s = settingsOf(businessId);
      if (alsoSend || SEVERITY_RANK[severity] >= SEVERITY_RANK[s.minSeverityForCopies]) {
        const text = `${row.title}${row.body ? `: ${row.body}` : ''}`;
        if (s.email?.enabled) {
          for (const to of s.email.addresses) { try { await services.mail.send({ to, kind: 'staff_notice', subject: `EZ Calling AI: ${row.title}`.slice(0, 200), body: `${text}\n\nOpen the dashboard to see the details.`, businessId }); } catch { /* a failed copy never blocks the notice */ } }
        }
        for (const channel of ['sms', 'whatsapp']) {
          if (!s[channel].enabled) continue;
          for (const phone of s[channel].numbers) { try { await services.messaging.sendStaff({ businessId, environment, channel, phone, body: text }); } catch { /* a failed copy never blocks the notice */ } }
        }
      }
      return row;
    },

    list({ businessId, userId, role, unreadOnly = false, limit, cursor }) {
      const readSet = new Set(reads.find((r) => r.business_id === businessId && r.user_id === userId).map((r) => r.notification_id));
      let rows = visibleTo(businessId, role);
      if (unreadOnly) rows = rows.filter((n) => !readSet.has(n.id));
      const page = paginateNewest(rows, { limit, cursor });
      return { items: page.items.map((n) => toPublic(n, readSet)), nextCursor: page.nextCursor, unread: service.unreadCount({ businessId, userId, role }) };
    },

    unreadCount({ businessId, userId, role }) {
      const readSet = new Set(reads.find((r) => r.business_id === businessId && r.user_id === userId).map((r) => r.notification_id));
      return visibleTo(businessId, role).filter((n) => !readSet.has(n.id)).length;
    },

    async markRead({ businessId, userId, role, ids = null }) {
      return db.transaction(async () => {
        const readSet = new Set(reads.find((r) => r.business_id === businessId && r.user_id === userId).map((r) => r.notification_id));
        const targets = visibleTo(businessId, role).filter((n) => !readSet.has(n.id) && (!ids || ids.includes(n.id)));
        for (const n of targets) reads.insert({ id: newId(), business_id: businessId, notification_id: n.id, user_id: userId, read_at: now() });
        return { marked: targets.length, unread: service.unreadCount({ businessId, userId, role }) };
      });
    },

    settings: publicSettings,

    async updateSettings({ businessId, actorUser, patch }) {
      const errors = [];
      const next = settingsOf(businessId);
      if (patch.minSeverityForCopies !== undefined) next.minSeverityForCopies = patch.minSeverityForCopies;
      for (const channel of ['sms', 'whatsapp']) {
        const p = patch[channel]; if (!p) continue;
        const current = { ...next[channel] };
        if (p.enabled !== undefined) current.enabled = p.enabled;
        if (p.numbers !== undefined) {
          const e164 = [];
          p.numbers.forEach((raw, i) => { const n = normalizePhone(raw); if (!n.valid) errors.push({ path: `${channel}.numbers[${i}]`, message: 'must be a valid phone number' }); else if (!e164.includes(n.e164)) e164.push(n.e164); });
          if (e164.length > MAX_NUMBERS) errors.push({ path: `${channel}.numbers`, message: `can list at most ${MAX_NUMBERS} numbers` });
          current.numbers = e164;
        }
        if (current.enabled && current.numbers.length === 0) errors.push({ path: `${channel}.numbers`, message: 'add at least one number before turning copies on' });
        next[channel] = current;
      }
      if (patch.email) {
        const p = patch.email; const current = { enabled: next.email?.enabled ?? false, addresses: [...(next.email?.addresses ?? [])] };
        if (p.enabled !== undefined) current.enabled = p.enabled;
        if (p.addresses !== undefined) {
          const list = [];
          p.addresses.forEach((raw, i) => { const a = String(raw).trim().toLowerCase(); if (!EMAIL.test(a) || a.length > 254) errors.push({ path: `email.addresses[${i}]`, message: 'must be a valid email address' }); else if (!list.includes(a)) list.push(a); });
          if (list.length > MAX_NUMBERS) errors.push({ path: 'email.addresses', message: `can list at most ${MAX_NUMBERS} addresses` });
          current.addresses = list;
        }
        if (current.enabled && current.addresses.length === 0) errors.push({ path: 'email.addresses', message: 'add at least one address before turning copies on' });
        next.email = current;
      }
      if (errors.length) throw new AppError('VALIDATION_FAILED', undefined, { details: errors });
      return db.transaction(async () => {
        const stamp = now(); const row = settingsTable.findOne((s) => s.business_id === businessId);
        if (row) settingsTable.update(row.id, { settings: next, updated_by: actorUser.id, updated_at: stamp });
        else settingsTable.insert({ id: newId(), business_id: businessId, settings: next, updated_by: actorUser.id, created_at: stamp, updated_at: stamp });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'notification_settings.updated', targetType: 'notification_settings', targetId: businessId, metadata: { fields: Object.keys(patch) } });
        return publicSettings(businessId);
      });
    },

    /** Hook from the alerts module: a new incident reaches the people who run operations. */
    async onIncidentOpened(incident) {
      const roles = [ROLES.BUSINESS_OWNER, ROLES.BUSINESS_ADMIN, ROLES.SUPERVISOR];
      try { return await service.notify({ businessId: incident.business_id, kind: incident.source === 'alert' ? 'alert' : 'incident', severity: incident.severity, title: incident.title, body: incident.summary, link: '#/live-monitor', roles, sourceType: 'incident', sourceRef: incident.id }); } catch { return null; } // a notice that cannot be stored never stops an alert
    },
  };
  return service;
}
