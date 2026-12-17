import { AppError, INCIDENT_FLOW, MAINTENANCE_FLOW, STATUS_COMPONENTS, newId } from '../../common/platform.mjs';

const STATE_RANK = { operational: 0, maintenance: 1, degraded: 2, partial_outage: 3, major_outage: 4 };
const IMPACT_STATE = { none: 'operational', minor: 'degraded', major: 'partial_outage', critical: 'major_outage' };
const OVERALL_TEXT = { operational: 'All systems operational', maintenance: 'Scheduled maintenance in progress', degraded: 'Some systems are degraded', partial_outage: 'Partial outage', major_outage: 'Major outage' };
const CLOSED = new Set(['resolved', 'completed']);

/**
 * The platform status page (plan section 2.4). Component state is the worst impact among the open incidents that name the component, plus the
 * API's own health check. A platform administrator posts incidents and maintenance windows and then updates them until they are closed;
 * every update stays on the page for the retention period. The feed is public and carries no customer data.
 */
export function createStatusService(core) {
  const { db, clock, config, health, services } = core;
  const incidents = db.table('status_incidents');
  const updates = db.table('status_updates');
  const now = () => clock.now().toISOString();
  let cached = null;

  const updatesOf = (id) => updates.find((u) => u.incident_id === id).sort((a, b) => a.created_at.localeCompare(b.created_at)).map((u) => ({ status: u.status, message: u.message, at: u.created_at }));
  const publicIncident = (i) => ({ id: i.id, title: i.title, kind: i.kind, impact: i.impact, status: i.status, components: i.components, scheduledFor: i.scheduled_for, scheduledUntil: i.scheduled_until, startedAt: i.started_at, resolvedAt: i.resolved_at, updates: updatesOf(i.id) });
  const flowFor = (kind) => (kind === 'maintenance' ? MAINTENANCE_FLOW : INCIDENT_FLOW);

  const service = {
    publicIncident,
    async snapshot() {
      if (cached && clock.nowMs() - cached.at < 10_000) return cached.value;
      const ready = await health.ready();
      const comp = Object.fromEntries(Object.keys(STATUS_COMPONENTS).map((k) => [k, 'operational']));
      if (ready.status === 'down') comp.api = 'major_outage'; else if (ready.status === 'degraded') comp.api = 'degraded';
      const open = incidents.find((i) => !CLOSED.has(i.status));
      const bump = (key, state) => { if (STATE_RANK[state] > STATE_RANK[comp[key]]) comp[key] = state; };
      for (const i of open) {
        if (i.kind === 'maintenance') { if (i.status === 'in_progress') for (const c of i.components) if (comp[c]) bump(c, 'maintenance'); continue; }
        for (const c of i.components) if (comp[c]) bump(c, IMPACT_STATE[i.impact]);
      }
      const worst = Object.values(comp).reduce((w, s) => (STATE_RANK[s] > STATE_RANK[w] ? s : w), 'operational');
      const cutoff = new Date(clock.nowMs() - config.saas.statusRetentionDays * 86_400_000).toISOString();
      const value = {
        overall: worst, overallText: OVERALL_TEXT[worst], checkedAt: now(),
        components: Object.entries(STATUS_COMPONENTS).map(([id, name]) => ({ id, name, state: comp[id] })),
        active: open.filter((i) => i.kind === 'incident').map(publicIncident),
        maintenance: open.filter((i) => i.kind === 'maintenance').sort((a, b) => (a.scheduled_for ?? '').localeCompare(b.scheduled_for ?? '')).map(publicIncident),
        recent: incidents.find((i) => CLOSED.has(i.status) && i.started_at >= cutoff).sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, 30).map(publicIncident),
      };
      cached = { at: clock.nowMs(), value };
      return value;
    },
    list: () => incidents.find().sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, 100).map(publicIncident),

    async create({ title, kind = 'incident', impact = 'minor', components, message, scheduledFor = null, scheduledUntil = null, actor }) {
      const bad = components.filter((c) => !STATUS_COMPONENTS[c]);
      if (bad.length) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'components', message: `unknown component: ${bad.join(', ')}` }] });
      if (kind === 'maintenance' && !(scheduledFor && scheduledUntil && scheduledUntil > scheduledFor)) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'scheduledFor', message: 'give the start and a later end of the maintenance window' }] });
      return db.transaction(async () => {
        const stamp = now();
        const first = flowFor(kind)[0];
        const row = incidents.insert({ id: newId(), title: title.trim(), kind, impact: kind === 'maintenance' ? 'none' : impact, status: first, components, scheduled_for: scheduledFor, scheduled_until: scheduledUntil, started_at: kind === 'maintenance' ? scheduledFor : stamp, resolved_at: null, created_by: actor.id, created_at: stamp, updated_at: stamp });
        updates.insert({ id: newId(), incident_id: row.id, status: first, message, created_by: actor.id, created_at: stamp });
        await services.audit.record({ actor: { userId: actor.id }, action: 'admin.status.posted', targetType: 'status_incident', targetId: row.id, metadata: { title: row.title, kind, impact: row.impact } });
        cached = null;
        return publicIncident(row);
      });
    },

    async addUpdate({ id, status, message, impact, components, actor }) {
      return db.transaction(async () => {
        const i = incidents.get(id);
        if (!i) throw new AppError('NOT_FOUND', 'Incident not found');
        if (CLOSED.has(i.status)) throw new AppError('CONFLICT', 'This incident is closed');
        const flow = flowFor(i.kind);
        if (!flow.includes(status)) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'status', message: `must be one of ${flow.join(', ')}` }] });
        if (flow.indexOf(status) < flow.indexOf(i.status)) throw new AppError('CONFLICT', 'An update cannot move the incident backwards');
        if (components) { const bad = components.filter((c) => !STATUS_COMPONENTS[c]); if (bad.length) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'components', message: `unknown component: ${bad.join(', ')}` }] }); }
        const stamp = now();
        const row = incidents.update(id, { status, ...(impact && i.kind === 'incident' ? { impact } : {}), ...(components ? { components } : {}), resolved_at: CLOSED.has(status) ? stamp : null, updated_at: stamp });
        updates.insert({ id: newId(), incident_id: id, status, message, created_by: actor.id, created_at: stamp });
        await services.audit.record({ actor: { userId: actor.id }, action: 'admin.status.updated', targetType: 'status_incident', targetId: id, metadata: { status } });
        cached = null;
        return publicIncident(row);
      });
    },
  };
  return service;
}
