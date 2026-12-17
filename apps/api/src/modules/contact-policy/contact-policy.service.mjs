import { AppError, DEFAULT_CONTACT_POLICY, newId } from '../../common/platform.mjs';
import { evaluateWindow, isHm, nextLocalMidnightMs } from '../../common/time-zone.mjs';

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

/**
 * Contact policy engine (plan section 9; pre-call checks E-06 to E-10 in docs/phase-0/03). One policy row per workspace; a workspace
 * without a row uses the defaults. The engine is a pure decision over numbers the call module supplies, so it never reads call tables itself.
 */
export function createContactPolicyService(core) {
  const { db, clock, services } = core;
  const table = db.table('contact_policies');
  const settings = db.table('platform_settings');
  const now = () => clock.now().toISOString();
  const D = DEFAULT_CONTACT_POLICY;

  const fromRow = (row) => ({
    quietStart: row.quiet_start, quietEnd: row.quiet_end, workingHoursEnabled: row.working_hours_enabled, workingDays: row.working_days, workingStart: row.working_start, workingEnd: row.working_end, holidays: row.holidays,
    dailyCapPerCustomer: row.daily_cap_per_customer, weeklyCapPerCustomer: row.weekly_cap_per_customer, minGapMinutes: row.min_gap_minutes, maxConcurrentCalls: row.max_concurrent_calls, dailyBudgetMinor: row.daily_budget_minor,
    requireExplicitConsent: row.require_explicit_consent, paused: row.paused, pausedReason: row.paused_reason, pausedAt: row.paused_at,
  });
  const toColumns = (p) => ({
    quiet_start: p.quietStart, quiet_end: p.quietEnd, working_hours_enabled: p.workingHoursEnabled, working_days: p.workingDays, working_start: p.workingStart, working_end: p.workingEnd, holidays: p.holidays,
    daily_cap_per_customer: p.dailyCapPerCustomer, weekly_cap_per_customer: p.weeklyCapPerCustomer, min_gap_minutes: p.minGapMinutes, max_concurrent_calls: p.maxConcurrentCalls, daily_budget_minor: p.dailyBudgetMinor,
    require_explicit_consent: p.requireExplicitConsent,
  });
  const defaults = () => ({ ...D, workingDays: [...D.workingDays], holidays: [...D.holidays], paused: false, pausedReason: null, pausedAt: null });

  const validate = (p) => {
    const errors = [];
    for (const key of ['quietStart', 'quietEnd', 'workingStart', 'workingEnd']) if (!isHm(p[key])) errors.push({ path: key, message: 'must be a time such as 09:30' });
    if (p.workingHoursEnabled && p.workingStart >= p.workingEnd) errors.push({ path: 'workingEnd', message: 'must be later than the start of working hours' });
    if (!Array.isArray(p.workingDays) || p.workingDays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) errors.push({ path: 'workingDays', message: 'must list days from 0 (Sunday) to 6 (Saturday)' });
    if (p.workingHoursEnabled && p.workingDays.length === 0) errors.push({ path: 'workingDays', message: 'must include at least one day' });
    if (!Array.isArray(p.holidays) || p.holidays.length > 120 || p.holidays.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d))) errors.push({ path: 'holidays', message: 'must be dates such as 2026-12-16 (at most 120)' });
    if (p.weeklyCapPerCustomer < p.dailyCapPerCustomer) errors.push({ path: 'weeklyCapPerCustomer', message: 'must not be lower than the daily limit' });
    if (errors.length) throw new AppError('VALIDATION_FAILED', undefined, { details: errors });
  };

  const service = {
    /** The policy in force for a workspace (defaults when none was saved). */
    effective(businessId) {
      const row = table.findOne((p) => p.business_id === businessId);
      return row ? fromRow(row) : defaults();
    },
    toPublic(businessId) { return { ...service.effective(businessId), saved: Boolean(table.findOne((p) => p.business_id === businessId)), defaults: { ...D } }; },

    async update({ businessId, actorUser, patch }) {
      return db.transaction(async () => {
        const row = table.findOne((p) => p.business_id === businessId);
        const next = { ...(row ? fromRow(row) : defaults()), ...patch };
        validate(next);
        const stamp = now();
        if (row) table.update(row.id, { ...toColumns(next), updated_at: stamp });
        else table.insert({ id: newId(), business_id: businessId, ...toColumns(next), paused: false, paused_reason: null, paused_by: null, paused_at: null, created_at: stamp, updated_at: stamp });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'contact_policy.updated', targetType: 'contact_policy', targetId: businessId, metadata: { fields: Object.keys(patch) } });
        return service.toPublic(businessId);
      });
    },

    /** Pause or resume every call of the workspace (business-level stop, plan 16.3). */
    async setPaused({ businessId, paused, reason, actorUser }) {
      return db.transaction(async () => {
        const stamp = now();
        const row = table.findOne((p) => p.business_id === businessId);
        const patch = { paused, paused_reason: paused ? reason ?? null : null, paused_by: paused ? actorUser.id : null, paused_at: paused ? stamp : null, updated_at: stamp };
        if (row) table.update(row.id, patch);
        else table.insert({ id: newId(), business_id: businessId, ...toColumns(defaults()), ...patch, created_at: stamp });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: paused ? 'calls.paused' : 'calls.resumed', targetType: 'contact_policy', targetId: businessId, metadata: { reason: reason ?? null } });
        return service.toPublic(businessId);
      });
    },

    // ---- global emergency stop (platform level)
    emergencyStop() { const row = settings.get('emergency_stop'); return row ? { enabled: Boolean(row.value.enabled), reason: row.value.reason ?? null, updatedAt: row.updated_at } : { enabled: false, reason: null, updatedAt: null }; },
    async setEmergencyStop({ enabled, reason, actorUser }) {
      return db.transaction(async () => {
        const value = { enabled, reason: reason ?? null };
        if (settings.get('emergency_stop')) settings.update('emergency_stop', { value, updated_by: actorUser.id, updated_at: now() });
        else settings.insert({ id: 'emergency_stop', value, updated_by: actorUser.id, updated_at: now() });
        await services.audit.record({ businessId: null, actor: { userId: actorUser.id }, action: enabled ? 'platform.emergency_stop_on' : 'platform.emergency_stop_off', targetType: 'platform', targetId: 'emergency_stop', metadata: { reason: reason ?? null } });
        return service.emergencyStop();
      });
    },

    /**
     * Decide whether a call may start now (checks E-06 to E-10). Pass counts the caller measured.
     * @param {{ businessId: string, timeZone: string, nowMs: number, customer?: any, attemptTimesMs: number[], activeCalls: number, spentTodayMinor: number, campaignPaused?: boolean }} input
     * @returns {{ ok: true } | { ok: false, check: string, reason: string, untilMs: number | null }}
     */
    evaluate({ businessId, timeZone, nowMs, customer = null, attemptTimesMs, activeCalls, spentTodayMinor, campaignPaused = false }) {
      const policy = service.effective(businessId);
      const stop = service.emergencyStop();
      if (stop.enabled) return { ok: false, check: 'E-10', reason: 'emergency_stop', untilMs: null };
      if (policy.paused) return { ok: false, check: 'E-10', reason: 'business_paused', untilMs: null };
      if (campaignPaused) return { ok: false, check: 'E-10', reason: 'campaign_paused', untilMs: null };

      const window = /** @type {any} */ (evaluateWindow({ ms: nowMs, timeZone, ...policy, customerStart: customer?.preferred_window_start ?? null, customerEnd: customer?.preferred_window_end ?? null }));
      if (!window.allowed) return { ok: false, check: 'E-06', reason: window.reason, untilMs: window.nextMs };

      const times = [...attemptTimesMs].sort((a, b) => a - b);
      const last = times[times.length - 1];
      if (last !== undefined && policy.minGapMinutes > 0 && last + policy.minGapMinutes * 60_000 > nowMs) return { ok: false, check: 'E-07', reason: 'minimum_gap', untilMs: last + policy.minGapMinutes * 60_000 };
      const inDay = times.filter((t) => t > nowMs - DAY_MS);
      if (inDay.length >= policy.dailyCapPerCustomer) return { ok: false, check: 'E-08', reason: 'daily_contact_cap', untilMs: inDay[inDay.length - policy.dailyCapPerCustomer] + DAY_MS };
      const inWeek = times.filter((t) => t > nowMs - WEEK_MS);
      if (inWeek.length >= policy.weeklyCapPerCustomer) return { ok: false, check: 'E-08', reason: 'weekly_contact_cap', untilMs: inWeek[inWeek.length - policy.weeklyCapPerCustomer] + WEEK_MS };

      if (policy.dailyBudgetMinor !== null && spentTodayMinor >= policy.dailyBudgetMinor) return { ok: false, check: 'E-09', reason: 'daily_budget_reached', untilMs: nextLocalMidnightMs(nowMs, timeZone) };
      if (activeCalls >= policy.maxConcurrentCalls) return { ok: false, check: 'E-09', reason: 'concurrency_limit', untilMs: nowMs + 30_000 };
      return { ok: true };
    },
  };
  return service;
}
