import { AppError, DEFAULT_GREETING, DEFAULT_RETRY_POLICY, EXECUTION_TERMINAL, ROLES, advance, evaluateRule, initialState, newId, normalizePhone, renderText } from '../../common/platform.mjs';
import { orderedId } from '../../common/ordered-id.mjs';
import { localParts, zonedTimeToUtcMs } from '../../common/time-zone.mjs';
import { boundedEvent, buildVariables, createResolver, eventValue, nextScheduleMs, subjectKeyOf, timeOf } from './workflows.context.mjs';

const CALL_WAITS = ['call', 'dtmf', 'transfer', 'call_end'];
const AUDIENCE_CAP = 500;
const ORDER_ACTIONS = { start_confirmation: ['platform', 'confirmation_workflow_started'], confirm: ['customer_ivr', 'dtmf_1'], request_cancellation: ['customer_ivr', 'dtmf_3'] };

/**
 * Workflow execution (plan 4.5, 7.3). A run is pinned to one published version. The interpreter in packages/workflow-engine decides what happens
 * next; this file performs it: it places calls through the calls module, moves orders, sends messages, opens tickets and notifies staff, and keeps a
 * step history. Runs advance on a timer (tick) and, while a call is live, on provider events so the customer is never kept waiting for a tick.
 */
