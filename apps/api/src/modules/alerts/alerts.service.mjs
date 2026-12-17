import { ALERT_RULES, ALERT_RULE_IDS, AppError, INCIDENT_SEVERITIES, newId } from '../../common/platform.mjs';
import { paginateNewest } from '../../common/pagination.mjs';
import { orderedId } from '../../common/ordered-id.mjs';
import { ALERT_CHECKS } from './alerts.rules.mjs';

const OPERATION_ACTIONS = ['calls.paused', 'calls.resumed', 'calls.drained', 'campaign.paused', 'campaign.activated', 'provider_account.updated', 'agent.reset', 'call.review_resolved', 'routing_policy.updated', 'contact_policy.updated'];

/**
 * Alerts and incidents (plan 16.2 and 16.3). Rules run once a minute for every workspace. A problem that exists opens an incident, the same problem
 * does not open a second one, and an incident opened by a rule resolves itself when the problem is gone. People can acknowledge, add notes, resolve,
 * and open incidents by hand. Every change is a row in an append-only timeline.
 */
export function createAlertsService(core) {
  const { db, clock, services, metrics, logger, config } = core;
  const settings = db.table('alert_settings');
  const incidents = db.table('incidents');
  const events = db.table('incident_events');
  const now = () => clock.now().toISOString();
  const opened = metrics.counter('ops_incidents_opened_total', 'Incidents opened', ['rule', 'severity']);
  const openGauge = metrics.gauge('ops_incidents_open', 'Open incidents', ['severity']);
  const failures = metrics.counter('ops_alert_rule_errors_total', 'Alert rules that could not be evaluated', ['rule']);

  const overrides = (businessId) => settings.findOne((s) => s.business_id === businessId)?.rules ?? {};
  const effectiveRule = (rule, stored) => ({ ...rule.defaults, ...(stored[rule.id] ?? {}) });

  const log = (incident, type, { message = null, actorUserId = null, data = {} } = {}) => events.insert({ id: orderedId(), business_id: incident.business_id, incident_id: incident.id, type, message, actor_user_id: actorUserId, data, occurred_at: now() });

  const toPublic = (i) => ({
    id: i.id, ruleId: i.rule_id, source: i.source, subject: i.subject, severity: i.severity, status: i.status, title: i.title, summary: i.summary, openedAt: i.opened_at,
    acknowledgedAt: i.acknowledged_at, resolvedAt: i.resolved_at, resolution: i.resolution,
  });

  const service = {
    catalog: () => ALERT_RULES.map((r) => ({ id: r.id, label: r.label, severity: r.severity, evaluated: r.evaluated, description: r.description, defaults: r.defaults })),

    /** Every rule with the thresholds in force for this workspace. */
    rules(businessId) {
      const stored = overrides(businessId);
      return ALERT_RULES.map((r) => ({ id: r.id, label: r.label, severity: r.severity, evaluated: r.evaluated, description: r.description, defaults: r.defaults, settings: effectiveRule(r, stored), customised: Boolean(stored[r.id]) }));
    },

    async updateRules({ businessId, actorUser, rules }) {
      const errors = [];
      const next = { ...overrides(businessId) };
      for (const [id, patch] of Object.entries(rules)) {
        const rule = ALERT_RULES.find((r) => r.id === id);
        if (!rule) { errors.push({ path: `rules.${id}`, message: 'is not an alert rule' }); continue; }
        const merged = { ...(next[id] ?? {}) };
        for (const [key, value] of Object.entries(patch ?? {})) {
          if (!(key in rule.defaults)) { errors.push({ path: `rules.${id}.${key}`, message: 'is not a setting of this rule' }); continue; }
          if (key === 'enabled') { if (typeof value === 'boolean') merged.enabled = value; else errors.push({ path: `rules.${id}.enabled`, message: 'must be true or false' }); continue; }
          const share = key.endsWith('Share');
          if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || (share && value > 1) || value > 10_000_000) errors.push({ path: `rules.${id}.${key}`, message: share ? 'must be above 0 and at most 1' : 'must be a positive number' });
          else merged[key] = value;
        }
        next[id] = merged;
      }
      if (errors.length) throw new AppError('VALIDATION_FAILED', undefined, { details: errors });
      return db.transaction(async () => {
        const row = settings.findOne((s) => s.business_id === businessId);
        if (row) settings.update(row.id, { rules: next, updated_by: actorUser.id, updated_at: now() }); else settings.insert({ id: newId(), business_id: businessId, rules: next, updated_by: actorUser.id, created_at: now(), updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'alert_settings.updated', targetType: 'alert_settings', targetId: businessId, metadata: { rules: Object.keys(rules) } });
        return service.rules(businessId);
      });
    },

    // ---- incidents
    openCount: (businessId) => incidents.count((i) => i.business_id === businessId && i.status !== 'resolved'),
    /** @param {string} businessId @param {{ status?: string, source?: string, limit?: number, cursor?: string }} [filters] */
    list(businessId, { status, source, limit, cursor } = {}) {
      const rows = incidents.find((i) => i.business_id === businessId && (!status || (status === 'active' ? i.status !== 'resolved' : i.status === status)) && (!source || i.source === source));
      const page = paginateNewest(rows, { limit, cursor }, (i) => i.opened_at);
      return { items: page.items.map(toPublic), nextCursor: page.nextCursor, open: service.openCount(businessId) };
    },
    detail(businessId, id) {
      const i = incidents.get(id);
      if (!i || i.business_id !== businessId) return null;
      return { incident: toPublic(i), events: events.find((e) => e.incident_id === id).sort((a, b) => a.occurred_at.localeCompare(b.occurred_at) || a.id.localeCompare(b.id)).map((e) => ({ id: e.id, type: e.type, message: e.message, byUser: Boolean(e.actor_user_id), data: e.data, occurredAt: e.occurred_at })) };
    },
    _get(businessId, id) { const i = incidents.get(id); if (!i || i.business_id !== businessId) throw new AppError('NOT_FOUND', 'Incident not found'); return i; },

    async openManual({ businessId, actorUser, title, severity = 'warning', summary = null }) {
      if (!INCIDENT_SEVERITIES.includes(severity)) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'severity', message: `must be one of ${INCIDENT_SEVERITIES.join(', ')}` }] });
      return db.transaction(async () => {
        const stamp = now();
        const row = incidents.insert({ id: newId(), business_id: businessId, rule_id: null, source: 'manual', subject: null, severity, status: 'open', title: title.trim(), summary, opened_at: stamp, acknowledged_at: null, acknowledged_by: null, resolved_at: null, resolved_by: null, resolution: null, created_by: actorUser.id, created_at: stamp, updated_at: stamp });
        log(row, 'opened', { message: summary, actorUserId: actorUser.id });
        await services.notifications?.onIncidentOpened(row);
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'incident.opened', targetType: 'incident', targetId: row.id, metadata: { source: 'manual', severity } });
        return toPublic(row);
      });
    },
    async acknowledge({ businessId, actorUser, id }) {
      return db.transaction(async () => {
        const i = service._get(businessId, id);
        if (i.status !== 'open') throw new AppError('CONFLICT', i.status === 'resolved' ? 'This incident is already resolved' : 'This incident is already acknowledged');
        const row = incidents.update(id, { status: 'acknowledged', acknowledged_at: now(), acknowledged_by: actorUser.id, updated_at: now() });
        log(row, 'acknowledged', { actorUserId: actorUser.id });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'incident.acknowledged', targetType: 'incident', targetId: id, metadata: {} });
        return toPublic(row);
      });
    },
    async note({ businessId, actorUser, id, message }) {
      return db.transaction(async () => { const i = service._get(businessId, id); log(i, 'note', { message: message.trim(), actorUserId: actorUser.id }); return service.detail(businessId, id); });
    },
    async resolve({ businessId, actorUser, id, message = null }) {
      return db.transaction(async () => {
        const i = service._get(businessId, id);
        if (i.status === 'resolved') throw new AppError('CONFLICT', 'This incident is already resolved');
        const row = incidents.update(id, { status: 'resolved', resolved_at: now(), resolved_by: actorUser.id, resolution: 'manual', updated_at: now() });
        log(row, 'resolved', { message, actorUserId: actorUser.id, data: { resolution: 'manual' } });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'incident.resolved', targetType: 'incident', targetId: id, metadata: { resolution: 'manual' } });
        return toPublic(row);
      });
    },
    async reopen({ businessId, actorUser, id }) {
      return db.transaction(async () => {
        const i = service._get(businessId, id);
        if (i.status !== 'resolved') throw new AppError('CONFLICT', 'Only a resolved incident can be reopened');
        if (i.source === 'alert' && incidents.findOne((x) => x.business_id === businessId && x.rule_id === i.rule_id && x.subject === i.subject && x.status !== 'resolved')) throw new AppError('CONFLICT', 'The same problem is already open as another incident');
        const row = incidents.update(id, { status: 'open', resolved_at: null, resolved_by: null, resolution: null, acknowledged_at: null, acknowledged_by: null, updated_at: now() });
        log(row, 'reopened', { actorUserId: actorUser.id });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'incident.reopened', targetType: 'incident', targetId: id, metadata: {} });
        return toPublic(row);
      });
    },

    /** Incident events together with the operator actions that changed how the workspace runs, newest first. */
    timeline(businessId, { limit = 50 } = {}) {
      const items = [];
      for (const e of events.find((x) => x.business_id === businessId)) { const i = incidents.get(e.incident_id); items.push({ kind: 'incident', at: e.occurred_at, type: e.type, title: i?.title ?? 'Incident', severity: i?.severity ?? 'info', message: e.message, incidentId: e.incident_id, byUser: Boolean(e.actor_user_id) }); }
      const audit = services.audit.list(businessId, { limit: 100 }).items.filter((a) => OPERATION_ACTIONS.includes(a.action));
      for (const a of audit) items.push({ kind: 'action', at: a.occurred_at, type: a.action, title: a.action, severity: 'info', message: null, byUser: true });
      const platform = services.audit.list(null, { limit: 50 }).items.filter((a) => a.action.startsWith('platform.emergency_stop'));
      for (const a of platform) items.push({ kind: 'platform', at: a.occurred_at, type: a.action, title: a.action, severity: 'critical', message: null, byUser: false });
      return { items: items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit) };
    },

    // ---- evaluation

    /** Run every enabled rule for one workspace and bring the incidents in line with what is true now. */
    async evaluate(businessId) {
      const stored = overrides(businessId);
      const ctx = { db, services, businessId, nowMs: clock.nowMs(), nowIso: now() };
      const found = new Map(); // `${rule}|${subject}` -> finding
      const evaluatedRules = new Set();
      for (const rule of ALERT_RULES.filter((r) => r.evaluated)) {
        const params = effectiveRule(rule, stored);
        if (!params.enabled) continue;
        try {
          for (const f of await ALERT_CHECKS[rule.id]({ ...ctx, params })) found.set(`${rule.id}|${f.subject}`, { rule, ...f });
          evaluatedRules.add(rule.id);
        } catch (error) { failures.inc({ rule: rule.id }); logger.warn('alert rule failed', { rule: rule.id, err: error.message }); }
      }
      const summary = { opened: 0, updated: 0, resolved: 0 };
      await db.transaction(async () => {
        const stamp = now();
        for (const [key, f] of found) {
          const open = incidents.findOne((i) => i.business_id === businessId && i.source === 'alert' && i.rule_id === f.rule.id && i.subject === f.subject && i.status !== 'resolved');
          if (!open) {
            const row = incidents.insert({ id: newId(), business_id: businessId, rule_id: f.rule.id, source: 'alert', subject: f.subject, severity: f.severity, status: 'open', title: f.title, summary: f.summary, opened_at: stamp, acknowledged_at: null, acknowledged_by: null, resolved_at: null, resolved_by: null, resolution: null, created_by: null, created_at: stamp, updated_at: stamp });
            log(row, 'opened', { message: f.summary, data: f.data }); opened.inc({ rule: f.rule.id, severity: f.severity }); summary.opened += 1;
            await services.notifications?.onIncidentOpened(row);
            logger.warn('incident opened', { businessId, rule: f.rule.id, subject: f.subject, severity: f.severity });
          } else if (open.severity !== f.severity || open.title !== f.title) {
            incidents.update(open.id, { severity: f.severity, title: f.title, summary: f.summary, updated_at: stamp });
            log(open, 'updated', { message: f.summary, data: f.data }); summary.updated += 1;
          } else if (open.summary !== f.summary) incidents.update(open.id, { summary: f.summary, updated_at: stamp });
          void key;
        }
        // an incident opened by a rule resolves itself once the problem is gone (only for rules that were evaluated this time)
        for (const i of incidents.find((x) => x.business_id === businessId && x.source === 'alert' && x.status !== 'resolved' && evaluatedRules.has(x.rule_id))) {
          if (found.has(`${i.rule_id}|${i.subject}`)) continue;
          const row = incidents.update(i.id, { status: 'resolved', resolved_at: stamp, resolution: 'auto', updated_at: stamp });
          log(row, 'resolved', { message: 'The problem is gone.', data: { resolution: 'auto' } }); summary.resolved += 1;
        }
        // a rule that was switched off no longer holds its incidents open
        for (const i of incidents.find((x) => x.business_id === businessId && x.source === 'alert' && x.status !== 'resolved' && !effectiveRule(ALERT_RULES.find((r) => r.id === x.rule_id) ?? { defaults: {}, id: x.rule_id }, stored).enabled)) {
          const row = incidents.update(i.id, { status: 'resolved', resolved_at: stamp, resolution: 'auto', updated_at: stamp });
          log(row, 'resolved', { message: 'The rule was turned off.', data: { resolution: 'rule_disabled' } }); summary.resolved += 1;
        }
      });
      return summary;
    },

    async evaluateAll() {
      const total = { opened: 0, updated: 0, resolved: 0 };
      for (const business of services.businesses.listAll()) { if (business.status && business.status !== 'active') continue; const r = await service.evaluate(business.id); for (const k of Object.keys(total)) total[k] += r[k]; }
      for (const severity of INCIDENT_SEVERITIES) openGauge.set({ severity }, incidents.count((i) => i.status !== 'resolved' && i.severity === severity));
      return total;
    },

    async start() {
      core.queue.process('ops.alerts', async () => { await service.evaluateAll(); });
      await core.queue.repeat('ops.alerts', config.ops.alertsIntervalMs);
    },
  };
  void ALERT_RULE_IDS;
  return service;
}
