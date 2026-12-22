import { AppError, INSIGHT_LIMITS, analyticsKit } from '../../common/platform.mjs';
import { localParts, startOfLocalDayMs } from '../../common/time-zone.mjs';

const { bestWindows, forecastVolume, hourlyShape, checkCapacity, median, twoProportionTest } = analyticsKit;
const DAY = 86_400_000;
const pct = (x) => (x === null || x === undefined ? 'n/a' : `${Math.round(x * 1000) / 10}%`);

/**
 * Optimization advice and planning (plan 13.3): best time to contact, retry timing and the number of attempts, volume and capacity forecasts, and a
 * statistical comparison of two workflows. Nothing here changes a setting. The contact policy is applied first and always wins: an hour the policy
 * forbids is never suggested, a gap shorter than the minimum gap is never suggested, and every piece of advice says how much data stands behind it.
 */
export function createOptimization(core, factsBuilder, reports) {
  const { db, clock, services } = core;

  const segmentFilter = (data, segmentId) => {
    if (!segmentId) return data;
    const seg = db.table('workflow_segments').get(segmentId);
    if (!seg || seg.business_id !== data.businessId) throw new AppError('NOT_FOUND', 'Segment not found');
    const facts = data.facts.filter((f) => { const c = f.customerId ? data.customers.get(f.customerId) : null; return c && !String(c.phone).startsWith('erased:') && services.workflows.segmentMatches(data.businessId, c, seg.rule); });
    return { ...data, facts, segment: { id: seg.id, name: seg.name } };
  };

  function recommendations({ businessId, environment, days = 30, segmentId = null }) {
    const settings = services.insights.settings.row(businessId);
    const data = segmentFilter(factsBuilder.build({ businessId, environment, days }), segmentId);
    const policy = services.contactPolicy.effective(businessId);
    const allowed = factsBuilder.allowedHours(businessId);
    const time = reports.contactTime(data, { allowedHours: allowed });
    const best = bestWindows({ buckets: time.hours.map((h) => ({ hour: h.hour, attempts: h.attempts, answered: h.answered, confirmed: h.confirmed })), allowedHours: allowed, minSample: settings.min_sample_best_time });
    const retry = reports.retries(data, { minGapMinutes: policy.minGapMinutes, minSample: settings.min_sample_retry_gap });
    const campaigns = db.table('campaigns').find((c) => c.business_id === businessId && c.environment === environment && c.status !== 'archived').map((c) => ({ id: c.id, name: c.name, maxAttempts: c.max_attempts, retryGaps: c.retry_gaps }));
    const route = services.routing.recommend(businessId, { environment });

    const items = [];
    const top = best.windows[0];
    if (top) items.push({ id: 'best_time', kind: 'best_time', title: `Customers answer most between ${top.label}`, detail: `${pct(top.answerRate)} of attempts were answered there, against ${pct(best.overall.rate)} overall, from ${top.attempts} attempts.`, evidence: top.evidence, confidence: top.confidence, suggestion: 'Where you can choose the time of a first call, prefer this window. Quiet hours and working hours still apply.' });
    const g = retry.gaps.recommendation;
    if (g) items.push({ id: 'retry_gap', kind: 'retry_gap', title: `Retries after ${g.bucket.toLowerCase()} were answered most often`, detail: `${pct(g.answerRate)} of those retries were answered, against ${pct(g.overallRate)} for all retries, from ${g.attempts} retries.`, evidence: g.evidence, confidence: g.confidence, suggestion: `Consider a retry gap of about ${g.gapMinutes} minutes (never below the minimum gap of ${policy.minGapMinutes} minutes).` });
    if (retry.yield.suggestedMaxAttempts) items.push({ id: 'max_attempts', kind: 'max_attempts', title: `Attempts after number ${retry.yield.suggestedMaxAttempts} add little`, detail: retry.yield.reason, evidence: 'weak', confidence: 'medium', suggestion: `Consider a limit of ${retry.yield.suggestedMaxAttempts} attempts for new campaigns.` });
    for (const a of route.advice ?? []) items.push({ id: `route_${a.kind}`, kind: 'provider_route', title: a.message, detail: null, evidence: null, confidence: null, suggestion: null });

    return {
      environment, days, segment: data.segment ?? null, enough: best.enough, items,
      bestTime: best,
      retryGap: retry.gaps, attempts: retry.yield, campaigns,
      guardrails: {
        quietHours: `${policy.quietStart} to ${policy.quietEnd}`, workingHours: policy.workingHoursEnabled ? `${policy.workingStart} to ${policy.workingEnd}` : 'not restricted', allowedHours: allowed, minGapMinutes: policy.minGapMinutes,
        dailyCapPerCustomer: policy.dailyCapPerCustomer, weeklyCapPerCustomer: policy.weeklyCapPerCustomer,
        statement: 'Advice is built after the contact policy is applied. It cannot suggest a call inside quiet hours, outside working hours, sooner than the minimum gap, or beyond the contact limits, and customers who asked for their own time are left out of the timing analysis.',
      },
      appliedAutomatically: false,
    };
  }

  /** Volume and capacity for the next days, from the last weeks of attempts and the calls already booked. */
  function forecast({ businessId, environment }) {
    const tz = services.businesses.get(businessId).timezone;
    const nowMs = clock.nowMs(); const todayStart = startOfLocalDayMs(nowMs, tz);
    const days = INSIGHT_LIMITS.forecastHistoryDays;
    const data = factsBuilder.build({ businessId, environment, days });
    const counts = new Map(); const hourCounts = Array.from({ length: 24 }, () => 0); const lineSeconds = [];
    for (const f of data.facts) for (const a of f.attempts) { counts.set(a.dateKey, (counts.get(a.dateKey) ?? 0) + 1); hourCounts[a.hour] += 1; if (a.endMs > a.startMs) lineSeconds.push((a.endMs - a.startMs) / 1000); }
    const all = [];
    for (let i = days - 1; i >= 1; i -= 1) { const p = localParts(todayStart - i * DAY + 12 * 3_600_000, tz); all.push({ date: p.dateKey, weekday: p.weekday, count: counts.get(p.dateKey) ?? 0 }); }
    // History starts on the first day with any attempt. Days before the workspace made its first call are not quiet days, they are days that did not exist yet.
    const firstActive = all.findIndex((d) => d.count > 0);
    const daily = firstActive === -1 ? [] : all.slice(firstActive);
    const future = [];
    for (let i = 1; i <= INSIGHT_LIMITS.forecastDays; i += 1) { const p = localParts(todayStart + i * DAY + 12 * 3_600_000, tz); future.push({ date: p.dateKey, weekday: p.weekday }); }
    // Work already booked: scheduled call jobs for calls of this environment.
    const envCalls = new Set(db.table('calls').find((c) => c.business_id === businessId && c.environment === environment).map((c) => c.id));
    const scheduled = {};
    for (const j of db.table('call_jobs').find((x) => x.business_id === businessId && x.status === 'scheduled' && envCalls.has(x.call_id) && Date.parse(x.run_at) > nowMs)) { const k = localParts(Date.parse(j.run_at), tz).dateKey; scheduled[k] = (scheduled[k] ?? 0) + 1; }
    const volume = forecastVolume({ daily, future, scheduled });
    const shape = hourlyShape(hourCounts);
    const line = lineSeconds.length >= 5 ? Math.round(median(lineSeconds)) : 40;

    const policy = services.contactPolicy.effective(businessId);
    const accounts = db.table('provider_accounts').find((a) => a.business_id === businessId && a.environment === environment && a.status === 'active');
    const limitOf = (a) => (Number.isFinite(Number(a.concurrency_limit)) && Number(a.concurrency_limit) > 0 ? Number(a.concurrency_limit) : null);
    const providerLines = accounts.length && accounts.every((a) => limitOf(a) !== null) ? accounts.reduce((s, a) => s + limitOf(a), 0) : null;
    const concurrency = [providerLines, policy.maxConcurrentCalls > 0 ? policy.maxConcurrentCalls : null].filter((x) => x !== null);
    const concurrencyLimit = concurrency.length ? Math.min(...concurrency) : null;
    const rateLimit = accounts.length && accounts.every((a) => Number(a.rate_limit_per_minute) > 0) ? accounts.reduce((s, a) => s + Number(a.rate_limit_per_minute), 0) : null;

    const costRows = db.table('usage_records').find((r) => r.business_id === businessId && r.environment === environment && Date.parse(r.occurred_at) >= nowMs - 14 * DAY);
    const attemptsRecent = costRows.filter((r) => r.kind === 'call_attempt').length;
    const costPerAttempt = attemptsRecent ? costRows.reduce((s, r) => s + (r.cost_minor ?? 0), 0) / attemptsRecent : null;

    const rows = volume.days.map((d) => {
      const expected = checkCapacity({ expectedAttempts: d.expected, shape, lineSeconds: line, concurrencyLimit, ratePerMinuteLimit: rateLimit });
      const high = checkCapacity({ expectedAttempts: d.high, shape, lineSeconds: line, concurrencyLimit, ratePerMinuteLimit: rateLimit });
      const spend = costPerAttempt === null ? null : Math.round(d.expected * costPerAttempt);
      const spendHigh = costPerAttempt === null ? null : Math.round(d.high * costPerAttempt);
      const budget = policy.dailyBudgetMinor > 0 ? policy.dailyBudgetMinor : null;
      return { ...d, capacity: expected, capacityHigh: high, spendMinor: spend, spendHighMinor: spendHigh, budgetStatus: budget === null || spend === null ? 'unknown' : spendHigh > budget ? (spend > budget ? 'over' : 'at_risk') : 'ok' };
    });
    const warnings = [];
    for (const r of rows) {
      if (r.capacity.status === 'over') warnings.push({ date: r.date, kind: 'capacity', severity: 'warning', message: `${r.date}: ${r.capacity.reasons.join('. ')}.` });
      else if (r.capacityHigh.status === 'over') warnings.push({ date: r.date, kind: 'capacity', severity: 'info', message: `${r.date}: if volume is at the high end, ${r.capacityHigh.reasons.join('. ').toLowerCase()}.` });
      if (r.budgetStatus === 'over') warnings.push({ date: r.date, kind: 'budget', severity: 'warning', message: `${r.date}: expected spend is above the daily budget.` });
      else if (r.budgetStatus === 'at_risk') warnings.push({ date: r.date, kind: 'budget', severity: 'info', message: `${r.date}: spend could pass the daily budget if volume is at the high end.` });
    }
    return {
      environment, generatedAt: new Date(nowMs).toISOString(), history: { days: daily.length, totalAttempts: daily.reduce((s, d) => s + d.count, 0) }, trend: volume.trend, confidence: volume.confidence,
      days: rows, daily: daily.slice(-14), hourlyShare: shape.map((share, hour) => ({ hour, share: Math.round(share * 1000) / 1000 })),
      assumptions: { lineSeconds: line, lineSecondsSource: lineSeconds.length >= 5 ? 'median of recent attempts' : 'default of 40 seconds until there are enough attempts', concurrencyLimit, ratePerMinuteLimit: rateLimit, dailyBudgetMinor: policy.dailyBudgetMinor > 0 ? policy.dailyBudgetMinor : null, costPerAttemptMinor: costPerAttempt === null ? null : Math.round(costPerAttempt) },
      warnings,
      note: 'A planning aid: the expected number comes from the same weekday in recent weeks plus calls already booked, and the band covers about four in five outcomes. New campaigns, sales and holidays are not known to it.',
    };
  }

  /** Two workflows side by side with a significance test, so a difference is only called a difference when the numbers support it. */
  function compareWorkflows({ businessId, a, b, days = 30 }) {
    const defs = db.table('workflow_definitions');
    const A = defs.get(a); const B = defs.get(b);
    if (!A || A.business_id !== businessId || !B || B.business_id !== businessId) throw new AppError('NOT_FOUND', 'Workflow not found');
    if (A.id === B.id) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'b', message: 'choose two different workflows' }] });
    if (A.environment !== B.environment) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'b', message: 'both workflows must be in the same environment' }] });
    const data = factsBuilder.build({ businessId, environment: A.environment, days });
    const side = (def) => {
      const runs = db.table('workflow_executions').find((e) => e.definition_id === def.id && e.started_at >= data.fromIso);
      const completed = runs.filter((e) => e.status === 'COMPLETED').length; const failed = runs.filter((e) => e.status === 'FAILED').length; const cancelled = runs.filter((e) => e.status === 'CANCELLED').length;
      const t = reports.tally(data.facts.filter((f) => def.campaign_id && f.campaignId === def.campaign_id));
      return { id: def.id, name: def.name, version: def.published_version, runs: { started: runs.length, completed, failed, cancelled, finished: completed + failed + cancelled }, calls: reports.withRates(t), raw: t };
    };
    const left = side(A); const right = side(B);
    const metric = (label, aS, aN, bS, bN) => {
      const t = twoProportionTest(aS, aN, bS, bN);
      const better = t.significant ? (t.difference > 0 ? 'b' : 'a') : null;
      return { label, a: { successes: aS, n: aN, rate: t.aRate }, b: { successes: bS, n: bN, rate: t.bRate }, difference: t.difference, ciLow: t.ciLow, ciHigh: t.ciHigh, pValue: t.pValue, significant: t.significant, better };
    };
    const metrics = [
      metric('Runs completed', left.runs.completed, left.runs.finished, right.runs.completed, right.runs.finished),
      metric('Calls answered', left.raw.answered, left.raw.dialled, right.raw.answered, right.raw.dialled),
      metric('Decision after an answer', left.raw.decided, left.raw.answered, right.raw.decided, right.raw.answered),
      metric('Confirmed after an answer', left.raw.confirmed, left.raw.answered, right.raw.confirmed, right.raw.answered),
    ];
    for (const s of [left, right]) delete s.raw;
    const decided = metrics.find((m) => m.label === 'Confirmed after an answer');
    return {
      days, environment: A.environment, a: left, b: right, metrics,
      verdict: decided.better ? `${decided.better === 'a' ? left.name : right.name} confirms more orders after an answer, and the difference is not likely to be chance.` : 'No clear difference in confirmations yet. More calls are needed, or the two workflows perform alike.',
      caution: 'Workflows were not run side by side on randomly chosen customers, so audiences and timing may differ. Use script experiments for a fair test of wording.',
    };
  }

  /** Per agent: transfers taken, how calls were closed, and how many calls still lack an outcome. Quality scores stay in the quality review area. */
  function agents({ businessId, environment, days = 30 }) {
    const sinceMs = clock.nowMs() - days * DAY; const since = new Date(sinceMs).toISOString();
    const transfers = db.table('agent_transfers').find((t) => t.business_id === businessId && t.environment === environment && t.offered_at >= since);
    const dispositions = db.table('call_dispositions').find((d) => d.business_id === businessId && d.created_at >= since);
    const byCall = new Map(dispositions.map((d) => [d.call_id, d]));
    const people = new Map(db.table('agents').find((a) => a.business_id === businessId).map((a) => [a.id, a]));
    const rows = new Map();
    for (const t of transfers) {
      const key = t.agent_id ?? t.target_kind;
      const r = rows.get(key) ?? { agentId: t.agent_id, name: t.agent_id ? people.get(t.agent_id)?.name ?? 'Removed agent' : t.target_kind === 'fallback_number' ? 'Fallback number' : 'Customer care number', offered: 0, connected: 0, missed: 0, talkSeconds: 0, closed: 0, noOutcome: 0, categories: {} };
      r.offered += 1;
      if (['connected', 'completed'].includes(t.status)) {
        r.connected += 1; r.talkSeconds += t.duration_seconds ?? 0;
        const d = byCall.get(t.call_id);
        if (d && (!t.agent_id || d.agent_id === t.agent_id)) { r.closed += 1; r.categories[d.category] = (r.categories[d.category] ?? 0) + 1; } else r.noOutcome += 1;
      } else if (['no_answer', 'busy', 'failed'].includes(t.status)) r.missed += 1;
      rows.set(key, r);
    }
    const list = [...rows.values()].map((r) => ({
      ...r, takenRate: reports.rate(r.connected, r.offered), averageTalkSeconds: r.connected ? Math.round(r.talkSeconds / r.connected) : null,
      resolvedShare: reports.rate(r.categories.resolved ?? 0, r.closed), followUpShare: r.closed ? Math.round((((r.categories.follow_up ?? 0) + (r.categories.callback ?? 0)) / r.closed) * 1000) / 1000 : null,
      escalatedShare: r.closed ? Math.round(((r.categories.escalate ?? 0) / r.closed) * 1000) / 1000 : null,
    })).sort((x, y) => y.connected - x.connected);
    const sum = (k) => list.reduce((s, r) => s + r[k], 0);
    const closed = sum('closed'); const resolved = list.reduce((s, r) => s + (r.categories.resolved ?? 0), 0);
    return { environment, days, agents: list, totals: { offered: sum('offered'), connected: sum('connected'), missed: sum('missed'), closed, noOutcome: sum('noOutcome'), resolvedShare: reports.rate(resolved, closed) }, note: 'Resolved share is the share of closed calls whose outcome code is in the Resolved category. Quality review scores are kept in the Agents area.' };
  }

  return { recommendations, forecast, compareWorkflows, agents };
}