export function createWorkflowRuntime(core, store) {
  const { db, clock, services, queue, metrics, logger } = core;
  const { defs, versions, execs, steps, segments } = store;
  const now = () => clock.now().toISOString();
  const resolveFields = createResolver(core);
  const TERMINAL = new Set(EXECUTION_TERMINAL);
  const started = metrics.counter('workflow_runs_started_total', 'Workflow runs started', ['trigger']);
  const finished = metrics.counter('workflow_runs_finished_total', 'Workflow runs that ended', ['status']);
  const nodesRun = metrics.counter('workflow_nodes_total', 'Workflow boxes executed', ['type', 'result']);
  const confirmingVersions = new Map();
  let selfOrderId = null;

  const hasOrderNodes = (version) => {
    if (!confirmingVersions.has(version.id)) confirmingVersions.set(version.id, version.definition.nodes.some((n) => n.type === 'update_order'));
    return confirmingVersions.get(version.id);
  };
  const triggerOf = (version) => version.definition.nodes.find((n) => n.type === 'trigger').config;
  const kick = () => queue.add('workflows.tick', {}, { jobId: `workflows.tick:kick:${clock.nowMs()}`, attempts: 1 });
  const iso = (ms) => new Date(ms).toISOString();

  // ---- customer segments (saved rules over customer facts)
  function segmentIdsFor(businessId, customer) {
    const ids = [];
    for (const s of segments.find((x) => x.business_id === businessId)) {
      const fields = [...collect(s.rule)];
      const values = resolveFields(fields, { businessId, customer, order: null, event: {}, state: null });
      if (evaluateRule(s.rule, values)) ids.push(s.id);
    }
    return ids;
  }
  const segmentMatches = (businessId, customer, rule) => evaluateRule(rule, resolveFields([...collect(rule)], { businessId, customer, order: null, event: {}, state: null }));
  const collect = (rule, out = new Set()) => { if (rule.all) rule.all.forEach((r) => collect(r, out)); else if (rule.any) rule.any.forEach((r) => collect(r, out)); else if (rule.not) collect(rule.not, out); else out.add(rule.field); return out; };

  const ctxOf = (exec, state = null) => ({
    businessId: exec.business_id, environment: exec.environment,
    order: exec.context.orderId ? services.orders.get(exec.business_id, exec.context.orderId) : null,
    customer: exec.context.customerId ? services.customers.get(exec.business_id, exec.context.customerId) : null,
    event: exec.context.event ?? {}, state, callIds: exec.context.callIds ?? [], segmentIds: (c) => segmentIdsFor(exec.business_id, c),
  });

  /** The hidden campaign a workflow's calls belong to: it carries provider choice, the pause switch and call analytics. Runs inside a transaction. */
  function ensureCampaign(def) {
    const table = db.table('campaigns');
    let row = def.campaign_id ? table.get(def.campaign_id) : null;
    const status = def.status === 'active' ? 'active' : 'paused';
    if (row) { if (row.status !== status) row = table.update(row.id, { status, updated_at: now(), activated_at: status === 'active' ? now() : row.activated_at }); return row; }
    const stamp = now();
    let name = `Workflow: ${def.name} (${def.environment})`;
    if (table.findOne((c) => c.business_id === def.business_id && c.environment === def.environment && c.name === name)) name = `${name} ${def.id.slice(0, 6)}`;
    row = table.insert({
      id: newId(), business_id: def.business_id, environment: def.environment, kind: 'workflow', name, status, trigger_event: 'workflow', delay_minutes: 0, max_attempts: 1, retry_gaps: { ...DEFAULT_RETRY_POLICY.gapMinutes },
      essential: def.purpose === 'transactional', greeting: DEFAULT_GREETING, spoken_name: null, transfer_number: null, caller_id: null, voice: { id: null, language: 'bn' }, settings: { workflowId: def.id }, provider_account_id: null,
      created_by: null, created_at: stamp, updated_at: stamp, activated_at: status === 'active' ? stamp : null,
    });
    defs.update(def.id, { campaign_id: row.id });
    return row;
  }

  // ---- effects: what each box does in the real world
  function makeEffects(exec, def, version, pending) {
    const businessId = exec.business_id;
    const plain = exec.context.variables?.plain ?? {};
    const spoken = exec.context.variables?.spoken ?? {};
    const ctx = (state) => ctxOf(exec, state);
    const text = (t) => renderText(t, plain).text;
    // The customer care number: the one in the transfer box, else the one set on the built-in confirmation campaign of this environment (where a workspace keeps it today)
    const firstTransferNumber = () => {
      const n = version.definition.nodes.find((x) => x.type === 'agent_transfer' && x.config?.transferNumber); const p = n ? normalizePhone(n.config.transferNumber) : null;
      return p?.valid ? p.e164 : (db.table('campaigns').findOne((c) => c.business_id === businessId && c.environment === exec.environment && c.kind === 'order_confirmation' && c.transfer_number)?.transfer_number ?? null);
    };

    return {
      resolve: async (fields, state) => resolveFields(fields, ctx(state)),

      computeWait: async (config, nowMs) => {
        if (config.mode === 'delay') return nowMs + config.minutes * 60_000;
        const tz = services.businesses.get(businessId).timezone;
        if (config.mode === 'until_time') {
          const [h, m] = config.time.split(':').map(Number);
          const p = localParts(nowMs, tz); const today = zonedTimeToUtcMs(p.year, p.month, p.day, h, m, tz);
          if (today > nowMs) return today;
          const t = localParts(nowMs + 86_400_000, tz); return zonedTimeToUtcMs(t.year, t.month, t.day, h, m, tz);
        }
        const at = timeOf(eventValue(exec.context.event ?? {}, config.field));
        if (at === null) throw new Error(`The event does not contain a date and time at ${config.field}`);
        return at + (config.offsetMinutes ?? 0) * 60_000;
      },

      placeCall: async (node) => {
        if (def.status !== 'active') return { status: 'blocked', reason: 'workflow_not_active' };
        const { customer, order } = ctx(null);
        if (!customer || !customer.phone || !normalizePhone(customer.phone).valid) return { status: 'blocked', reason: 'no_phone' };
        const campaign = ensureCampaign(defs.get(def.id));
        const call = services.calls.createWorkflowCall({
          campaign, customer, order, phone: customer.phone, correlationId: exec.correlation_id,
          snapshot: { consentPurpose: def.purpose, workflow: { executionId: exec.id, versionId: version.id, nodeId: node.id, variables: spoken, variablesBy: exec.context.variables?.spokenBy ?? {}, greeting: node.config.greeting ?? '', spokenName: node.config.spokenName ?? '', callerId: node.config.callerId ?? '', providerAccountId: node.config.providerAccountId ?? '', transferNumber: firstTransferNumber(), priority: version.definition?.settings?.callPriority } },
        });
        pending.callId = call.id; pending.callIds = [...(exec.context.callIds ?? []), call.id];
        return { status: 'placed', detail: { callId: call.id } };
      },

      sendMessage: async (node) => {
        const { customer } = ctx(null);
        const r = await services.messaging.send({ businessId, environment: exec.environment, templateId: node.config.templateId, customer, variables: plain, purpose: def.purpose, executionId: exec.id });
        return { handle: r.handle, detail: { channel: node.config.channel, reason: r.reason ?? null } };
      },

      updateOrder: async (node) => {
        const { order } = ctx(null);
        if (!order) return { handle: 'failed', detail: { action: node.config.action, reason: 'no_order' } };
        const [actor, trigger] = ORDER_ACTIONS[node.config.action];
        selfOrderId = order.id;
        try { await services.orders.transition({ businessId, orderId: order.id, actor, trigger, correlationId: exec.correlation_id }); return { handle: 'done', detail: { action: node.config.action } }; }
        catch (error) { if (error instanceof AppError && error.code === 'CONFLICT') return { handle: 'failed', detail: { action: node.config.action, reason: 'not_allowed_from_state', from: order.status } }; throw error; }
        finally { selfOrderId = null; }
      },

      perform: async (node, state) => {
        const c = node.config; const { order, customer } = ctx(state);
        const lastCallId = (exec.context.callIds ?? []).slice(-1)[0] ?? pending.callId ?? null;
        switch (node.type) {
          case 'update_external': {
            const fields = Object.fromEntries(Object.entries(c.fields ?? {}).map(([k, v]) => [k, text(String(v))]));
            services.outbox.enqueue({ businessId, environment: exec.environment, type: 'workflow.completed', aggregateType: 'workflow', aggregateId: exec.id, correlationId: exec.correlation_id, data: { workflow: def.name, outcome: c.outcome, final: false, execution_id: exec.id, order_id: order?.external_order_id ?? null, ...(Object.keys(fields).length ? { fields } : {}) } });
            return { detail: { outcome: c.outcome } };
          }
          case 'update_customer': {
            if (!customer) return { detail: { skipped: 'no_customer' } };
            await services.customers.suppress({ businessId, phone: customer.phone, reason: 'opt_out', scope: def.purpose === 'promotional' ? 'non_essential' : 'all', source: `workflow:${def.id}`, note: 'The customer pressed a key to stop these calls' });
            return { detail: { action: 'opt_out', scope: def.purpose === 'promotional' ? 'non_essential' : 'all' } };
          }
          case 'create_ticket': {
            const t = services.tickets.create({ businessId, environment: exec.environment, executionId: exec.id, callId: lastCallId, orderId: order?.id ?? null, customerId: customer?.id ?? null, title: text(c.title), description: c.description ? text(c.description) : null, priority: c.priority ?? 'normal', source: 'workflow' });
            return { detail: { ticketId: t.id } };
          }
          case 'schedule_callback': {
            const dueAtMs = clock.nowMs() + c.dueMinutes * 60_000;
            const made = lastCallId ? services.calls.createCallbackFor({ callId: lastCallId, reason: 'customer_request', dueAtMs }) : null;
            if (made) {
              if (!made.existing && made.order) services.outbox.enqueue({ businessId, environment: exec.environment, type: 'callback.scheduled', aggregateType: 'call', aggregateId: lastCallId, correlationId: exec.correlation_id, data: { order_id: made.order.external_order_id, call_id: lastCallId, callback_at: iso(dueAtMs), reason: 'customer_request' } });
              return { detail: { callbackId: made.callback.id, existing: made.existing } };
            }
            const t = services.tickets.create({ businessId, environment: exec.environment, executionId: exec.id, orderId: order?.id ?? null, customerId: customer?.id ?? null, title: 'Callback requested', description: `Call the customer back in about ${c.dueMinutes} minutes.`, priority: 'normal', source: 'callback' });
            return { detail: { ticketId: t.id, recordedAs: 'ticket' } };
          }
          case 'notify_staff': {
            await services.notifications.notify({ businessId, kind: 'workflow', severity: c.severity ?? 'info', title: text(c.title), body: c.body ? text(c.body) : null, link: '#/workflows', roles: c.roles, sourceType: 'workflow_execution', sourceRef: exec.id, environment: exec.environment, alsoSend: Boolean(c.alsoSend) });
            return { detail: { roles: c.roles } };
          }
          default: return { detail: null };
        }
      },
    };
  }

  const scrub = (detail) => { if (!detail) return {}; const text = JSON.stringify(detail); return text.length > 2000 ? { truncated: true } : detail; };

  /** Write the step history and the new state of a run, and finish it when the engine says so. Runs inside the advance transaction. */
  async function persist(exec, def, version, r, pending) {
    let seq = exec.step_count;
    for (const t of r.trace) {
      steps.insert({ id: orderedId(), business_id: exec.business_id, execution_id: exec.id, seq: (seq += 1), node_id: t.nodeId, node_type: t.type, handle: t.handle, status: t.status, detail: scrub(t.detail), call_id: pending.callId ?? exec.call_id, occurred_at: iso(t.atMs) });
      nodesRun.inc({ type: t.type, result: t.status });
    }
    const patch = {
      state: r.state, step_count: seq, current_node_id: r.state.waiting?.nodeId ?? r.state.nodeId ?? null, call_id: pending.callId ?? exec.call_id, updated_at: now(),
      context: pending.callIds ? { ...exec.context, callIds: pending.callIds } : exec.context,
    };
    if (r.status === 'completed') Object.assign(patch, { status: 'COMPLETED', outcome: r.state.outcome, wait_until: null, completed_at: now() });
    else if (r.status === 'failed') Object.assign(patch, { status: 'FAILED', error: r.error, wait_until: null, completed_at: now() });
    else if (r.status === 'waiting') Object.assign(patch, { status: 'WAITING', wait_until: iso(r.waitUntilMs) });
    else Object.assign(patch, { status: 'WAITING', wait_until: null });
    const updated = execs.update(exec.id, patch);
    if (r.status === 'completed' || r.status === 'failed') await finalize(updated, def);
    return updated;
  }

  async function finalize(exec, def) {
    finished.inc({ status: exec.status });
    const order = exec.order_id ? services.orders.get(exec.business_id, exec.order_id) : null;
    if (exec.status === 'COMPLETED') {
      services.outbox.enqueue({ businessId: exec.business_id, environment: exec.environment, type: 'workflow.completed', aggregateType: 'workflow', aggregateId: exec.id, correlationId: exec.correlation_id, data: { workflow: def.name, outcome: exec.outcome, final: true, execution_id: exec.id, order_id: order?.external_order_id ?? null } });
    } else if (exec.status === 'FAILED') {
      try {
        await services.notifications.notify({ businessId: exec.business_id, kind: 'workflow', severity: 'warning', title: `A run of "${def.name}" failed`, body: `The run stopped with the code ${exec.error}. Open the run to see the step that failed.`, link: '#/workflows', roles: [ROLES.BUSINESS_OWNER, ROLES.BUSINESS_ADMIN, ROLES.CAMPAIGN_MANAGER], sourceType: 'workflow_execution', sourceRef: exec.id, environment: exec.environment });
      } catch { /* the notice is a courtesy */ }
    }
    services.outbox.kick();
  }

  /** Give a run an input (or none) and let the engine go as far as it can. */
  async function advanceExec(execId, input = null) {
    return db.transaction(async () => {
      const exec = execs.get(execId);
      if (!exec || TERMINAL.has(exec.status) || exec.status === 'PAUSED') return { plan: [], status: 'gone', ignored: true };
      const def = defs.get(exec.definition_id); const version = versions.get(exec.version_id);
      const pending = { callId: null, callIds: null };
      let r;
      // The first step is anchored to when the run was due to start, so a wait counts from the event and not from whenever the worker got to it
      const first = !exec.state.nodeId && !exec.state.waiting;
      const nowMs = first ? Math.min(clock.nowMs(), Date.parse(exec.wait_until ?? exec.started_at)) : clock.nowMs();
      try { r = await advance({ definition: version.definition, state: exec.state, input, effects: makeEffects(exec, def, version, pending), nowMs }); }
      catch (error) { logger.error('workflow advance failed', { executionId: execId, error: String(error?.message ?? error) }); r = { state: exec.state, trace: [], plan: [], status: 'failed', error: 'engine_error', ignored: false, waitUntilMs: null }; }
      const updated = await persist(exec, def, version, r, pending);
      return { plan: r.plan, status: r.status, execution: updated, ignored: r.ignored };
    });
  }

  // ---- starting runs
  /**
   * Start a run for one subject. One run per workflow and subject at a time, and one run per triggering fact (the dedupe key), so a replayed event
   * or a repeated tick never starts the same work twice. Runs inside a transaction.
   */
  function startRun({ def, version, trigger, subject, order = null, customer = null, data = {}, startAtMs = null, dedupeKey, correlationId = null }) {
    if (execs.findOne((e) => e.definition_id === def.id && e.dedupe_key === dedupeKey)) return null;
    if (execs.findOne((e) => e.definition_id === def.id && e.subject_ref === subject.ref && !TERMINAL.has(e.status))) return null;
    const business = services.businesses.get(def.business_id);
    const vars = buildVariables({ business, order, customer, data, nowMs: clock.nowMs(), numberings: services.languages.enabledNumberings(def.business_id) });
    const stamp = now();
    const row = execs.insert({
      id: newId(), business_id: def.business_id, environment: def.environment, definition_id: def.id, version_id: version.id, version: version.version, status: startAtMs && startAtMs > clock.nowMs() ? 'WAITING' : 'RUNNING', trigger_type: trigger.type, trigger_ref: trigger.ref ?? null,
      subject_type: subject.type, subject_ref: subject.ref, order_id: order?.id ?? null, customer_id: customer?.id ?? null,
      context: { trigger, event: boundedEvent(data), orderId: order?.id ?? null, customerId: customer?.id ?? null, variables: vars, callIds: [] },
      state: initialState(), current_node_id: null, wait_until: startAtMs && startAtMs > clock.nowMs() ? iso(startAtMs) : null, step_count: 0, outcome: null, outcome_detail: null, error: null,
      dedupe_key: dedupeKey, correlation_id: correlationId ?? newId(), call_id: null, started_at: stamp, completed_at: null, created_at: stamp, updated_at: stamp,
    });
    started.inc({ trigger: trigger.type });
    kick();
    return row;
  }

  const activeDefinitions = (businessId, environment) => defs.find((d) => d.business_id === businessId && d.environment === environment && d.status === 'active' && d.active_version_id);

  function cancelRun(exec, reason) {
    if (TERMINAL.has(exec.status)) return null;
    if (exec.call_id) services.calls.cancelWorkflowCall(exec.call_id, `workflow_${reason}`);
    const stamp = now();
    steps.insert({ id: orderedId(), business_id: exec.business_id, execution_id: exec.id, seq: exec.step_count + 1, node_id: exec.current_node_id ?? 'start', node_type: 'trigger', handle: null, status: 'failed', detail: { cancelled: true, reason }, call_id: exec.call_id, occurred_at: stamp });
    const updated = execs.update(exec.id, { status: 'CANCELLED', outcome: reason, wait_until: null, step_count: exec.step_count + 1, completed_at: stamp, updated_at: stamp });
    finished.inc({ status: 'CANCELLED' });
    return updated;
  }

  /** The order changed state: stop runs that no longer make sense (rules R-01, R-02 applied to workflows). */
  function cancelForOrder(order, to) {
    for (const exec of execs.find((e) => e.order_id === order.id && !TERMINAL.has(e.status))) {
      const version = versions.get(exec.version_id);
      if (to === 'CANCELLED') cancelRun(exec, 'order_cancelled');
      else if (['CONFIRMED', 'CANCELLATION_REQUESTED'].includes(to) && selfOrderId !== order.id && hasOrderNodes(version)) cancelRun(exec, `order_${to.toLowerCase()}`);
    }
  }

  const runtime = {
    kick, advanceExec, ensureCampaign, segmentIdsFor, segmentMatches, startRun, cancelRun,

    /** Does an active workflow in this environment confirm orders? Used to stop the built-in campaign from calling the same customers. */
    confirmsOrders(businessId, environment) {
      return activeDefinitions(businessId, environment).some((d) => versions.get(d.active_version_id).definition.nodes.some((n) => n.type === 'update_order' && ['start_confirmation', 'confirm'].includes(n.config?.action)));
    },

    /** Event ingestion reached an accepted event: stop runs the event made pointless, then start the runs it triggers. Never fails ingestion. */
    async onEvent({ eventRow, result }) {
      try {
        const { business_id: businessId, environment } = eventRow;
        const data = eventRow.payload?.data ?? {};
        const order = result?.order ?? null;
        if (order && result.transition?.applied && result.transition.to !== result.transition.from) cancelForOrder(order, result.transition.to);
        const policy = services.contactPolicy.effective(businessId);
        const active = activeDefinitions(businessId, environment);
        // a workspace that uses workflows keeps a customer profile for every order, so segments and schedules can find the customer later
        const orderCustomer = order && active.length ? services.customers.upsertFromOrder({ businessId, order, consent: data.customer?.consent ?? null, requireExplicitConsent: policy.requireExplicitConsent }) : null;
        for (const def of active) {
          const version = versions.get(def.active_version_id); const t = triggerOf(version);
          let startAtMs = null; let trigger = null;
          if (t.trigger === 'api_event') { if (t.eventType !== eventRow.event_type) continue; trigger = { type: 'api_event', ref: eventRow.id, eventType: eventRow.event_type }; }
          else if (t.trigger === 'inbound_webhook') { // a connector mapped a request from a connected system to this event name (plan 4.5)
            const source = eventRow.payload?.source;
            if (!source?.connector_id || t.eventName !== source.name || (t.connectorId && t.connectorId !== source.connector_id)) continue;
            trigger = { type: 'inbound_webhook', ref: eventRow.id, eventType: eventRow.event_type };
          } else if (t.trigger === 'payment_due') {
            if (eventRow.event_type !== 'payment.due') continue;
            const due = timeOf(data.due_at ?? data.due_date); if (due === null) { logger.warn('payment.due without a due date', { eventId: eventRow.id }); continue; }
            startAtMs = due + (t.offsetMinutes ?? -1440) * 60_000; trigger = { type: 'payment_due', ref: eventRow.id, eventType: 'payment.due' };
          } else if (t.trigger === 'order_status') {
            if (!order || !result.transition?.applied || result.transition.to !== t.to || (t.from && result.transition.from !== t.from)) continue;
            trigger = { type: 'order_status', ref: eventRow.id, eventType: eventRow.event_type };
          } else continue;
          // who is this about: an order, or a customer named in the event
          const customer = order
            ? orderCustomer
            : data.customer?.phone ? services.customers.upsertContact({ businessId, name: data.customer.name, phone: data.customer.phone, language: data.customer.language ?? 'bn', consent: data.customer.consent ?? null, source: eventRow.event_type, requireExplicitConsent: policy.requireExplicitConsent }) : null;
          const linked = order ?? (data.order_id ? services.orders.findByExternalId(businessId, environment, String(data.order_id)) : null);
          if (t.filter) {
            const fields = [...collect(t.filter)];
            const values = resolveFields(fields, { businessId, environment, order: linked, customer, event: data, state: null, segmentIds: (c) => segmentIdsFor(businessId, c) });
            if (!evaluateRule(t.filter, values)) continue;
          }
          const ref = linked ? linked.id : subjectKeyOf(data, eventRow.id);
          startRun({ def, version, trigger, subject: { type: linked ? 'order' : customer ? 'customer' : 'event', ref }, order: linked, customer, data, startAtMs, dedupeKey: `event:${eventRow.id}`, correlationId: eventRow.correlation_id ?? null });
        }
      } catch (error) { logger.error('workflow trigger failed', { eventId: eventRow?.id, error: String(error?.message ?? error) }); }
    },

    /** The customer, an agent or the platform moved an order. Website-driven changes arrive through onEvent instead. */
    async onOrderStatusChanged({ order, from, to }) {
      try {
        cancelForOrder(order, to);
        const policy = services.contactPolicy.effective(order.business_id);
        for (const def of activeDefinitions(order.business_id, order.environment)) {
          const version = versions.get(def.active_version_id); const t = triggerOf(version);
          if (t.trigger !== 'order_status' || t.to !== to || (t.from && t.from !== from)) continue;
          const customer = services.customers.upsertFromOrder({ businessId: order.business_id, order, consent: null, requireExplicitConsent: policy.requireExplicitConsent });
          startRun({ def, version, trigger: { type: 'order_status', ref: `${order.id}:${order.version}`, eventType: null }, subject: { type: 'order', ref: order.id }, order, customer, dedupeKey: `status:${order.id}:${to}:${order.version}` });
        }
      } catch (error) { logger.error('workflow order trigger failed', { orderId: order?.id, error: String(error?.message ?? error) }); }
    },

    /** Called by the calls module for every event of a workflow call. Answers with what to say or do next. */
    async onCallEvent({ callId, input }) {
      const exec = execs.findOne((e) => e.call_id === callId && !TERMINAL.has(e.status));
      if (!exec) return { plan: [{ type: 'hangup' }], status: 'gone' };
      const r = await advanceExec(exec.id, input);
      return { plan: r.plan ?? [], status: r.status };
    },

    /** Start a run by hand for an order or a contact (dashboard "Run for…"). */
    async startManual({ businessId, actorUser, definitionId, orderId, contact, data = {} }) {
      return db.transaction(async () => {
        const def = defs.get(definitionId);
        if (!def || def.business_id !== businessId) throw new AppError('NOT_FOUND', 'Workflow not found');
        if (def.status !== 'active' || !def.active_version_id) throw new AppError('CONFLICT', 'Activate the workflow first. A test workflow only ever uses the sandbox');
        const version = versions.get(def.active_version_id);
        const policy = services.contactPolicy.effective(businessId);
        let order = null; let customer = null;
        if (orderId) {
          order = services.orders.get(businessId, orderId);
          if (!order || order.environment !== def.environment) throw new AppError('NOT_FOUND', 'Order not found in this environment');
          customer = services.customers.upsertFromOrder({ businessId, order, consent: null, requireExplicitConsent: policy.requireExplicitConsent });
        } else if (contact) {
          customer = services.customers.upsertContact({ businessId, name: contact.name, phone: contact.phone, language: contact.language ?? 'bn', consent: null, source: 'manual', requireExplicitConsent: policy.requireExplicitConsent });
          if (!customer) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'contact.phone', message: 'must be a valid phone number' }] });
        } else throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'orderId', message: 'choose an order or enter a contact' }] });
        const run = startRun({ def, version, trigger: { type: 'manual', ref: actorUser.id, eventType: null }, subject: { type: order ? 'order' : 'customer', ref: order ? order.id : `manual:${customer.id}` }, order, customer, data, dedupeKey: `manual:${newId()}` });
        if (!run) throw new AppError('CONFLICT', order ? 'This workflow already has a run in progress for this order' : 'This workflow already has a run in progress for this customer');
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'workflow.run_started_manually', targetType: 'workflow', targetId: def.id, metadata: { executionId: run?.id ?? null, subject: order ? 'order' : 'contact' } });
        return run;
      });
    },

    /** A run is stopped by a person. A call that has not been answered yet is cancelled too. */
    async cancel({ businessId, actorUser, id, reason = 'cancelled_by_user' }) {
      return db.transaction(async () => {
        const exec = execs.get(id);
        if (!exec || exec.business_id !== businessId) throw new AppError('NOT_FOUND', 'Run not found');
        if (TERMINAL.has(exec.status)) throw new AppError('CONFLICT', 'This run has already ended');
        const updated = cancelRun(exec, reason);
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'workflow.run_cancelled', targetType: 'workflow_execution', targetId: id, metadata: { workflowId: exec.definition_id } });
        return updated;
      });
    },

    cancelAllFor(definitionId, reason) { let n = 0; for (const e of execs.find((x) => x.definition_id === definitionId && !TERMINAL.has(x.status))) { if (cancelRun(e, reason)) n += 1; } return n; },

    /** Scheduled triggers: start one run per subject of the audience for the slot that is due. */
    async fireSchedule(def) {
      const version = versions.get(def.active_version_id); const t = triggerOf(version);
      const business = services.businesses.get(def.business_id);
      const slotMs = Date.parse(def.next_schedule_at); const slotKey = iso(slotMs);
      const policy = services.contactPolicy.effective(def.business_id);
      let count = 0;
      await db.transaction(async () => {
        const a = t.audience;
        if (a.kind === 'segment') {
          const seg = segments.get(a.segmentId);
          if (seg) {
            for (const customer of db.table('customers').find((c) => c.business_id === def.business_id && !String(c.phone).startsWith('erased:'))) {
              if (count >= AUDIENCE_CAP) break;
              if (!segmentIdsFor(def.business_id, customer).includes(seg.id)) continue;
              if (startRun({ def, version, trigger: { type: 'schedule', ref: slotKey, eventType: null }, subject: { type: 'customer', ref: `${customer.id}:${slotKey}` }, customer, dedupeKey: `schedule:${slotKey}:${customer.id}` })) count += 1;
            }
          }
        } else {
          const min = a.olderThanMinutes ?? 0;
          for (const order of db.table('orders').find((o) => o.business_id === def.business_id && o.environment === def.environment && a.statuses.includes(o.status))) {
            if (count >= AUDIENCE_CAP) break;
            if (min && clock.nowMs() - Date.parse(order.placed_at ?? order.created_at) < min * 60_000) continue;
            const customer = services.customers.upsertFromOrder({ businessId: def.business_id, order, consent: null, requireExplicitConsent: policy.requireExplicitConsent });
            if (startRun({ def, version, trigger: { type: 'schedule', ref: slotKey, eventType: null }, subject: { type: 'order', ref: order.id }, order, customer, dedupeKey: `schedule:${slotKey}:${order.id}` })) count += 1;
          }
        }
        const next = nextScheduleMs(t, business.timezone, slotMs);
        defs.update(def.id, { last_schedule_at: now(), next_schedule_at: next ? iso(next) : null, updated_at: now() });
      });
      return count;
    },

    /** One pass of the worker: scheduled triggers, runs whose wait is over, and calls that ended without telling the workflow. */
    async tick() {
      const stamp = now();
      let advanced = 0;
      for (const def of defs.find((d) => d.status === 'active' && d.next_schedule_at && d.next_schedule_at <= stamp)) { try { await runtime.fireSchedule(def); } catch (error) { logger.error('workflow schedule failed', { workflowId: def.id, error: String(error?.message ?? error) }); } }
      const due = execs.find((e) => ['RUNNING', 'WAITING'].includes(e.status) && (!e.wait_until || e.wait_until <= stamp) && !CALL_WAITS.includes(e.state.waiting?.kind) && defs.get(e.definition_id)?.status === 'active')
        .sort((a, b) => a.started_at.localeCompare(b.started_at)).slice(0, 100);
      for (const e of due) { await advanceExec(e.id, e.state.waiting?.kind === 'timer' ? { type: 'timer' } : null); advanced += 1; }
      advanced += await runtime.reconcileCalls();
      if (advanced) services.calls.kick();
      return advanced;
    },

    /** A call that ended with no provider event (cancelled before dialing, blocked by a rule, closed by reconciliation) still has to tell its run. */
    async reconcileCalls() {
      let n = 0;
      for (const e of execs.find((x) => !TERMINAL.has(x.status) && x.call_id && CALL_WAITS.includes(x.state.waiting?.kind))) {
        const call = services.calls.get(e.business_id, e.call_id);
        if (!call || !['COMPLETED', 'NO_ANSWER', 'BUSY', 'FAILED', 'TRANSFERRED', 'CANCELLED'].includes(call.status)) continue;
        const attempt = services.calls.latestAttempt(call.id);
        if (attempt && !attempt.ended_at) continue; // still talking (a bridged agent call is terminal for the call but not over)
        const answered = call.provider_outcome === 'answered';
        const result = answered ? 'completed' : call.status === 'NO_ANSWER' ? 'no_answer' : call.status === 'BUSY' ? 'busy' : call.status === 'CANCELLED' ? 'blocked' : 'failed';
        await advanceExec(e.id, { type: 'call_ended', result }); n += 1;
      }
      return n;
    },

    /** Privacy: a customer's personal data leaves the runs. Runs still going are stopped first. */
    redactCustomer(businessId, customerId) {
      let n = 0;
      for (const e of execs.find((x) => x.business_id === businessId && x.customer_id === customerId)) {
        if (!TERMINAL.has(e.status)) cancelRun(e, 'customer_erased');
        execs.update(e.id, { context: { redacted: true, callIds: [] }, customer_id: null, updated_at: now() }); n += 1;
      }
      return n;
    },
    redactOrder(businessId, orderId) {
      let n = 0;
      for (const e of execs.find((x) => x.business_id === businessId && x.order_id === orderId && !x.context.redacted && TERMINAL.has(x.status))) { execs.update(e.id, { context: { redacted: true, callIds: [] }, updated_at: now() }); n += 1; }
      return n;
    },
    exportForCustomer(businessId, customerId) {
      return execs.find((x) => x.business_id === businessId && x.customer_id === customerId).map((e) => ({ workflow: defs.get(e.definition_id)?.name ?? null, status: e.status, outcome: e.outcome, startedAt: e.started_at, completedAt: e.completed_at }));
    },
  };
  void segments;
  return runtime;
}
