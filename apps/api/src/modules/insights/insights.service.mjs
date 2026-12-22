import { AppError, GROUP_RULE_FIELDS, GROUP_RULE_OPS, INSIGHT_DEFAULTS, INSIGHT_LIMITS, newId } from '../../common/platform.mjs';
import { createFactsBuilder } from './insights.facts.mjs';
import { createReports } from './insights.reports.mjs';
import { createOptimization } from './insights.optimize.mjs';
import { createExperiments } from './insights.experiments.mjs';
import { createAnomalies } from './insights.anomalies.mjs';

/**
 * Advanced analytics and optimization (plan sections 13.2 and 13.3). The service only reads the platform's own records and writes four small things of
 * its own: product groups, settings, script experiments and anomaly records. It never changes a campaign, a policy, a route or a published prompt:
 * advice is advice, and publishing a winning script is a separate action by a person.
 */
export function createInsightsService(core) {
  const { db, clock, services } = core;
  const groupsTable = db.table('product_groups'); const settingsTable = db.table('insight_settings');
  const now = () => clock.now().toISOString();

  const factsBuilder = createFactsBuilder(core);
  const reports = createReports(core, factsBuilder);
  const optimization = createOptimization(core, factsBuilder, reports);
  const experiments = createExperiments(core, factsBuilder);
  const anomalies = createAnomalies(core);

  /** @param {any} businessId @param {any} [options] */
  const view = (businessId, { environment = 'live', days = 30, purposes } = {}) => factsBuilder.build({ businessId, environment, days, ...(purposes ? { purposes } : {}) });

  // ---- Settings
  const settings = {
    row(businessId) {
      const r = settingsTable.findOne((s) => s.business_id === businessId);
      return r ?? { sensitivity: INSIGHT_DEFAULTS.sensitivity, anomaly_scan_enabled: INSIGHT_DEFAULTS.anomalyScanEnabled, notify_on_anomaly: INSIGHT_DEFAULTS.notifyOnAnomaly, min_sample_best_time: INSIGHT_DEFAULTS.minSampleBestTime, min_sample_retry_gap: INSIGHT_DEFAULTS.minSampleRetryGap };
    },
    get(businessId) {
      const r = settings.row(businessId);
      return { sensitivity: r.sensitivity, anomalyScanEnabled: r.anomaly_scan_enabled, notifyOnAnomaly: r.notify_on_anomaly, minSampleBestTime: r.min_sample_best_time, minSampleRetryGap: r.min_sample_retry_gap, saved: Boolean(settingsTable.findOne((s) => s.business_id === businessId)), defaults: { ...INSIGHT_DEFAULTS } };
    },
    async update({ businessId, actorUser, patch }) {
      return db.transaction(async () => {
        const row = settingsTable.findOne((s) => s.business_id === businessId); const stamp = now();
        const cols = {
          ...(patch.sensitivity !== undefined ? { sensitivity: patch.sensitivity } : {}), ...(patch.anomalyScanEnabled !== undefined ? { anomaly_scan_enabled: patch.anomalyScanEnabled } : {}),
          ...(patch.notifyOnAnomaly !== undefined ? { notify_on_anomaly: patch.notifyOnAnomaly } : {}), ...(patch.minSampleBestTime !== undefined ? { min_sample_best_time: patch.minSampleBestTime } : {}),
          ...(patch.minSampleRetryGap !== undefined ? { min_sample_retry_gap: patch.minSampleRetryGap } : {}),
        };
        if (row) settingsTable.update(row.id, { ...cols, updated_by: actorUser.id, updated_at: stamp });
        else settingsTable.insert({ id: newId(), business_id: businessId, ...settings.row(businessId), ...cols, updated_by: actorUser.id, created_at: stamp, updated_at: stamp });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'insight_settings.updated', targetType: 'insight_settings', targetId: businessId, metadata: { fields: Object.keys(patch) } });
        return settings.get(businessId);
      });
    },
  };

  // ---- Product groups: the workspace's own categories, because orders carry items but no category
  const groupPublic = (g) => ({ id: g.id, name: g.name, rules: g.rules, createdAt: g.created_at, updatedAt: g.updated_at });
  const cleanRules = (rules) => {
    const out = [];
    for (const [i, r] of rules.entries()) {
      const value = String(r.value ?? '').trim();
      if (!GROUP_RULE_FIELDS.includes(r.field) || !GROUP_RULE_OPS.includes(r.op) || !value) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: `rules.${i}`, message: 'each rule needs a field, a match type and a value' }] });
      out.push({ field: r.field, op: r.op, value: value.slice(0, INSIGHT_LIMITS.maxRuleValueLength) });
    }
    return out;
  };
  const groups = {
    list: (businessId) => ({ items: factsBuilder.groupsOf(businessId).map(groupPublic), limits: { maxGroups: INSIGHT_LIMITS.maxProductGroups, maxRules: INSIGHT_LIMITS.maxRulesPerGroup }, fields: GROUP_RULE_FIELDS, ops: GROUP_RULE_OPS }),
    async create({ businessId, actorUser, name, rules }) {
      return db.transaction(async () => {
        const active = factsBuilder.groupsOf(businessId);
        if (active.length >= INSIGHT_LIMITS.maxProductGroups) throw new AppError('CONFLICT', `At most ${INSIGHT_LIMITS.maxProductGroups} product groups are allowed`);
        if (groupsTable.findOne((g) => g.business_id === businessId && g.name.toLowerCase() === name.trim().toLowerCase())) throw new AppError('CONFLICT', 'A product group with this name already exists');
        const stamp = now();
        const row = groupsTable.insert({ id: newId(), business_id: businessId, name: name.trim(), rules: cleanRules(rules), created_by: actorUser.id, created_at: stamp, updated_at: stamp, archived_at: null });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'product_group.created', targetType: 'product_group', targetId: row.id, metadata: { name: row.name } });
        return groupPublic(row);
      });
    },
    async update({ businessId, actorUser, id, name, rules }) {
      return db.transaction(async () => {
        const row = groupsTable.get(id); if (!row || row.business_id !== businessId || row.archived_at) throw new AppError('NOT_FOUND', 'Product group not found');
        if (name && groupsTable.findOne((g) => g.business_id === businessId && g.id !== id && g.name.toLowerCase() === name.trim().toLowerCase())) throw new AppError('CONFLICT', 'A product group with this name already exists');
        groupsTable.update(id, { ...(name ? { name: name.trim() } : {}), ...(rules ? { rules: cleanRules(rules) } : {}), updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'product_group.updated', targetType: 'product_group', targetId: id, metadata: { name: name ?? row.name } });
        return groupPublic(groupsTable.get(id));
      });
    },
    async remove({ businessId, actorUser, id }) {
      return db.transaction(async () => {
        const row = groupsTable.get(id); if (!row || row.business_id !== businessId || row.archived_at) throw new AppError('NOT_FOUND', 'Product group not found');
        groupsTable.update(id, { archived_at: now(), updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'product_group.removed', targetType: 'product_group', targetId: id, metadata: { name: row.name } });
        return { removed: true };
      });
    },
  };

  const SCAN_EVERY_MS = 10 * 60_000;
  const api = {
    settings, groups, experiments, anomalies,
    funnel: (businessId, q) => reports.funnel(view(businessId, q), { purpose: q.purpose }),
    products: (businessId, q) => reports.products(view(businessId, q)),
    contactTime: (businessId, q) => reports.contactTime(view(businessId, q), { allowedHours: factsBuilder.allowedHours(businessId) }),
    segments: (businessId, q) => reports.segments(view(businessId, q)),
    retries: (businessId, q) => { const p = services.contactPolicy.effective(businessId); const s = settings.row(businessId); return reports.retries(view(businessId, q), { minGapMinutes: p.minGapMinutes, minSample: s.min_sample_retry_gap }); },
    roi: (businessId, q) => reports.roi(view(businessId, q)),
    agents: (businessId, q) => optimization.agents({ businessId, environment: q.environment ?? 'live', days: q.days ?? 30 }),
    workflowComparison: (businessId, q) => optimization.compareWorkflows({ businessId, a: q.a, b: q.b, days: q.days ?? 30 }),
    recommendations: (businessId, q) => optimization.recommendations({ businessId, environment: q.environment ?? 'live', days: q.days ?? 30, segmentId: q.segmentId ?? null }),
    forecast: (businessId, q) => optimization.forecast({ businessId, environment: q.environment ?? 'live' }),

    /** The front page of the insight views: a few numbers and what needs attention, built from the other views. */
    overview(businessId, q) {
      const environment = q.environment ?? 'live'; const days = q.days ?? 30;
      const f = api.funnel(businessId, { environment, days }); const r = api.roi(businessId, { environment, days });
      const open = anomalies.list(businessId, { environment }).counts; const exp = experiments.list(businessId, { environment }).items;
      const fc = optimization.forecast({ businessId, environment });
      return {
        environment, days, funnel: { stages: f.stages, totals: f.totals, branches: f.branches }, roi: { reliable: r.reliable, reasons: r.reasons, totals: r.totals, currency: r.currency },
        anomalies: { open: open.open, acknowledged: open.acknowledged }, experiments: { running: exp.filter((e) => e.status === 'running').length, ready: exp.filter((e) => e.status === 'running' && e.stats.ready).length },
        forecast: { warnings: fc.warnings.filter((w) => w.severity === 'warning').length, nextDays: fc.days.slice(0, 3).map((d) => ({ date: d.date, expected: d.expected })) },
      };
    },

    /** The periodic job: scan every workspace that wants it, pause experiments that clearly hurt, and clean up. Returns what it did, for tests and logs. */
    async scanAll() {
      const done = { scanned: 0, opened: 0, closed: 0, paused: 0 };
      for (const b of db.table('businesses').find((x) => x.status === 'active')) {
        const s = settings.row(b.id);
        if (!s.anomaly_scan_enabled) continue;
        const r = await anomalies.scan({ businessId: b.id, environment: 'live' });
        done.scanned += 1; done.opened += r.opened.length; done.closed += r.closed.length;
        done.paused += (await experiments.guard(b.id)).length;
        await experiments.prune(b.id);
      }
      return done;
    },

    async start() {
      core.queue.process('insights.scan', async () => { await api.scanAll(); });
      await core.queue.repeat('insights.scan', SCAN_EVERY_MS);
    },
  };
  return api;
}
