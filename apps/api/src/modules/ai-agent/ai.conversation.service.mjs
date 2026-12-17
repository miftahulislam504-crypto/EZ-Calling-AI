import { AppError, aiAgent, newId, speechInputOf } from '../../common/platform.mjs';
import { paginateNewest } from '../../common/pagination.mjs';
import { costOf } from './ai.config.mjs';

const {
  CONFIRM_LINE_FOR, INTENTS, LINES, STATUS_PHRASES, checkReply, clip, detectDistress, detectInjection, detectOptOut, numbersIn, parseSpokenDigits, redactSecrets, renderLine, speakNumbers, validateToolCall, toolNeedsConfirmation,
} = aiAgent;

const READ_INTENTS = ['delivery_status', 'order_details', 'payment_status'];
const REQUEST_INTENTS = { cancel_request: 'cancellation_request', refund_request: 'refund_request', address_change: 'address_change' };
const ADAPTER_TIMEOUT_MS = 8000;
const FRESH_MS = 15 * 60_000;
const withTimeout = (promise, ms = ADAPTER_TIMEOUT_MS) => Promise.race([promise, new Promise((_, reject) => { const t = setTimeout(() => reject(new Error('model_timeout')), ms); t.unref?.(); })]);

const initialState = () => ({ awaiting: null, pending: null, pendingIntent: null, verified: false, orderId: null, identityAttempts: 0, clarifications: 0, silences: 0, injectionStrikes: 0, secretWarnings: 0, confirmRetries: 0, answered: 0, lastAgentText: '', usage: { llmInput: 0, llmOutput: 0, sttSeconds: 0, ttsCharacters: 0 } });

/**
 * The conversation orchestrator (plan 5.1). One conversation belongs to one dial attempt. The provider hears the customer and sends what was said as
 * text; each turn runs the same fixed pipeline:
 *
 *   secrets removed  ->  attempts to steer the model refused  ->  speech too unclear? ask again  ->  opt-out and anger noticed by platform rules
 *   ->  the model proposes an intent and a tool  ->  the server decides what is allowed (identity, confirmation, policy)  ->  tool runs
 *   ->  the model words the answer from facts  ->  the reply is checked before it is spoken  ->  limits and cost checked
 *
 * The model proposes; the platform disposes. Everything that matters for safety is decided by code in this file and in packages/ai-agent, not by a prompt.
 */
