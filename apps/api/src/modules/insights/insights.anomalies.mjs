import { ANOMALY_BASELINE_DAYS, ANOMALY_METRICS, ANOMALY_STATUSES, ANOMALY_WINDOW_HOURS, AppError, ROLES, analyticsKit, newId } from '../../common/platform.mjs';

const { detectRate, detectValue } = analyticsKit;
const HOUR = 3_600_000; const DAY = 86_400_000;

/**
 * Anomaly detection for call cost and failure (plan 13.3). Every scan compares the last few hours with the same hours on each of the previous
 * days of the same workspace, so a busy morning is compared with earlier busy mornings and not with a quiet night. The tests are in the analytics
 * kit; this file gathers the numbers, keeps one record per ongoing problem, raises one notice when it starts, and closes it after two clean scans.
 */
export function createAnomalies(core) {
  const { db, clock, services, metrics, logger } = core;
  const table = db.table('anomalies'); const attemptsTable = db.table('call_attempts'); const ledger = db.table('usage_records'); const callsTable = db.table('calls');
  const now = () => clock.now().toISOString();
  const found = metrics.counter('anomalies_detected_total', 'Anomalies opened by metric and severity', ['metric', 'severity']);
  const CLEAN_SCANS_TO_CLOSE = 2;

  const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

  /** Numbers of one window [fromMs, toMs): the whole workspace and each provider account. */
  function windowNumbers(rows, ledgerRows, fromMs, toMs) {
    const inWin = (iso) => { const t = Date.parse(iso); return t >= fromMs && t < toMs; };
    const perAccount = new Map();
    const acct = (id) => { if (!perAccount.has(id)) perAccount.set(id, { attempts: 0, refused: 0, accepted: 0, failed: 0, answeredCosts: [], cost: 0, seconds: 0 }); return perAccount.get(id); };
    const all = { accepted: 0, answered: 0, confirmed: 0, seconds: [] };
    for (const a of rows) {
      if (inWin(a.created_at)) { const r = acct(a.provider_account_id); r.attempts += 1; if (['rejected', 'unknown'].includes(a.submit_state)) r.refused += 1; }
      if (!a.ended_at || !inWin(a.ended_at) || a.submit_state !== 'accepted') continue;
      const r = acct(a.provider_account_id); r.accepted += 1; all.accepted += 1;
      if (a.provider_outcome === 'failed') r.failed += 1;
      if (a.provider_outcome === 'answered') {
        all.answered += 1; if (a.customer_response === 'confirm') all.confirmed += 1;
        if (Number(a.duration_seconds) > 0) { all.seconds.push(Number(a.duration_seconds)); r.seconds += Number(a.duration_seconds); }
        if (Number.isFinite(Number(a.cost_minor))) { r.answeredCosts.push(Number(a.cost_minor)); r.cost += Number(a.cost_minor); }
      }
    }
    // A window with no ledger rows at all has no spend reading, which is different from a reading of zero: an empty past window must not pass for history.
    const rowsIn = ledgerRows.filter((r) => inWin(r.occurred_at));
    const spend = rowsIn.length ? rowsIn.reduce((s, r) => s + (r.cost_minor ?? 0), 0) : null;
    return { perAccount, all, spend };
  }

  /** The metrics of a window as { metric, scope, successes/ n or value }. */
  function readings(win) {
    const out = [];
    for (const [id, r] of win.perAccount) {
      out.push({ metric: 'provider_failure_rate', scopeType: 'provider_account', scopeId: id, successes: r.failed, n: r.accepted });
      out.push({ metric: 'submit_refusal_rate', scopeType: 'provider_account', scopeId: id, successes: r.refused, n: r.attempts });
      out.push({ metric: 'cost_per_answered_call', scopeType: 'provider_account', scopeId: id, value: r.answeredCosts.length ? mean(r.answeredCosts) : null });
      out.push({ metric: 'cost_per_minute', scopeType: 'provider_account', scopeId: id, value: r.seconds > 0 && r.answeredCosts.length ? (r.cost / r.seconds) * 60 : null });
    }
    out.push({ metric: 'answer_rate', scopeType: 'workspace', scopeId: null, successes: win.all.answered, n: win.all.accepted });
    out.push({ metric: 'confirmation_rate', scopeType: 'workspace', scopeId: null, successes: win.all.confirmed, n: win.all.answered });
    out.push({ metric: 'spend_in_window', scopeType: 'workspace', scopeId: null, value: win.spend });
    out.push({ metric: 'average_call_seconds', scopeType: 'workspace', scopeId: null, value: win.all.seconds.length >= 5 ? mean(win.all.seconds) : null });
    return out;
  }
  const keyOf = (r) => `${r.metric}|${r.scopeType}|${r.scopeId ?? ''}`;

  const label = (businessId, r) => (r.scopeType === 'provider_account' ? services.providers.getById(r.scopeId)?.label ?? 'Removed account' : 'Whole workspace');
  const toPublic = (a) => ({
    id: a.id, environment: a.environment, metric: a.metric, metricLabel: ANOMALY_METRICS[a.metric]?.label ?? a.metric, scopeType: a.scope_type, scopeId: a.scope_id, scopeLabel: a.scope_label, severity: a.severity, status: a.status,
    measure: a.measure, sampleSize: a.sample_size, windowStart: a.window_start, windowEnd: a.window_end, firstDetectedAt: a.first_detected_at, lastDetectedAt: a.last_detected_at, detections: a.detections,
    acknowledgedAt: a.acknowledged_at, resolvedAt: a.resolved_at, resolution: a.resolution, note: a.note, direction: ANOMALY_METRICS[a.metric]?.direction ?? null,
  });

  async function notifyOpened(businessId, row, settings) {
    if (!settings.notify_on_anomaly) return;
    const m = ANOMALY_METRICS[row.metric];
    await services.notifications.notify({
      businessId, kind: 'alert', severity: row.severity === 'critical' ? 'critical' : 'warning', title: `Unusual ${m.label.toLowerCase()}: ${row.scope_label}`,
      body: 'This is well outside the usual range for this time of day. Open Analytics, Insights, Anomalies to see the numbers.', link: '#/analytics/insights', roles: [ROLES.BUSINESS_OWNER, ROLES.BUSINESS_ADMIN, ROLES.SUPERVISOR],
      sourceType: 'anomaly', sourceRef: row.id, environment: row.environment,
    });
  }

  const service = {
    /** @param {any} businessId @param {any} [options] */
    list(businessId, { status, environment } = {}) {
      const rows = table.find((a) => a.business_id === businessId && (!status || a.status === status) && (!environment || a.environment === environment)).sort((a, b) => b.last_detected_at.localeCompare(a.last_detected_at));
      return { items: rows.map(toPublic), counts: Object.fromEntries(ANOMALY_STATUSES.map((s) => [s, table.count((a) => a.business_id === businessId && a.status === s)])) };
    },

    /** One scan of one workspace and environment. Returns what it opened, kept and closed. */
    async scan({ businessId, environment = 'live' }) {
      const settings = services.insights.settings.row(businessId);
      const sensitivity = settings.sensitivity;
      const nowMs = clock.nowMs(); const windowMs = ANOMALY_WINDOW_HOURS * HOUR;
      const callIds = new Set(callsTable.find((c) => c.business_id === businessId && c.environment === environment).map((c) => c.id));
      const rows = attemptsTable.find((a) => a.business_id === businessId && callIds.has(a.call_id) && Date.parse(a.created_at) >= nowMs - (ANOMALY_BASELINE_DAYS + 1) * DAY - windowMs);
      const ledgerRows = ledger.find((r) => r.business_id === businessId && r.environment === environment && Date.parse(r.occurred_at) >= nowMs - (ANOMALY_BASELINE_DAYS + 1) * DAY - windowMs);

      const current = readings(windowNumbers(rows, ledgerRows, nowMs - windowMs, nowMs));
      const baselines = new Map();
      for (let k = 1; k <= ANOMALY_BASELINE_DAYS; k += 1) {
        for (const r of readings(windowNumbers(rows, ledgerRows, nowMs - windowMs - k * DAY, nowMs - k * DAY))) { const list = baselines.get(keyOf(r)) ?? []; list.push(r); baselines.set(keyOf(r), list); }
      }
      const result = { opened: [], updated: [], closed: [], checked: 0 };
      const stamp = now();
      for (const r of current) {
        const spec = ANOMALY_METRICS[r.metric]; const history = baselines.get(keyOf(r)) ?? [];
        /** @type {any} */
        let verdict;
        if (spec.kind === 'rate') verdict = detectRate({ current: { successes: r.successes, n: r.n }, baseline: history.filter((h) => h.n > 0).map((h) => ({ successes: h.successes, n: h.n })), direction: spec.direction, sensitivity });
        else verdict = detectValue({ value: r.value, baseline: history.map((h) => h.value).filter((x) => x !== null && Number.isFinite(x)), direction: spec.direction, sensitivity, minRelativeChange: r.metric === 'spend_in_window' ? 0.5 : 0.3 });
        result.checked += 1;
        const existing = table.findOne((a) => a.business_id === businessId && a.environment === environment && a.metric === r.metric && a.scope_type === r.scopeType && (a.scope_id ?? null) === (r.scopeId ?? null) && a.status !== 'resolved');
        if (verdict.flagged) {
          const measure = { observed: verdict.observed, expected: verdict.expected, change: verdict.change, z: verdict.z, baselineWindows: verdict.baselineWindows ?? verdict.baselinePoints ?? null };
          const sample = spec.kind === 'rate' ? r.n : null;
          if (existing) {
            await db.transaction(async () => table.update(existing.id, { severity: verdict.severity === 'critical' ? 'critical' : existing.severity, measure, sample_size: sample ?? existing.sample_size, window_start: new Date(nowMs - windowMs).toISOString(), window_end: stamp, last_detected_at: stamp, detections: existing.detections + 1, clean_scans: 0, updated_at: stamp }));
            result.updated.push(existing.id);
          } else {
            const row = await db.transaction(async () => table.insert({
              id: newId(), business_id: businessId, environment, metric: r.metric, scope_type: r.scopeType, scope_id: r.scopeId, scope_label: label(businessId, r), severity: verdict.severity, status: 'open', measure, sample_size: sample ?? 0,
              window_start: new Date(nowMs - windowMs).toISOString(), window_end: stamp, first_detected_at: stamp, last_detected_at: stamp, detections: 1, clean_scans: 0, acknowledged_by: null, acknowledged_at: null, resolved_at: null, resolution: null, note: null, created_at: stamp, updated_at: stamp,
            }));
            found.inc({ metric: r.metric, severity: row.severity });
            result.opened.push(row.id);
            try { await notifyOpened(businessId, row, settings); } catch (error) { logger?.warn?.('anomaly notice failed', { error: String(error?.message ?? error) }); }
          }
        } else if (existing && verdict.reason === 'within_normal_range') {
          const clean = existing.clean_scans + 1;
          if (clean >= CLEAN_SCANS_TO_CLOSE) { await db.transaction(async () => table.update(existing.id, { status: 'resolved', resolved_at: stamp, resolution: 'auto', clean_scans: clean, updated_at: stamp })); result.closed.push(existing.id); }
          else await db.transaction(async () => table.update(existing.id, { clean_scans: clean, updated_at: stamp }));
        }
      }
      return result;
    },

    async acknowledge({ businessId, actorUser, id, note = null }) {
      return db.transaction(async () => {
        const a = table.get(id); if (!a || a.business_id !== businessId) throw new AppError('NOT_FOUND', 'Anomaly not found');
        if (a.status !== 'open') throw new AppError('CONFLICT', 'Only an open anomaly can be acknowledged');
        table.update(id, { status: 'acknowledged', acknowledged_by: actorUser.id, acknowledged_at: now(), note: note ?? a.note, updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'anomaly.acknowledged', targetType: 'anomaly', targetId: id, metadata: { metric: a.metric } });
        return toPublic(table.get(id));
      });
    },

    async resolve({ businessId, actorUser, id, note = null }) {
      return db.transaction(async () => {
        const a = table.get(id); if (!a || a.business_id !== businessId) throw new AppError('NOT_FOUND', 'Anomaly not found');
        if (a.status === 'resolved') throw new AppError('CONFLICT', 'This anomaly is already resolved');
        table.update(id, { status: 'resolved', resolved_at: now(), resolution: 'manual', note: note ?? a.note, updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'anomaly.resolved', targetType: 'anomaly', targetId: id, metadata: { metric: a.metric } });
        return toPublic(table.get(id));
      });
    },
  };
  return service;
}
