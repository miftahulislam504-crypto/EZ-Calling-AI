import { AppError, CALL_ACTIVE_STATES, MONITOR } from '../../common/platform.mjs';
import { paginateNewest } from '../../common/pagination.mjs';
import { startOfLocalDayMs } from '../../common/time-zone.mjs';
import { createCallState } from './calls.state.mjs';
import { createCallWorkflow } from './calls.workflow.mjs';
import { createCallProcessor } from './calls.processor.mjs';
import { createCallExecutor } from './calls.executor.mjs';

/** The calls service: composes the state helpers, workflow, executor and processor, adds queries, and registers the workers. */
export function createCallsService(core) {
  const { db, queue, services, config, clock } = core;
  const st = createCallState(core);
  const wf = createCallWorkflow(core, st);
  const proc = createCallProcessor(core, st, wf);
  const exec = createCallExecutor(core, st, wf, proc);
  let timer = null;

  const service = {
    // ---- hooks used by other modules
    onOrderProjected: wf.onOrderProjected,
    cancelWaitingForPhone: wf.cancelWaitingForPhone,
    replayFromDeadLetter: wf.replayFromDeadLetter,
    processProviderEvent: proc.processProviderEvent,
    // ---- operations
    startForOrder: wf.startForOrder, testCall: wf.testCall, cancelCall: wf.cancelCall, retryNow: wf.retryNow,
    listCallbacks: wf.listCallbacks, completeCallback: wf.completeCallback, resolveReview: wf.resolveReview, drainWaiting: wf.drainWaiting,
    /** One scheduler pass: find due calls, then run the agent sweep (end wrap-up, release stuck agents). */
    async tick(options) { const due = await exec.tick(options); await services.agents.tick(); return due; },
    execute: exec.execute, reconcile: exec.reconcile, sweepStuck: exec.sweepStuck, endAttempt: exec.endAttempt,

    /** Ask the scheduler to look for work soon (after a call was created or rescheduled). */
    kick() { queue.add('calls.scheduler', {}, { jobId: `calls.scheduler:kick:${clock.nowMs()}`, attempts: 1 }); },

    get(businessId, id) { const row = st.calls.get(id); return row && row.business_id === businessId ? row : null; },
    latestAttempt: (callId) => st.currentAttempt(callId),

    // ---- used by the workflow engine (docs/phase-5)
    /** A call started by a workflow step. One dial try per call: the Retry box of the workflow decides about another try. Runs inside a transaction. */
    createWorkflowCall({ campaign, customer, order, phone, correlationId = null, snapshot }) {
      return wf.createCall({ order, campaign, customer, purpose: 'workflow_call', scheduledForMs: clock.nowMs(), createdBy: null, correlationId, phone, maxAttempts: 1, snapshot });
    },
    /** What the previous finished call to this customer ended with, leaving out calls of the current run. */
    lastOutcomeFor(businessId, customerId, excludeIds = []) {
      const skip = new Set(excludeIds);
      const last = st.calls.find((c) => c.business_id === businessId && c.customer_id === customerId && c.purpose !== 'test_call' && c.final_outcome && !skip.has(c.id)).sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? ''))[0];
      return last?.final_outcome ?? null;
    },
    /** Stop a workflow call that has not been answered. A call already talking is left to finish. */
    cancelWorkflowCall(callId, reason) {
      const call = st.calls.get(callId);
      if (!call || st.isTerminal(call) || !['SCHEDULED', 'QUEUED', 'SUBMITTING', 'RINGING'].includes(call.status)) return false;
      wf.cancelInternal(call, { reason, source: 'platform' });
      return true;
    },
    /** A callback request for a call. One open request per call: asking again returns the one that exists. */
    createCallbackFor({ callId, reason = 'customer_request', dueAtMs }) {
      const call = st.calls.get(callId);
      if (!call) return null;
      const existing = db.table('callback_requests').findOne((c) => c.call_id === callId && c.status === 'open');
      if (existing) return { callback: existing, existing: true };
      const order = call.order_id ? services.orders.get(call.business_id, call.order_id) : null;
      const callback = wf.createCallback({ call, order, reason, dueAtMs });
      return callback ? { callback, existing: false, order } : null;
    },
    /** Totals for the calls a workflow placed, for its analytics. */
    campaignStats(businessId, campaignId, sinceIso) {
      const calls = st.calls.find((c) => c.business_id === businessId && c.campaign_id === campaignId && c.created_at >= sinceIso);
      let seconds = 0; let costMinor = 0; let answered = 0;
      for (const c of calls) for (const a of st.attemptsOf(c.id)) { seconds += a.duration_seconds ?? 0; costMinor += a.cost_minor ?? 0; if (a.answered_at) answered += 1; }
      return { calls: calls.length, answered, seconds, costMinor };
    },

    /** @param {string} businessId @param {any} [filters] */
    list(businessId, filters = {}) {
      const { status, outcome, environment, purpose, needsReview, search, limit, cursor } = filters;
      const needle = search?.trim().toLowerCase();
      const rows = st.calls.find((c) => c.business_id === businessId && (!status || c.status === status) && (!outcome || c.final_outcome === outcome) && (!environment || c.environment === environment) && (!purpose || c.purpose === purpose)
        && (needsReview === undefined || Boolean(c.review_reason) === needsReview) && (!needle || (c.snapshot?.order?.externalId ?? '').toLowerCase().includes(needle) || c.id.startsWith(needle)));
      const page = paginateNewest(rows, { limit, cursor });
      return { items: page.items.map(st.toPublic), nextCursor: page.nextCursor };
    },

    detail(businessId, id) {
      const call = service.get(businessId, id);
      if (!call) throw new AppError('NOT_FOUND', 'Call not found');
      const snap = call.snapshot ?? {};
      return {
        call: st.toPublic(call),
        attempts: st.attemptsOf(id).map(st.toPublicAttempt),
        transfers: services.agents.transfersForCall(businessId, id),
        events: st.events.find((e) => e.call_id === id).sort((a, b) => a.occurred_at.localeCompare(b.occurred_at) || a.id.localeCompare(b.id)).map(st.toPublicEvent),
        pinned: snap.pinnedAt ? { pinnedAt: snap.pinnedAt, flow: snap.flow, prompts: Object.fromEntries(Object.entries(snap.prompts ?? {}).map(([k, p]) => [k, { version: p.version, mode: p.mode }])), order: snap.order ? { externalId: snap.order.externalId, items: snap.order.items?.length ?? 0, totalMinor: snap.order.totalMinor, currency: snap.order.currency } : null, hasTransferNumber: Boolean(snap.transferNumber) } : null,
      };
    },

    /** Interaction timeline of one customer: orders' confirmation calls, newest first (used by the customer page). */
    timelineForCustomer(businessId, customerId) {
      return st.calls.find((c) => c.business_id === businessId && c.customer_id === customerId).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 50)
        .map((c) => ({ ...st.toPublic(c), attempts: st.attemptsOf(c.id).length }));
    },

    /**
     * Read model for the live monitor: calls in progress with their current attempt, the waiting queue and what needs attention.
     * Phone numbers are masked; recordings and transcripts are never part of it (plan 12.3).
     */
    liveView(businessId, environment) {
      const nowMs = clock.nowMs();
      const mine = st.calls.find((c) => c.business_id === businessId && c.environment === environment);
      const active = mine.filter((c) => CALL_ACTIVE_STATES.includes(c.status)).map((c) => {
        const a = st.currentAttempt(c.id);
        const startedMs = a?.started_at ? Date.parse(a.started_at) : null;
        const answeredMs = a?.answered_at ? Date.parse(a.answered_at) : null;
        return {
          ...st.toPublic(c), campaignName: services.campaigns.get(businessId, c.campaign_id)?.name ?? null, attemptNo: a?.attempt_no ?? c.attempt_count, step: a?.step ?? null, providerStatus: a?.provider_status ?? null, providerAccountId: a?.provider_account_id ?? null,
          startedAt: a?.started_at ?? null, answeredAt: a?.answered_at ?? null, elapsedSeconds: startedMs ? Math.max(Math.round((nowMs - startedMs) / 1000), 0) : 0, talkSeconds: answeredMs ? Math.max(Math.round((nowMs - answeredMs) / 1000), 0) : 0,
        };
      }).sort((x, y) => (y.elapsedSeconds - x.elapsedSeconds));
      const waiting = mine.filter((c) => c.status === 'SCHEDULED');
      const dueJobs = st.jobs.find((j) => j.business_id === businessId && j.status === 'scheduled' && waiting.some((c) => c.id === j.call_id) && Date.parse(j.run_at) <= nowMs);
      const held = waiting.filter((c) => c.hold_reason);
      const byReason = {};
      for (const c of held) byReason[c.hold_reason] = (byReason[c.hold_reason] ?? 0) + 1;
      const oldestDue = dueJobs.reduce((m, j) => Math.min(m, Date.parse(j.run_at)), Infinity);
      const next = waiting.filter((c) => c.next_attempt_at).reduce((m, c) => Math.min(m, Date.parse(c.next_attempt_at)), Infinity);
      return {
        active,
        queue: {
          waiting: waiting.filter((c) => c.attempt_count === 0).length, retrying: waiting.filter((c) => c.attempt_count > 0).length, depth: waiting.length, dueNow: dueJobs.length,
          overdue: dueJobs.filter((j) => nowMs - Date.parse(j.run_at) > MONITOR.overdueJobSeconds * 1000).length, oldestDueAgeSeconds: Number.isFinite(oldestDue) ? Math.max(Math.round((nowMs - oldestDue) / 1000), 0) : 0,
          nextAt: Number.isFinite(next) ? new Date(next).toISOString() : null, held: { total: held.length, byReason },
        },
      };
    },

    /** Calls that a person should look at: flagged for review, held for a long time, or blocked recently. */
    failureView(businessId, { sinceMs, heldMinutes = 15 }) {
      const nowMs = clock.nowMs();
      const mine = st.calls.find((c) => c.business_id === businessId && c.purpose !== 'test_call');
      return {
        review: mine.filter((c) => c.review_reason).map((c) => st.toPublic(c)),
        held: mine.filter((c) => c.status === 'SCHEDULED' && c.hold_reason && nowMs - Date.parse(c.updated_at) >= heldMinutes * 60_000).map((c) => st.toPublic(c)),
        blocked: mine.filter((c) => c.final_outcome === 'blocked' && c.updated_at >= new Date(sinceMs).toISOString()).map((c) => st.toPublic(c)),
      };
    },

    /** Numbers for the Overview page. */
    overview(businessId, environment) {
      const tz = services.businesses.get(businessId).timezone;
      const since = new Date(startOfLocalDayMs(clock.nowMs(), tz)).toISOString();
      const mine = st.calls.find((c) => c.business_id === businessId && c.environment === environment && c.purpose === 'order_confirmation');
      const today = mine.filter((c) => c.created_at >= since);
      const policy = services.contactPolicy.effective(businessId);
      const stop = services.contactPolicy.emergencyStop();
      const finished = (o) => today.filter((c) => c.final_outcome === o).length;
      return {
        environment, scheduled: mine.filter((c) => c.status === 'SCHEDULED' && c.attempt_count === 0).length, retryQueue: mine.filter((c) => c.status === 'SCHEDULED' && c.attempt_count > 0).length,
        inProgress: mine.filter((c) => CALL_ACTIVE_STATES.includes(c.status)).length, today: { created: today.length, confirmed: finished('confirmed'), cancellationRequests: finished('cancellation_requested'), agentTransfers: finished('agent_transferred') + finished('agent_callback'), unreached: finished('unreached') + finished('no_response'), failed: today.filter((c) => c.status === 'FAILED').length },
        needsReview: mine.filter((c) => c.review_reason && !['COMPLETED'].includes(c.status) || c.review_reason).length, openCallbacks: wf.openCallbacks(businessId),
        spentTodayMinor: services.usage.spentSince(businessId, environment, startOfLocalDayMs(clock.nowMs(), tz)), dailyBudgetMinor: policy.dailyBudgetMinor, paused: policy.paused, emergencyStop: stop.enabled, providers: services.providers.health(businessId),
      };
    },

    /** Register queue handlers and the periodic scheduler. Called when workers start. */
    async start() {
      queue.process('calls.scheduler', async () => { await service.tick(); });
      queue.process('calls.execute', async (job) => { await exec.execute(job.data.jobId); services.outbox.kick(); }, { concurrency: 5 });
      queue.process('calls.reconcile', async (job) => { await exec.reconcile(job.data.attemptId); });
      queue.process('calls.end', async (job) => { await exec.endAttempt(job.data.attemptId); });
      await queue.repeat('calls.scheduler', config.calls.schedulerIntervalMs);
      return timer;
    },
  };
  void timer;
  return service;
}