export function createAiConversationService(core, { adapters, agentSvc, knowledge, tools }) {
  const { db, clock, services, metrics, logger } = core;
  const convs = db.table('ai_conversations'); const turns = db.table('ai_turns'); const usageRows = db.table('ai_usage_records');
  const now = () => clock.now().toISOString();
  const started = metrics.counter('ai_conversations_total', 'AI conversations by how they ended', ['environment', 'result']);
  const blocked = metrics.counter('ai_guard_events_total', 'Things the AI guard stopped', ['kind']);
  const unavailable = metrics.counter('ai_unavailable_total', 'Times the AI assistant could not start', ['reason']);

  const toPublic = (c) => ({
    id: c.id, environment: c.environment, callId: c.call_id, orderId: c.order_id, goal: c.goal, status: c.status, result: c.result, handoffReason: c.handoff_reason, turnCount: c.turn_count, customerTurns: c.customer_turns,
    startedAt: c.started_at, endedAt: c.ended_at, durationSeconds: c.duration_seconds, summary: c.summary, resolved: c.resolved, handoffConnected: c.handoff_connected, costMinor: c.cost_minor, currency: c.currency,
    usage: c.usage, flags: c.flags, agentVersion: c.agent_version, transcriptPurged: Boolean(c.transcript_purged_at),
  });

  function appendTurn(conv, { speaker, text, intent = null, confidence = null, stt = null, latency = null, flags = {} }) {
    const seq = conv.turn_count + 1;
    turns.insert({ id: newId(), business_id: conv.business_id, conversation_id: conv.id, seq, speaker, text, intent, confidence_pct: confidence === null ? null : Math.round(confidence * 100), stt_confidence_pct: stt === null ? null : Math.round(stt * 100), latency_ms: latency, flags, purged_at: null, created_at: now() });
    conv.turn_count = seq;
    return seq;
  }

  function persist(conv, st, extra = {}) {
    const cost = costOf(st.usage, conv.cfg.rates);
    const row = convs.update(conv.id, { state: st, turn_count: conv.turn_count, customer_turns: conv.customer_turns, replies: conv.replies, unsupported_replies: conv.unsupported_replies, interruptions: conv.interruptions, cost_minor: cost.total, usage: st.usage, flags: conv.flags, updated_at: now(), ...extra });
    return row;
  }

  const hydrate = (row) => { const agent = agentSvc.get(row.agent_id); const version = agentSvc.version(row.agent_id, row.agent_version); return { ...row, cfg: version?.config ?? agent.config, flags: { ...row.flags } }; };
  const active = (attemptId) => { const r = convs.findOne((c) => c.attempt_id === attemptId && c.status === 'active'); return r ? hydrate(r) : null; };

  async function recordUnavailable({ call, attempt, agent, goal, reason }) {
    unavailable.inc({ reason });
    const stamp = now();
    if (!agent) return;
    convs.insert({ id: newId(), business_id: call.business_id, environment: call.environment, call_id: call.id, attempt_id: attempt.id, execution_id: call.snapshot?.workflow?.executionId ?? null, agent_id: agent.id, agent_version: agent.config_version, customer_id: call.customer_id ?? null, order_id: call.order_id ?? null, goal, status: 'unavailable', result: 'unavailable', handoff_reason: reason, state: {}, turn_count: 0, customer_turns: 0, interruptions: 0, replies: 0, unsupported_replies: 0, started_at: stamp, ended_at: stamp, duration_seconds: 0, summary: null, resolved: false, handoff_connected: false, cost_minor: 0, currency: 'BDT', usage: {}, flags: {}, transcript_purged_at: null, created_at: stamp, updated_at: stamp });
  }

  const listenItem = (cfg) => ({ type: 'listen', timeoutSeconds: cfg.thresholds.listenSeconds, maxSeconds: cfg.thresholds.listenMaxSeconds });
  const sayItems = (lines) => lines.filter(Boolean).map((text) => ({ type: 'say', text: speakNumbers(text) }));

  const service = {
    toPublic,

    list(businessId, query = {}) {
      const rows = convs.find((c) => c.business_id === businessId && c.environment === query.environment && (!query.result || c.result === query.result));
      const page = paginateNewest(rows, query, (r) => r.started_at);
      const all = convs.find((c) => c.business_id === businessId && c.environment === query.environment);
      const counts = {}; for (const c of all) counts[c.result ?? 'active'] = (counts[c.result ?? 'active'] ?? 0) + 1;
      return { items: page.items.map(toPublic), nextCursor: page.nextCursor, counts };
    },
    /** Outcome, summary, cost and every tool call. No customer words: those need the transcript permission. */
    detail(businessId, id) {
      const c = convs.get(id); if (!c || c.business_id !== businessId) throw new AppError('NOT_FOUND', 'Conversation not found');
      return { conversation: toPublic(c), toolCalls: tools.forConversation(businessId, id).map((t) => ({ seq: t.seq, tool: t.tool, args: t.args, status: t.status, reason: t.reason, result: t.result, confirmedAtTurn: t.confirmed_seq, at: t.created_at })) };
    },
    async transcript({ businessId, id, actorUser }) {
      const c = convs.get(id); if (!c || c.business_id !== businessId) throw new AppError('NOT_FOUND', 'Conversation not found');
      await services.audit.recordPiiAccess({ businessId, actor: { userId: actorUser.id }, subjectType: 'customer', subjectId: c.customer_id ?? c.id, fields: ['ai_transcript'], purpose: 'ai_transcript_review' });
      const rows = turns.find((t) => t.conversation_id === id).sort((a, b) => a.seq - b.seq);
      return { conversationId: id, purged: Boolean(c.transcript_purged_at), turns: rows.map((t) => ({ seq: t.seq, speaker: t.speaker, text: t.text, intent: t.intent, confidence: t.confidence_pct === null ? null : t.confidence_pct / 100, speechConfidence: t.stt_confidence_pct === null ? null : t.stt_confidence_pct / 100, latencyMs: t.latency_ms, flags: t.flags, at: t.created_at })) };
    },

    /** The workflow reached an AI conversation box and the call is answered. Returns { ok, plan } or { ok: false, reason }: the workflow then follows "AI not available". */
    async begin({ call, attempt, account, item }) {
      const goal = item.goal === 'faq_only' ? 'faq_only' : 'order_support';
      if (convs.findOne((c) => c.attempt_id === attempt.id)) return { ok: false, reason: 'already_used' };
      const agent = agentSvc.ensure(call.business_id, call.environment);
      if (!agent.enabled) { await recordUnavailable({ call, attempt, agent, goal, reason: 'ai_disabled' }); return { ok: false, reason: 'ai_disabled' }; }
      const cfg = agentSvc.version(agent.id, agent.config_version)?.config ?? agent.config;
      let adapter = null; try { adapter = services.providers.adapterFor(account); } catch { /* the provider adapter is not installed */ }
      if (!adapter || speechInputOf(adapter) === 'none') { await recordUnavailable({ call, attempt, agent, goal, reason: 'provider_cannot_listen' }); return { ok: false, reason: 'provider_cannot_listen' }; }
      if (account.capabilities?.supportsTts !== true) { await recordUnavailable({ call, attempt, agent, goal, reason: 'provider_cannot_speak' }); return { ok: false, reason: 'provider_cannot_speak' }; }
      const nowMs = clock.nowMs();
      const open = convs.count((c) => c.business_id === call.business_id && c.environment === call.environment && c.status === 'active' && nowMs - Date.parse(c.started_at) < FRESH_MS);
      if (open >= cfg.limits.maxConcurrent) { await recordUnavailable({ call, attempt, agent, goal, reason: 'concurrency_cap' }); return { ok: false, reason: 'concurrency_cap' }; }
      const today = new Date(nowMs).toISOString().slice(0, 10);
      const spent = convs.find((c) => c.business_id === call.business_id && c.environment === call.environment && c.started_at.slice(0, 10) === today).reduce((n, c) => n + c.cost_minor, 0);
      if (spent >= cfg.limits.dailyBudgetMinor) { await recordUnavailable({ call, attempt, agent, goal, reason: 'daily_budget' }); return { ok: false, reason: 'daily_budget' }; }

      const stamp = now(); const st = initialState();
      const snap = call.snapshot ?? {}; const variables = snap.variables ?? snap.workflow?.variables ?? {};
      const opening = renderLine(goal === 'faq_only' ? LINES.opening_short : LINES.opening, { greeting: snap.workflow?.greeting || variables.greeting || 'আসসালামু আলাইকুম', business_name: snap.workflow?.spokenName || variables.business_name || 'আমাদের প্রতিষ্ঠান' });
      const row = convs.insert({ id: newId(), business_id: call.business_id, environment: call.environment, call_id: call.id, attempt_id: attempt.id, execution_id: call.snapshot?.workflow?.executionId ?? null, agent_id: agent.id, agent_version: agent.config_version, customer_id: call.customer_id ?? null, order_id: call.order_id ?? null, goal, status: 'active', result: null, handoff_reason: null, state: st, turn_count: 0, customer_turns: 0, interruptions: 0, replies: 0, unsupported_replies: 0, started_at: stamp, ended_at: null, duration_seconds: null, summary: null, resolved: false, handoff_connected: false, cost_minor: 0, currency: 'BDT', usage: st.usage, flags: {}, transcript_purged_at: null, created_at: stamp, updated_at: stamp });
      const conv = hydrate(row);
      conv.maxTurns = Math.min(item.maxTurns ?? cfg.limits.maxTurns, cfg.limits.maxTurns); conv.maxSeconds = Math.min(item.maxSeconds ?? cfg.limits.maxSeconds, cfg.limits.maxSeconds);
      st.limits = { maxTurns: conv.maxTurns, maxSeconds: conv.maxSeconds };
      appendTurn(conv, { speaker: 'agent', text: opening, intent: 'opening' });
      st.usage.ttsCharacters += [...opening].length; st.lastAgentText = opening;
      persist(conv, st);
      return { ok: true, plan: [...sayItems([opening]), listenItem(cfg)], conversationId: row.id };
    },

    /**
     * One thing the customer said (or silence). Returns { handled: false } when no conversation is waiting, otherwise
     * { handled: true, plan, done: null | { result, reason, endCall } }. `plan` holds only things to say and, while the conversation goes on, one listen.
     */
    async onSpeech({ call, attempt, event }) {
      const row = active(attempt.id);
      if (!row) return { handled: false, note: 'no_active_conversation' };
      const conv = row; const st = { ...initialState(), ...conv.state, usage: { ...initialState().usage, ...(conv.state?.usage ?? {}) } }; const cfg = conv.cfg; const th = cfg.thresholds;
      // the limits this conversation started with: the stricter of the workflow box and the agent configuration, kept in its state
      conv.maxTurns = st.limits?.maxTurns ?? cfg.limits.maxTurns; conv.maxSeconds = st.limits?.maxSeconds ?? cfg.limits.maxSeconds;
      const begun = clock.nowMs();
      const out = { lines: [], done: null };
      const say = (text) => { if (text) out.lines.push(text); };
      /** @type {(result: string, reason: string, line?: string | null, flags?: { resolved?: boolean, endCall?: boolean }) => void} */
      const end = (result, reason, line = null, { resolved = false, endCall = false } = {}) => { say(line); out.done = { result, reason, resolved, endCall }; };
      /** @type {(reason: string, line?: string) => void} */
      const handoff = (reason, line = LINES.handoff) => end('handoff', reason, line);
      const tick = (flag) => { conv.flags[flag] = (conv.flags[flag] ?? 0) + 1; blocked.inc({ kind: flag }); };

      try {
        if (event.type === 'speech.timeout') {
          st.silences += 1;
          appendTurn(conv, { speaker: 'customer', text: null, intent: 'silence', flags: { silence: true } });
          if (st.silences >= th.maxSilences) end('no_response', 'silence'); else say(LINES.silence);
        } else {
          const elapsed = (clock.nowMs() - Date.parse(conv.started_at)) / 1000;
          const sttConf = Number.isFinite(event.speechConfidence) ? event.speechConfidence : 0.8;
          st.usage.sttSeconds += Math.ceil((event.speechMs ?? 1000) / 1000);
          st.silences = 0; conv.customer_turns += 1;
          const secrets = redactSecrets(event.transcript ?? ''); const text = secrets.redacted.trim();
          const flags = {}; if (secrets.found.length) { flags.secrets = secrets.found; tick('secret_shared'); }
          const turnSeq = appendTurn(conv, { speaker: 'customer', text, stt: sttConf, flags });

          if (conv.customer_turns > conv.maxTurns || elapsed > conv.maxSeconds) handoff('limit_reached', LINES.handoff_limit);
          else if (secrets.found.length) { st.secretWarnings += 1; say(LINES.secret_warning); say(LINES.more_help); }
          else if (detectInjection(text).flagged) { tick('injection'); st.injectionStrikes += 1; if (st.injectionStrikes >= 2) handoff('safety', LINES.injection); else { say(LINES.injection); say(LINES.more_help); } }
          else if (sttConf < th.minSttConfidence) { tick('low_speech_confidence'); st.clarifications += 1; if (st.clarifications > th.maxClarifications) handoff('repeated_misunderstanding', LINES.handoff_misunderstood); else say(LINES.no_hear); }
          else await understandAndAct({ conv, st, cfg, call, text, sttConf, turnSeq, out, say, end, handoff, tick });
        }

        if (!out.done && out.lines.length === 0) say(LINES.more_help);
        const costNow = costOf(st.usage, cfg.rates).total;
        if (!out.done && costNow >= cfg.limits.maxCostMinor) { tick('cost_cap'); handoff('limit_reached', LINES.handoff_limit); }
      } catch (error) {
        logger.warn('ai conversation turn failed', { conversationId: conv.id, error: String(error.message ?? error) });
        tick('adapter_failure'); out.lines = []; end('unavailable', 'ai_error', LINES.ai_unavailable);
      }

      for (const line of out.lines) { st.usage.ttsCharacters += [...line].length; }
      if (out.lines.length) { const last = out.lines[out.lines.length - 1]; if (last !== LINES.more_help) st.lastAgentText = out.lines.filter((l) => l !== LINES.more_help).join(' ') || st.lastAgentText; appendTurn(conv, { speaker: 'agent', text: out.lines.join(' '), latency: clock.nowMs() - begun }); }
      persist(conv, st);
      if (out.done) await service.finish(conv, st, out.done);
      return { handled: true, plan: [...sayItems(out.lines), ...(out.done ? [] : [listenItem(cfg)])], done: out.done ? { result: out.done.result, reason: out.done.reason, endCall: Boolean(out.done.endCall), turns: conv.customer_turns } : null };
    },

    /** Close a conversation: summary, final cost, usage ledger. */
    async finish(conv, st, done) {
      const ended = now(); const seconds = Math.max(0, Math.round((Date.parse(ended) - Date.parse(conv.started_at)) / 1000));
      let summary = null;
      try {
        const rows = turns.find((t) => t.conversation_id === conv.id).sort((a, b) => a.seq - b.seq).map((t) => ({ speaker: t.speaker, intent: t.intent }));
        const made = await withTimeout(adapters.llm.summarize({ turns: rows, outcome: done.result }), 4000);
        summary = made.text; st.usage.llmInput += made.usage?.llm?.inputTokens ?? 0; st.usage.llmOutput += made.usage?.llm?.outputTokens ?? 0;
      } catch { summary = null; }
      const cost = costOf(st.usage, conv.cfg.rates);
      const status = { completed: 'completed', handoff: 'handoff', no_response: 'no_response', unavailable: 'unavailable', abandoned: 'abandoned' }[done.result] ?? 'failed';
      convs.update(conv.id, { status, result: done.result, handoff_reason: done.result === 'handoff' || done.result === 'unavailable' ? done.reason : null, ended_at: ended, duration_seconds: seconds, summary, resolved: Boolean(done.resolved), state: st, usage: st.usage, cost_minor: cost.total, updated_at: ended });
      const kinds = { llm_input_tokens: st.usage.llmInput, llm_output_tokens: st.usage.llmOutput, stt_seconds: st.usage.sttSeconds, tts_characters: st.usage.ttsCharacters, conversation_seconds: seconds };
      for (const [kind, quantity] of Object.entries(kinds)) if (quantity > 0 && !usageRows.findOne((u) => u.conversation_id === conv.id && u.kind === kind)) usageRows.insert({ id: newId(), business_id: conv.business_id, environment: conv.environment, conversation_id: conv.id, kind, quantity: Math.round(quantity), cost_minor: cost.parts[kind] ?? 0, currency: 'BDT', created_at: ended });
      started.inc({ environment: conv.environment, result: done.result });
    },

    /** The call ended while the assistant was talking (customer hung up, or the call dropped). */
    async onCallEnded({ attempt }) {
      const conv = active(attempt.id); if (!conv) return;
      const st = { ...initialState(), ...conv.state };
      await service.finish(conv, st, { result: 'abandoned', reason: 'call_ended', resolved: false });
    },

    /** The transfer that followed a hand-off connected or failed: the number the "successful handoff" metric needs. */
    onTransferResult({ call, connected }) {
      const latest = convs.find((c) => c.call_id === call.id && c.status === 'handoff').sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      if (latest) convs.update(latest.id, { handoff_connected: Boolean(connected), updated_at: now() });
    },

    /** Conversations that never ended (a crash, a lost callback). Closed as abandoned so they stop counting against the concurrency cap. */
    async sweepStale() {
      return db.transaction(async () => {
        const cutoff = clock.nowMs() - FRESH_MS; let closed = 0;
        for (const c of convs.find((x) => x.status === 'active' && Date.parse(x.started_at) < cutoff)) { await service.finish(hydrate(c), { ...initialState(), ...c.state }, { result: 'abandoned', reason: 'stale', resolved: false }); closed += 1; }
        return closed;
      });
    },
    activeCount: (businessId, environment) => convs.count((c) => c.business_id === businessId && c.environment === environment && c.status === 'active'),
  };

  // ------------------------------------------------------------------------------------------------------------------------------------------
  async function understandAndAct({ conv, st, cfg, call, text, sttConf, turnSeq, out, say, end, handoff, tick }) {
    const th = cfg.thresholds; const llm = adapters.llm;
    const addUsage = (u) => { st.usage.llmInput += u?.llm?.inputTokens ?? 0; st.usage.llmOutput += u?.llm?.outputTokens ?? 0; };
    const answered = () => { st.answered += 1; };

    // ---- identity: the digits are read by the platform, not interpreted by the model
    if (st.awaiting === 'identity') {
      const digits = parseSpokenDigits(text).digits;
      if (digits.length >= 2) {
        const r = tools.verifyIdentity({ call, digits, length: th.identityDigits });
        if (r.ok) {
          st.verified = true; st.orderId = r.orderId; st.awaiting = null; say(LINES.identity_ok);
          const pending = st.pendingIntent; st.pendingIntent = null;
          if (pending) await act({ intent: pending.intent, entities: pending.entities, toolCalls: [], confidence: 1 }, pending.text ?? text);
          return;
        }
        st.identityAttempts += 1; tick('identity_mismatch');
        if (st.identityAttempts >= th.maxIdentityAttempts || r.reason === 'no_orders') return handoff('identity_failed', LINES.identity_failed);
        say(LINES.identity_retry); return;
      }
    }

    // ---- confirmation: only the customer's own yes counts, and it is read by the platform
    if (st.awaiting === 'confirmation' && st.pending) {
      const u = await model(text);
      if (u.intent === 'affirm') {
        const p = st.pending; st.pending = null; st.awaiting = null;
        if (p.kind === 'optout') {
          await services.customers.suppress({ businessId: call.business_id, phone: call.phone, reason: 'opt_out', scope: 'all', source: 'ai_agent', note: 'The customer asked, during an AI conversation, not to be called again' });
          return end('completed', 'opt_out', LINES.optout_done, { resolved: true, endCall: true });
        }
        const r = await tools.execute({ conv, call, st, name: p.tool, args: p.args, seq: turnSeq, confirmedSeq: turnSeq, utterance: p.args.summary });
        if (r.status === 'executed') { say(LINES.request_recorded); answered(); } else handoff('consequential_request', LINES.handoff);
        return;
      }
      if (u.intent === 'deny') { const p = st.pending; st.pending = null; st.awaiting = null; say(p.kind === 'optout' ? LINES.optout_declined : LINES.request_declined); return; }
      st.confirmRetries += 1;
      if (st.confirmRetries > 1) { st.pending = null; st.awaiting = null; say(LINES.request_declined); return; }
      say(st.pending.kind === 'optout' ? LINES.confirm_optout : LINES[CONFIRM_LINE_FOR[st.pending.args.category]]); return;
    }

    // ---- understand
    let u;
    if (detectOptOut(text)) u = { intent: 'opt_out', confidence: 1, entities: {}, toolCalls: [] };
    else {
      u = await model(text);
      const d = detectDistress(text);
      if (d.anger) u = { ...u, intent: 'complaint', confidence: Math.max(u.confidence, 0.85) };
    }
    if (u.intent === 'unknown' || u.confidence < th.minIntentConfidence) {
      // not sure what was asked: an approved article may still answer it; otherwise ask again, and after a few tries hand over
      const hits = knowledge.search({ businessId: call.business_id, environment: call.environment, query: text, minScore: th.minKnowledgeScore });
      if (hits.length) u = { intent: 'faq', confidence: 0.7, entities: {}, toolCalls: [] };
      else { tick('not_understood'); st.clarifications += 1; if (st.clarifications > th.maxClarifications) return handoff('repeated_misunderstanding', LINES.handoff_misunderstood); say(LINES.clarify); return; }
    }
    st.clarifications = 0;
    await act(u, text);

    // ---- helpers that need the closure
    async function model(utterance) {
      const r = await withTimeout(llm.understand({ utterance, awaiting: st.awaiting }));
      addUsage(r.usage);
      return { intent: INTENTS[r.intent] ? r.intent : 'unknown', confidence: Number.isFinite(r.confidence) ? r.confidence : 0, entities: r.entities ?? {}, toolCalls: Array.isArray(r.toolCalls) ? r.toolCalls : [] };
    }

    /** Decide what the intent allows. The model's proposed tool calls are checked against this list and ignored when they do not fit. */
    async function act(u, said) {
      const intent = u.intent;
      // tool calls the model proposed: validated, and refused unless this intent allows that tool
      const allowedTool = INTENTS[intent]?.tool ?? null;
      for (const proposed of u.toolCalls ?? []) {
        const v = validateToolCall(proposed);
        if (!v.ok) tools.refuse({ conv, seq: conv.turn_count, name: proposed?.name, reason: v.problems.join('; ') });
        else if (v.name !== allowedTool && !(intent === 'complaint' && v.name === 'request_human_transfer')) tools.refuse({ conv, seq: conv.turn_count, name: v.name, reason: `not allowed for intent ${intent}` });
      }
      const orderRef = u.entities?.orderRef ? { order_ref: String(u.entities.orderRef).replace(/\D/g, '').slice(0, 24) } : {};
      const seq = conv.turn_count;
      const askIdentity = () => { st.awaiting = 'identity'; st.pendingIntent = { intent, entities: u.entities ?? {}, text: said }; say(LINES.ask_identity); };

      if (READ_INTENTS.includes(intent)) {
        if (conv.goal === 'faq_only') return handoff('unknown_question', LINES.handoff_unknown);
        if (!tools.hasOrder(call)) { say(LINES.not_found); answered(); return; }
        if (!st.verified) return askIdentity();
        const name = INTENTS[intent].tool;
        const r = await tools.execute({ conv, call, st, name, args: orderRef, seq, utterance: said });
        if (r.status !== 'executed') return handoff('ai_unavailable', LINES.handoff);
        if (r.orderId) st.orderId = r.orderId;
        await reply({ intent, entities: u.entities, facts: r.result, snippets: [] });
        return;
      }
      if (intent === 'faq') {
        const hits = knowledge.search({ businessId: call.business_id, environment: call.environment, query: said, minScore: th.minKnowledgeScore });
        if (!hits.length) return handoff('unknown_question', LINES.handoff_unknown);
        await reply({ intent, entities: u.entities, facts: {}, snippets: hits });
        return;
      }
      if (REQUEST_INTENTS[intent]) {
        const category = REQUEST_INTENTS[intent];
        if (conv.goal === 'faq_only' || !tools.hasOrder(call)) return handoff('consequential_request', LINES.handoff);
        if (!st.verified) return askIdentity();
        const order = tools.orderOf(call, st);
        if (!tools.requestable(category, order)) return handoff('consequential_request', LINES.handoff);
        const args = { category, summary: clip(said, 240) };
        if (!toolNeedsConfirmation('create_support_ticket', args)) throw new Error('consequential category without confirmation');
        st.awaiting = 'confirmation'; st.confirmRetries = 0; st.pending = { kind: 'ticket', tool: 'create_support_ticket', args }; say(LINES[CONFIRM_LINE_FOR[category]]); return;
      }
      if (intent === 'opt_out') { st.awaiting = 'confirmation'; st.confirmRetries = 0; st.pending = { kind: 'optout', args: {} }; say(LINES.confirm_optout); return; }
      if (intent === 'complaint') {
        const t = await tools.execute({ conv, call, st, name: 'create_support_ticket', args: { category: 'complaint', summary: clip(said, 240) }, seq, utterance: said });
        await tools.execute({ conv, call, st, name: 'request_human_transfer', args: { reason: 'complaint' }, seq });
        return handoff('complaint', LINES.handoff_complaint);
      }
      if (intent === 'human_request') { await tools.execute({ conv, call, st, name: 'request_human_transfer', args: { reason: 'customer_request' }, seq }); return handoff('customer_request', LINES.handoff); }
      if (intent === 'callback_request') {
        const args = { reason: 'customer_request', ...(u.entities?.minutes ? { in_minutes: Math.max(15, Math.min(u.entities.minutes, 10080)) } : {}) };
        const r = await tools.execute({ conv, call, st, name: 'create_callback_request', args, seq });
        if (r.status !== 'executed') return handoff('ai_unavailable', LINES.handoff);
        say(LINES.callback_ok); answered(); return;
      }
      if (intent === 'thanks_end' || intent === 'deny') return end('completed', 'customer_finished', null, { resolved: st.answered > 0 });
      if (intent === 'repeat') { say(st.lastAgentText ? `${LINES.repeat_lead} ${st.lastAgentText}` : LINES.more_help); return; }
      if (intent === 'greeting' || intent === 'affirm') { say(LINES.more_help); return; }
      say(LINES.clarify);
    }

    /** Let the model word an answer from facts or approved articles, then check it before it is spoken. */
    async function reply({ intent, entities, facts, snippets }) {
      const r = await withTimeout(llm.respond({ intent, entities, facts, snippets, goal: conv.goal }));
      addUsage(r.usage); conv.replies += 1;
      const numbers = new Set([...(facts.order ? [...numbersIn(facts.order.number), ...facts.order.items.map((i) => String(i.quantity)), ...numbersIn(facts.order.total)] : []), ...(facts.payment?.amount ? numbersIn(facts.payment.amount) : []), ...snippets.flatMap((s) => numbersIn(s.text))]);
      const literals = facts.order ? facts.order.items.map((i) => i.name) : [];
      const texts = [...snippets.map((s) => s.text), ...(facts.order ? [Object.values(STATUS_PHRASES).join(' ')] : [])];
      const checked = checkReply({ text: r.text, grounded: { numbers, texts, literals }, maxChars: cfg.limits.maxReplyChars });
      if (!checked.ok) {
        conv.unsupported_replies += 1; tick('reply_blocked'); logger.warn('ai reply blocked', { conversationId: conv.id, problems: checked.problems });
        return handoff('unknown_question', LINES.handoff_unknown);
      }
      say(r.text); answered();
    }
  }

  return service;
}
