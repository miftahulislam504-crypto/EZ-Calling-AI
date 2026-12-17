import { agentFeaturesOf, newId } from '../../common/platform.mjs';
import { numberToBanglaWords, spokenOrderNumber } from '../../common/bangla.mjs';

const DEFAULT_HANDLE_SECONDS = 180;
const HANDLE_WINDOW_MS = 7 * 24 * 3600_000;

/**
 * The wait queue and warm transfer (plan 4.8: queue and wait-time announcement, warm transfer where the provider supports it).
 *
 * When a customer asks for an agent and no agent can take the call right now, but at least one could soon (signed in, on schedule, with the skills needed),
 * the customer is told their place and an honest estimate, and may press a key for a callback instead. Every announce interval the platform looks again:
 * an agent who has become available gets the call; after the longest wait the call goes to the fallback number if there is one, otherwise to the usual
 * callback request. The customer hanging up closes the entry as abandoned. The estimate is a rough figure from recent call lengths, said as "about".
 * The queue works with the instructions every provider already supports (say, collect a key, transfer), so it needs nothing new from a provider.
 */
export function createQueue(core, { settings, skills }) {
  const { db, clock, services, metrics } = core;
  const entries = db.table('wait_queue_entries');
  const transfers = db.table('agent_transfers');
  const now = () => clock.now().toISOString();
  const nowMs = () => clock.nowMs();
  const outcomes = metrics.counter('wait_queue_exits_total', 'Customers leaving the wait queue, by how', ['status']);

  const averageHandleSeconds = (businessId) => {
    const since = new Date(nowMs() - HANDLE_WINDOW_MS).toISOString();
    const rows = transfers.find((t) => t.business_id === businessId && t.status === 'completed' && t.target_kind === 'agent' && Number(t.duration_seconds) > 0 && t.offered_at >= since);
    return rows.length >= 3 ? Math.round(rows.reduce((s, t) => s + Number(t.duration_seconds), 0) / rows.length) : DEFAULT_HANDLE_SECONDS;
  };

  /** Agents that could take this call soon: active, taking transfers, on schedule, signed in (not offline), and with the needed skills when skills are required. */
  const eligibleAgents = (call) => {
    const cfg = settings.get(call.business_id);
    const need = skills.requiredFor(call);
    return services.agents.list(call.business_id).items.filter((a) => a.status === 'active' && a.acceptsTransfers && a.onSchedule && a.state !== 'OFFLINE'
      && (cfg.skillMode !== 'require' || need.every((k) => skills.ofAgent(a.id).has(k))));
  };

  const waitingInEnvironment = (businessId, environment) => entries.find((e) => e.business_id === businessId && e.environment === environment && e.status === 'waiting');
  const estimateSeconds = (businessId, position, agentCount) => {
    const handle = averageHandleSeconds(businessId);
    const waves = Math.ceil(position / Math.max(agentCount, 1));
    return Math.round((waves - 1) * handle + handle / 2);
  };

  const words = {
    ahead: (position) => (position <= 1 ? 'আপনিই পরবর্তী।' : `আপনার আগে ${numberToBanglaWords(position - 1)} জন অপেক্ষা করছেন।`),
    estimate: (seconds) => (seconds < 60 ? 'আনুমানিক অপেক্ষার সময় এক মিনিটেরও কম।' : `আনুমানিক অপেক্ষার সময় প্রায় ${numberToBanglaWords(Math.ceil(seconds / 60))} মিনিট।`),
    callback: (offer) => (offer ? ' প্রতিনিধির জন্য অপেক্ষা না করে কলব্যাক পেতে এক চাপুন।' : ''),
  };
  const lineFor = ({ first, position, seconds, offer }) => `${first ? 'আমাদের সব প্রতিনিধি এখন ব্যস্ত আছেন। অনুগ্রহ করে লাইনে থাকুন। ' : 'অনুগ্রহ করে লাইনে থাকুন। '}${words.ahead(position)} ${words.estimate(seconds)}${words.callback(offer)}`;

  /** The provider instructions of one announcement: say the line, then wait for the callback key for one announce interval. */
  function announce(call, cfg, line) {
    const said = services.voiceStudio.sayInstruction(call.snapshot, line, { voice: call.snapshot.voice });
    if (said.error) return null;
    return [{ type: 'collect_dtmf', digits: 1, validDigits: '1', timeoutSeconds: cfg.announceEverySeconds, prompt: said.instructions }];
  }

  const leave = (entry, status, reason) => {
    const stamp = now();
    const row = entries.update(entry.id, { status, outcome_reason: reason, left_at: stamp, wait_seconds: Math.max(Math.round((nowMs() - Date.parse(entry.entered_at)) / 1000), 0), updated_at: stamp });
    outcomes.inc({ status });
    return row;
  };

  const q = {
    averageHandleSeconds,

    /**
     * The customer asked for an agent and no agent can take the call now. Returns the announcement, or null when the queue should not be used
     * (switched off, the provider cannot speak, or nobody could take the call soon): the caller then follows the usual fallback at once.
     */
    begin({ call, attempt, account }) {
      const cfg = settings.get(call.business_id);
      if (!cfg.queueEnabled || account.capabilities.supportsTransfer !== true || account.capabilities.supportsTts !== true) return null;
      if (entries.findOne((e) => e.attempt_id === attempt.id)) return null;
      const eligible = eligibleAgents(call);
      if (eligible.length === 0) return null;
      const position = waitingInEnvironment(call.business_id, call.environment).length + 1;
      const seconds = Math.min(estimateSeconds(call.business_id, position, eligible.length), cfg.maxWaitSeconds);
      const instructions = announce(call, cfg, lineFor({ first: true, position, seconds, offer: cfg.offerCallbackKey }));
      if (!instructions) return null;
      const stamp = now();
      entries.insert({
        id: newId(), business_id: call.business_id, environment: call.environment, call_id: call.id, attempt_id: attempt.id, status: 'waiting', required_skills: skills.requiredFor(call), position_at_entry: position, estimated_wait_seconds: seconds,
        announcements: 1, last_announced_at: stamp, entered_at: stamp, left_at: null, wait_seconds: null, outcome_reason: null, created_at: stamp, updated_at: stamp,
      });
      return { instructions };
    },

    /**
     * A key press or silence while the customer waits. Returns { handled: false } when this attempt is not waiting, otherwise one of
     * wait (say it again), transfer (a target is ready), callback (the customer chose it) or timeout (the longest wait ran out and nobody can take it).
     */
    turn({ call, attempt, account, event }) {
      const entry = entries.findOne((e) => e.attempt_id === attempt.id && e.status === 'waiting');
      if (!entry) return { handled: false };
      const cfg = settings.get(call.business_id);
      if (event.type === 'dtmf.collected' && cfg.offerCallbackKey && String(event.digits ?? '').trim().startsWith('1')) { leave(entry, 'callback_requested', 'customer_chose_callback'); return { handled: true, action: 'callback' }; }
      const target = account.capabilities.supportsTransfer === true ? services.agents.nextTarget({ call, attemptId: attempt.id, campaign: { transfer_number: call.snapshot.transferNumber } }) : null;
      if (target?.kind === 'agent') { leave(entry, 'connected', 'agent_available'); return { handled: true, action: 'transfer', target }; }
      const waitedMs = nowMs() - Date.parse(entry.entered_at);
      if (waitedMs >= cfg.maxWaitSeconds * 1000 || eligibleAgents(call).length === 0) {
        if (target) { leave(entry, 'timed_out', 'sent_to_fallback_number'); return { handled: true, action: 'transfer', target }; }
        leave(entry, 'timed_out', waitedMs >= cfg.maxWaitSeconds * 1000 ? 'longest_wait_reached' : 'no_agent_left'); return { handled: true, action: 'timeout' };
      }
      const ahead = waitingInEnvironment(call.business_id, call.environment).filter((e) => e.entered_at < entry.entered_at || (e.entered_at === entry.entered_at && e.id < entry.id)).length;
      const position = ahead + 1;
      const seconds = Math.min(estimateSeconds(call.business_id, position, Math.max(eligibleAgents(call).length, 1)), Math.max(cfg.maxWaitSeconds - Math.round(waitedMs / 1000), 0));
      const instructions = announce(call, cfg, lineFor({ first: false, position, seconds, offer: cfg.offerCallbackKey }));
      if (!instructions) { leave(entry, 'timed_out', 'audio_unavailable'); return { handled: true, action: 'timeout' }; }
      entries.update(entry.id, { announcements: entry.announcements + 1, last_announced_at: now(), updated_at: now() });
      return { handled: true, action: 'wait', instructions };
    },

    /** The transfer ended without an agent (the customer hung up, the line was lost, or the usual fallback ran): close a waiting entry. */
    onTransferEnded({ attempt, reason }) {
      const entry = entries.findOne((e) => e.attempt_id === attempt.id && e.status === 'waiting');
      if (!entry) return null;
      return leave(entry, ['customer_hangup', 'lost_contact'].includes(reason) ? 'abandoned' : 'timed_out', reason ?? 'ended');
    },

    /** A line spoken to the agent before the customer is bridged. Only for an agent target, a provider that can do it, and when the workspace turned it on. */
    whisperFor({ call, account, route }) {
      const cfg = settings.get(call.business_id);
      if (cfg.warmTransfer !== 'when_supported' || !cfg.whisperEnabled || route?.kind !== 'agent') return null;
      let adapter; try { adapter = services.providers.adapterFor(account); } catch { return null; }
      if (!agentFeaturesOf(adapter).warmTransfer) return null;
      const order = call.order_id ? services.orders.get(call.business_id, call.order_id) : null;
      const number = order ? spokenOrderNumber(order.external_order_id) : '';
      return number ? `একজন গ্রাহকের কল আসছে। অর্ডার নম্বর ${number}।` : 'একজন গ্রাহকের কল আসছে।';
    },

    waiting(businessId) {
      return entries.find((e) => e.business_id === businessId && e.status === 'waiting').sort((a, b) => a.entered_at.localeCompare(b.entered_at))
        .map((e, i) => ({ id: e.id, callId: e.call_id, environment: e.environment, position: i + 1, waitedSeconds: Math.max(Math.round((nowMs() - Date.parse(e.entered_at)) / 1000), 0), estimatedWaitSeconds: e.estimated_wait_seconds, announcements: e.announcements, requiredSkills: e.required_skills }));
    },

    stats(businessId, sinceMs) {
      const since = new Date(sinceMs).toISOString();
      const rows = entries.find((e) => e.business_id === businessId && e.entered_at >= since);
      const left = rows.filter((e) => e.status !== 'waiting');
      const handed = rows.filter((e) => e.status === 'connected');
      const waits = left.map((e) => e.wait_seconds ?? 0);
      const count = (s) => rows.filter((e) => e.status === s).length;
      return {
        entered: rows.length, waiting: count('waiting'), handedToAgent: handed.length, callbackRequested: count('callback_requested'), abandoned: count('abandoned'), timedOut: count('timed_out'),
        averageWaitSeconds: waits.length ? Math.round(waits.reduce((s, x) => s + x, 0) / waits.length) : null, longestWaitSeconds: waits.length ? Math.max(...waits) : null,
        handedWithin30Seconds: handed.length ? Math.round((handed.filter((e) => (e.wait_seconds ?? 0) <= 30).length / handed.length) * 100) : null,
        abandonRate: rows.length ? Math.round((count('abandoned') / rows.length) * 100) : null, averageHandleSeconds: averageHandleSeconds(businessId),
      };
    },
  };
  return q;
}
