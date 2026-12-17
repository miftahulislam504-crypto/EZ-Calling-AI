import { AppError } from '../../common/platform.mjs';
import { localParts } from '../../common/time-zone.mjs';

const DAY = 86_400_000;
const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

/** Campaign analytics for workflows (plan 13.1 and Phase 5): how runs end, where they stop, what they cost, and how versions compare. */
export function createWorkflowAnalytics(core, store) {
  const { db, clock, services } = core;
  const { defs, versions, execs, steps } = store;

  const windowOf = (days) => { const d = Math.min(Math.max(Number(days) || 30, 1), 180); return { days: d, sinceIso: new Date(clock.nowMs() - d * DAY).toISOString() }; };
  const countBy = (rows, key) => rows.reduce((acc, r) => { const k = key(r); if (k !== null && k !== undefined) acc[k] = (acc[k] ?? 0) + 1; return acc; }, {});

  function summarize(def, sinceIso) {
    const runs = execs.find((e) => e.definition_id === def.id && e.started_at >= sinceIso);
    const done = runs.filter((e) => e.status === 'COMPLETED');
    const durations = done.map((e) => (Date.parse(e.completed_at) - Date.parse(e.started_at)) / 60_000).sort((a, b) => a - b);
    const outcomes = countBy(done, (e) => e.outcome);
    const top = Object.entries(outcomes).sort((a, b) => b[1] - a[1])[0] ?? null;
    const stats = def.campaign_id ? services.calls.campaignStats(def.business_id, def.campaign_id, sinceIso) : { calls: 0, answered: 0, seconds: 0, costMinor: 0 };
    const ids = new Set(runs.map((e) => e.id));
    const messages = db.table('messages').find((m) => m.business_id === def.business_id && ids.has(m.execution_id));
    const tickets = db.table('support_tickets').find((t) => t.business_id === def.business_id && ids.has(t.execution_id));
    const finishedRuns = runs.filter((e) => ['COMPLETED', 'FAILED', 'CANCELLED'].includes(e.status)).length;
    return {
      id: def.id, name: def.name, environment: def.environment, status: def.status, version: def.published_version,
      started: runs.length, completed: done.length, failed: runs.filter((e) => e.status === 'FAILED').length, cancelled: runs.filter((e) => e.status === 'CANCELLED').length, running: runs.filter((e) => !['COMPLETED', 'FAILED', 'CANCELLED'].includes(e.status)).length,
      completionRate: finishedRuns ? round(done.length / finishedRuns, 3) : null, outcomes, topOutcome: top ? { outcome: top[0], count: top[1], share: round(top[1] / done.length, 3) } : null,
      minutes: durations.length ? { median: round(durations[Math.floor(durations.length / 2)]), average: round(durations.reduce((a, b) => a + b, 0) / durations.length), longest: round(durations[durations.length - 1]) } : null,
      calls: { placed: stats.calls, answered: stats.answered, answerRate: stats.calls ? round(stats.answered / stats.calls, 3) : null, talkMinutes: round(stats.seconds / 60), costMinor: stats.costMinor, costPerCompletedMinor: done.length ? Math.round(stats.costMinor / done.length) : null },
      messages: countBy(messages, (m) => m.status), tickets: tickets.length,
    };
  }

  return {
    /** All workflows of a workspace side by side, with a daily trend. */
    /** @param {string} businessId @param {{ environment?: string, days?: number }} [query] */
    overview(businessId, { environment, days } = {}) {
      const { days: d, sinceIso } = windowOf(days);
      const list = defs.find((x) => x.business_id === businessId && x.status !== 'archived' && (!environment || x.environment === environment));
      const per = list.map((x) => summarize(x, sinceIso)).sort((a, b) => b.started - a.started);
      const tz = services.businesses.get(businessId).timezone;
      const daily = new Map();
      for (let i = d - 1; i >= 0; i -= 1) daily.set(localParts(clock.nowMs() - i * DAY, tz).dateKey, { date: localParts(clock.nowMs() - i * DAY, tz).dateKey, started: 0, completed: 0 });
      for (const e of execs.find((x) => x.business_id === businessId && x.started_at >= sinceIso && (!environment || x.environment === environment))) {
        const k = localParts(Date.parse(e.started_at), tz).dateKey; const row = daily.get(k); if (!row) continue;
        row.started += 1; if (e.status === 'COMPLETED') row.completed += 1;
      }
      const sum = (key) => per.reduce((a, p) => a + p[key], 0);
      const finished = sum('completed') + sum('failed') + sum('cancelled');
      return {
        windowDays: d, since: sinceIso,
        totals: { workflows: per.length, started: sum('started'), completed: sum('completed'), failed: sum('failed'), cancelled: sum('cancelled'), running: sum('running'), completionRate: finished ? round(sum('completed') / finished, 3) : null, callsPlaced: per.reduce((a, p) => a + p.calls.placed, 0), costMinor: per.reduce((a, p) => a + p.calls.costMinor, 0), tickets: sum('tickets') },
        workflows: per, daily: [...daily.values()],
      };
    },

    /** One workflow: how far runs get (the funnel over its boxes), how each version performs, and the latest failures. */
    /** @param {string} businessId @param {string} id @param {{ days?: number }} [query] */
    workflow(businessId, id, { days } = {}) {
      const def = defs.get(id);
      if (!def || def.business_id !== businessId) throw new AppError('NOT_FOUND', 'Workflow not found');
      const { days: d, sinceIso } = windowOf(days);
      const summary = summarize(def, sinceIso);
      const runs = execs.find((e) => e.definition_id === id && e.started_at >= sinceIso);
      const runIds = new Set(runs.map((e) => e.id));
      const active = def.active_version_id ? versions.get(def.active_version_id) : null;
      const log = steps.find((s) => s.business_id === businessId && runIds.has(s.execution_id));
      const funnel = (active?.definition.nodes ?? def.draft.nodes).map((n) => {
        const mine = log.filter((s) => s.node_id === n.id);
        const reached = new Set(mine.filter((s) => ['completed', 'waiting'].includes(s.status)).map((s) => s.execution_id)).size;
        return { nodeId: n.id, type: n.type, label: n.label, reached, share: runs.length ? round(reached / runs.length, 3) : null, exits: countBy(mine.filter((s) => ['completed', 'resumed'].includes(s.status) && s.handle), (s) => s.handle) };
      });
      const byVersion = Object.entries(countBy(runs, (e) => e.version)).map(([version]) => {
        const r = runs.filter((e) => e.version === Number(version)); const done = r.filter((e) => e.status === 'COMPLETED');
        return { version: Number(version), started: r.length, completed: done.length, failed: r.filter((e) => e.status === 'FAILED').length, outcomes: countBy(done, (e) => e.outcome) };
      }).sort((a, b) => b.version - a.version);
      const failures = runs.filter((e) => e.status === 'FAILED').sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, 5).map((e) => ({ id: e.id, error: e.error, node: e.current_node_id, startedAt: e.started_at }));
      return { windowDays: d, summary, funnel, byVersion, failures };
    },
  };
}
