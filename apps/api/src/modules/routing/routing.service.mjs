import { createHash } from 'node:crypto';
import { AppError, ROUTE_LIMITS, ROUTE_PURPOSES, ROUTE_REQUIRES, ROUTE_STRATEGIES, newId, supportsAllCapabilities } from '../../common/platform.mjs';

const DAY_HOURS = 24;
const NEUTRAL_HEALTH = 70; // an account with too little history is neither trusted nor punished
const CACHE_MS = 30_000;

/**
 * Multi-provider routing and failover (plan section 6.3). One route per workspace and environment says which provider accounts may carry calls,
 * in what order they are tried (priority, lowest estimated cost, best recent health, or a weighted share), which capabilities every member must have,
 * and which consent purposes each member is cleared for. The route only orders and filters; the existing selection still skips accounts whose circuit is
 * open or whose capacity is used up, and a call is only moved to another account when it is certain no call was created (timeout reconciliation, Phase 3).
 *
 * Health and cost come from real attempt history. Recommendations are advice for a person; nothing here changes a route by itself.
 */
export function createRoutingService(core) {
  const { db, clock, services, metrics } = core;
  const routes = db.table('provider_routes');
  const accountsTable = db.table('provider_accounts');
  const attempts = db.table('call_attempts');
  const now = () => clock.now().toISOString();
  const ranked = metrics.counter('provider_route_decisions_total', 'Calls ordered by a route, by strategy', ['strategy']);
  /** @type {Map<string, { at: number, value: any }>} */
  const healthCache = new Map();

  const rowFor = (businessId, environment) => routes.findOne((r) => r.business_id === businessId && r.environment === environment);
  const accountOf = (businessId, id) => { const a = accountsTable.get(id); return a && a.business_id === businessId ? a : null; };

  /** Estimated cost in minor units of one connected call of `seconds`, from the account's own rates: attempt fee plus the billed increments. */
  /** @param {any} account @param {number} [seconds] */
  const estimateCost = (account, seconds = ROUTE_LIMITS.costSampleSeconds) => {
    const inc = Math.max(Number(account.billing_increment_seconds) || 60, 1);
    const billed = Math.ceil(Math.max(seconds, 1) / inc) * inc;
    return Math.round((billed / 60) * Number(account.rate_per_minute_minor)) + Number(account.attempt_fee_minor || 0);
  };

  /** Weighted rendezvous hashing: stable for one seed, and each account is first with a probability proportional to its weight. */
  const weightedKey = (seed, accountId, weight) => {
    const h = createHash('sha256').update(`${seed ?? ''}|${accountId}`).digest();
    const u = (h.readUInt32BE(0) + 1) / 4294967297; // (0, 1)
    return -Math.log(u) / Math.max(weight, 1);
  };

  const windowStart = (hours) => new Date(clock.nowMs() - hours * 3600_000).toISOString();

  /** What the last `hours` of attempts say about one account. */
  /** @param {any} account @param {number} [hours] */
  function healthOf(account, hours = ROUTE_LIMITS.healthWindowHours) {
    const key = `${account.id}:${hours}`;
    const hit = healthCache.get(key);
    if (hit && clock.nowMs() - hit.at < CACHE_MS) return hit.value;
    const since = windowStart(hours);
    const rows = attempts.find((a) => a.provider_account_id === account.id && a.created_at >= since);
    const total = rows.length;
    const refused = rows.filter((a) => a.submit_state === 'rejected').length;
    const unknown = rows.filter((a) => a.submit_state === 'unknown').length;
    const accepted = rows.filter((a) => a.submit_state === 'accepted').length;
    const answered = rows.filter((a) => a.provider_outcome === 'answered');
    const networkFailed = rows.filter((a) => a.provider_outcome === 'failed').length;
    const setups = answered.filter((a) => a.started_at && a.answered_at).map((a) => (Date.parse(a.answered_at) - Date.parse(a.started_at)) / 1000).filter((s) => s >= 0);
    const billable = answered.filter((a) => Number(a.duration_seconds) > 0 && Number.isFinite(Number(a.cost_minor)));
    const seconds = billable.reduce((s, a) => s + Number(a.duration_seconds), 0);
    const cost = billable.reduce((s, a) => s + Number(a.cost_minor), 0);
    const circuitOpen = Boolean(account.circuit_open_until && account.circuit_open_until > now());
    const sampled = total >= ROUTE_LIMITS.minHealthSample;
    const submitFailRate = total ? (refused + unknown) / total : 0;
    const networkFailRate = accepted ? networkFailed / accepted : 0;
    let score = sampled ? Math.round(100 - 60 * submitFailRate - 30 * networkFailRate) : NEUTRAL_HEALTH;
    score = Math.max(0, Math.min(100, score));
    if (circuitOpen) score = Math.min(score, 20);
    const value = {
      accountId: account.id, hours, attempts: total, accepted, refused, timeouts: unknown, answered: answered.length, networkFailed,
      answerRate: accepted ? Math.round((answered.length / accepted) * 1000) / 10 : null,
      averageSetupSeconds: setups.length ? Math.round((setups.reduce((s, x) => s + x, 0) / setups.length) * 10) / 10 : null,
      observedCostPerMinuteMinor: seconds ? Math.round((cost / seconds) * 60) : null,
      observedCostPerAnsweredCallMinor: billable.length ? Math.round(cost / billable.length) : null,
      billableSamples: billable.length, circuitOpen, sampled, score,
    };
    healthCache.set(key, { at: clock.nowMs(), value });
    return value;
  }

  const normaliseMembers = (businessId, environment, members) => {
    if (!Array.isArray(members) || members.length === 0) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'members', message: 'must list at least one provider account' }] });
    if (members.length > ROUTE_LIMITS.maxMembers) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'members', message: `can list at most ${ROUTE_LIMITS.maxMembers} accounts` }] });
    const seen = new Set();
    return members.map((m, i) => {
      const account = accountOf(businessId, m.accountId);
      if (!account || account.status === 'disabled' || account.environment !== environment) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: `members.${i}.accountId`, message: `must be an active provider account of the ${environment} environment` }] });
      if (seen.has(account.id)) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: `members.${i}.accountId`, message: 'is listed twice' }] });
      seen.add(account.id);
      const purposes = [...new Set(m.purposes?.length ? m.purposes : ROUTE_PURPOSES)];
      if (purposes.some((p) => !ROUTE_PURPOSES.includes(p))) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: `members.${i}.purposes`, message: `must be from: ${ROUTE_PURPOSES.join(', ')}` }] });
      return { accountId: account.id, priority: m.priority ?? (i + 1), weight: m.weight ?? 1, enabled: m.enabled !== false, purposes };
    });
  };

  const service = {
    estimateCost,
    healthOf,
    invalidate() { healthCache.clear(); },

    toPublic(row) {
      if (!row) return null;
      return {
        id: row.id, environment: row.environment, status: row.status, strategy: row.strategy, strict: row.strict, pinPreferred: row.pin_preferred, requires: row.requires,
        members: row.members.map((m) => { const a = accountsTable.get(m.accountId); return { ...m, label: a?.label ?? 'Removed account', provider: a?.provider ?? null, accountStatus: a?.status ?? 'disabled' }; }),
        createdAt: row.created_at, updatedAt: row.updated_at,
      };
    },

    get: (businessId, environment) => service.toPublic(rowFor(businessId, environment)),

    /** Create or change the route of an environment. A missing field keeps its current value. */
    async save({ businessId, actorUser, environment, patch }) {
      return db.transaction(async () => {
        const current = rowFor(businessId, environment);
        const members = patch.members !== undefined ? normaliseMembers(businessId, environment, patch.members) : current?.members;
        if (!members) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'members', message: 'is required when a route is created' }] });
        const requires = patch.requires !== undefined ? [...new Set(patch.requires)] : current?.requires ?? [];
        if (requires.some((r) => !ROUTE_REQUIRES.includes(r))) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'requires', message: `must be from: ${ROUTE_REQUIRES.join(', ')}` }] });
        const strategy = patch.strategy ?? current?.strategy ?? 'priority';
        if (!ROUTE_STRATEGIES.includes(strategy)) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'strategy', message: 'is not a known strategy' }] });
        const stamp = now();
        const next = {
          status: patch.status ?? current?.status ?? 'active', strategy, members, requires, strict: patch.strict ?? current?.strict ?? false, pin_preferred: patch.pinPreferred ?? current?.pin_preferred ?? true,
          updated_by: actorUser.id, updated_at: stamp,
        };
        const row = current ? routes.update(current.id, next) : routes.insert({ id: newId(), business_id: businessId, environment, ...next, created_at: stamp });
        healthCache.clear();
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: current ? 'provider_route.updated' : 'provider_route.created', targetType: 'provider_route', targetId: row.id, metadata: { environment, strategy, members: members.length, status: next.status, fields: Object.keys(patch) } });
        return service.toPublic(row);
      });
    },

    /** Remove the route: selection goes back to the default account first, then the others. */
    async remove({ businessId, actorUser, environment }) {
      return db.transaction(async () => {
        const row = rowFor(businessId, environment);
        if (!row) throw new AppError('NOT_FOUND', 'There is no route for this environment');
        routes.delete(row.id);
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'provider_route.removed', targetType: 'provider_route', targetId: row.id, metadata: { environment } });
        return { removed: true };
      });
    },

    /**
     * Order the active accounts of a call by the route of its environment. Returns null when there is no active route, so the caller keeps its own order.
     * @param {{ businessId: string, environment: string, accounts: any[], preferredId?: string | null, seed?: string | null, purpose?: string | null }} input
     * @returns {{ accounts: any[], requires: string[], strategy: string } | null}
     */
    rank({ businessId, environment, accounts, preferredId = null, seed = null, purpose = null }) {
      const route = rowFor(businessId, environment);
      if (!route || route.status !== 'active') return null;
      const byId = new Map(accounts.map((a) => [a.id, a]));
      const members = route.members.filter((m) => m.enabled && byId.has(m.accountId) && (!purpose || m.purposes.includes(purpose)));
      const memberIds = new Set(route.members.map((m) => m.accountId)); // a member that is turned off or not cleared for this purpose is never used, even in loose mode
      const others = route.strict ? [] : accounts.filter((a) => !memberIds.has(a.id));
      const cost = (m) => estimateCost(byId.get(m.accountId));
      const health = (m) => healthOf(byId.get(m.accountId)).score;
      let order = [...members];
      if (route.strategy === 'priority') order.sort((a, b) => a.priority - b.priority);
      else if (route.strategy === 'lowest_cost') order.sort((a, b) => cost(a) - cost(b) || a.priority - b.priority);
      else if (route.strategy === 'best_health') order.sort((a, b) => health(b) - health(a) || a.priority - b.priority);
      else order.sort((a, b) => weightedKey(seed, a.accountId, a.weight) - weightedKey(seed, b.accountId, b.weight) || a.priority - b.priority);
      let list = [...order.map((m) => byId.get(m.accountId)), ...others];
      if (route.pin_preferred && preferredId) { const hit = list.find((a) => a.id === preferredId); if (hit) list = [hit, ...list.filter((a) => a.id !== preferredId)]; }
      ranked.inc({ strategy: route.strategy });
      return { accounts: list, requires: route.requires, strategy: route.strategy };
    },

    // ---- what the route would do now, why, and how the accounts compare

    /** A dry run of selection: every active account of the environment with the reason it is or is not eligible, and which one would be used. */
    preview({ businessId, environment, purpose = 'transactional', preferredId = null, seed = 'preview' }) {
      const nowIso = now();
      const all = accountsTable.find((a) => a.business_id === businessId && a.environment === environment && a.status === 'active').sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.created_at.localeCompare(b.created_at));
      const route = rowFor(businessId, environment);
      const decision = service.rank({ businessId, environment, accounts: all, preferredId, seed, purpose });
      const order = decision ? decision.accounts : all;
      const requires = ['supportsDtmf', ...(decision?.requires ?? [])];
      const since = new Date(clock.nowMs() - 60_000).toISOString();
      const used = (id) => ({ active: attempts.count((a) => a.provider_account_id === id && !a.ended_at && ['pending', 'accepted', 'unknown'].includes(a.submit_state)), started: attempts.count((a) => a.provider_account_id === id && a.created_at >= since) });
      let chosen = null;
      const rows = order.map((a, index) => {
        let reason = null;
        if (!supportsAllCapabilities(a.capabilities, requires)) reason = 'missing_capability';
        else if (a.circuit_open_until && a.circuit_open_until > nowIso) reason = 'circuit_open';
        else { const u = used(a.id); if (u.active >= a.concurrency_limit || u.started >= a.rate_limit_per_minute) reason = 'capacity'; }
        const eligible = reason === null;
        if (eligible && !chosen) chosen = a.id;
        const h = healthOf(a);
        return { position: index + 1, accountId: a.id, label: a.label, provider: a.provider, eligible, reason, estimatedCostMinor: estimateCost(a), healthScore: h.score, healthSampled: h.sampled };
      });
      const excluded = decision && route ? route.members.filter((m) => !order.some((a) => a.id === m.accountId)).map((m) => ({ accountId: m.accountId, label: accountsTable.get(m.accountId)?.label ?? 'Removed account', reason: !m.enabled ? 'member_off' : !m.purposes.includes(purpose) ? 'purpose_not_allowed' : 'not_active' })) : [];
      return { environment, purpose, route: service.toPublic(route), strategy: decision?.strategy ?? 'default_order', chosenAccountId: chosen, candidates: rows, excluded, requires };
    },

    /** @param {any} businessId @param {any} [options] */
    health(businessId, { environment, hours = ROUTE_LIMITS.healthWindowHours } = {}) {
      const rows = accountsTable.find((a) => a.business_id === businessId && a.status !== 'disabled' && (!environment || a.environment === environment)).sort((a, b) => a.created_at.localeCompare(b.created_at));
      return { hours, items: rows.map((a) => ({ label: a.label, provider: a.provider, environment: a.environment, status: a.status, isDefault: a.is_default, lastSuccessAt: a.last_success_at, lastFailureAt: a.last_failure_at, lastError: a.last_error, ...healthOf(a, hours) })) };
    },

    /** Configured rates against what the provider really charged, per account (plan 13.2: provider cost comparison). */
    /** @param {any} businessId @param {any} [options] */
    costs(businessId, { environment, hours = 24 * 7 } = {}) {
      const rows = accountsTable.find((a) => a.business_id === businessId && a.status !== 'disabled' && (!environment || a.environment === environment)).sort((a, b) => a.created_at.localeCompare(b.created_at));
      const items = rows.map((a) => {
        const h = healthOf(a, hours);
        return {
          accountId: a.id, label: a.label, provider: a.provider, environment: a.environment, currency: a.currency, ratePerMinuteMinor: a.rate_per_minute_minor, billingIncrementSeconds: a.billing_increment_seconds, attemptFeeMinor: a.attempt_fee_minor,
          estimatedPerMinuteCallMinor: estimateCost(a, 60), estimatedShortCallMinor: estimateCost(a, 20), observedPerMinuteMinor: h.observedCostPerMinuteMinor, observedPerAnsweredCallMinor: h.observedCostPerAnsweredCallMinor, billableSamples: h.billableSamples, answerRate: h.answerRate, healthScore: h.score,
        };
      });
      const priced = items.filter((i) => i.estimatedPerMinuteCallMinor !== null);
      const cheapest = priced.length ? priced.reduce((m, i) => (i.estimatedPerMinuteCallMinor < m.estimatedPerMinuteCallMinor ? i : m)) : null;
      return { hours, items, cheapestAccountId: cheapest?.accountId ?? null, note: 'Estimates use the rates saved on each account. Observed figures come from call history and need billable samples. Compare them with the provider invoice.' };
    },

    /** Advice for a person. Nothing is applied. */
    recommend(businessId, { environment }) {
      const rows = accountsTable.find((a) => a.business_id === businessId && a.status === 'active' && a.environment === environment);
      const route = rowFor(businessId, environment);
      const advice = [];
      if (rows.length === 0) return { environment, advice: [{ kind: 'no_accounts', severity: 'info', message: 'There is no active provider account in this environment yet.' }] };
      if (rows.length === 1) advice.push({ kind: 'single_provider', severity: 'info', message: 'Only one provider account is active. Add a second account so calls can move over when the first one is down.' });
      if (rows.length > 1 && !route) advice.push({ kind: 'no_route', severity: 'info', message: 'Several accounts are active but no route is saved. Calls use the default account first. Save a route to choose the order and the failover on purpose.' });
      const stats = rows.map((a) => ({ a, h: healthOf(a), cost: estimateCost(a) }));
      for (const { a, h } of stats) {
        if (h.sampled && h.score < 60) advice.push({ kind: 'unhealthy_account', severity: 'warn', accountId: a.id, message: `${a.label} has a health score of ${h.score} over the last ${h.hours} hours. Move it down the order or pause it until the provider explains the failures.` });
        if (h.circuitOpen) advice.push({ kind: 'circuit_open', severity: 'warn', accountId: a.id, message: `${a.label} is paused by its circuit breaker after repeated failures. It is skipped until the pause ends.` });
      }
      const healthy = stats.filter((s) => !s.h.circuitOpen && (!s.h.sampled || s.h.score >= 85));
      if (healthy.length > 1) {
        const cheapest = healthy.reduce((m, s) => (s.cost < m.cost ? s : m));
        const first = route ? route.members.slice().sort((x, y) => x.priority - y.priority)[0] : null;
        const current = first ? stats.find((s) => s.a.id === first.accountId) : stats.find((s) => s.a.is_default);
        if (current && cheapest.a.id !== current.a.id && current.cost > 0 && cheapest.cost < current.cost) {
          const saving = Math.round((1 - cheapest.cost / current.cost) * 100);
          advice.push({ kind: 'cheaper_account', severity: 'info', accountId: cheapest.a.id, message: `${cheapest.a.label} is estimated ${saving} percent cheaper than ${current.a.label} for a one minute call and is healthy. The lowest estimated cost strategy would use it first.` });
        }
      }
      const members = route ? new Set(route.members.map((m) => m.accountId)) : null;
      if (route?.strict && members) for (const { a } of stats) if (!members.has(a.id)) advice.push({ kind: 'account_outside_route', severity: 'info', accountId: a.id, message: `${a.label} is active but not in the strict route, so it never carries calls.` });
      if (route && stats.length && !stats.some((s) => s.a.capabilities.supportsTransfer)) advice.push({ kind: 'no_transfer_capability', severity: 'warn', message: 'No active account can transfer calls to agents.' });
      if (advice.length === 0) advice.push({ kind: 'all_good', severity: 'ok', message: 'The accounts look healthy and the route needs no change.' });
      return { environment, advice };
    },
  };
  return service;
}
