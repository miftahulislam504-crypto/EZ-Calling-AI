import { IMPLICIT_OUTCOMES, NODE_TYPES, WORKFLOW_LIMITS, handlesOf } from './catalog.mjs';
import { collectFields, evaluateRule } from './conditions.mjs';
import { edgeTarget } from './definition.mjs';

/**
 * The interpreter walks the graph. It never performs I/O itself: everything that touches the outside world goes through `effects`.
 * Real runs, the simulator and the path explorer all use this one function, so a passing simulation describes the real behaviour.
 *
 * effects (all may be async):
 *   resolve(fields, state)            -> { [field]: value }
 *   decide?({ kind, node, options }) -> forced option (used by the path explorer)
 *   computeWait(config, nowMs, state) -> absolute millisecond time to resume at
 *   placeCall(node, state)            -> { status: 'placed' } | { status: 'blocked', reason }
 *   sendMessage(node, state)          -> { handle: 'sent' | 'failed' | 'blocked', detail? }
 *   updateOrder(node, state)          -> { handle: 'done' | 'failed', detail? }
 *   perform(node, state)              -> { detail? }   (update_external, create_ticket, schedule_callback, notify_staff)
 *
 * Inputs while waiting: timer | call_answered | call_ended{result} | dtmf{digits} | dtmf_timeout | ai_result{result} | transfer_connected | transfer_failed
 */

export const initialState = () => ({
  nodeId: null, mode: 'outer', waiting: null, retries: {}, dtmfRepeats: {}, stepCount: 0, calls: 0, lastCallResult: null, lastKey: null, callNodeId: null, after: null, outcome: null,
});

/** @param {{ definition: any, state: any, input?: any, effects: any, nowMs: number }} args */
export async function advance({ definition, state, input = null, effects, nowMs }) {
  const nodes = new Map(definition.nodes.map((n) => [n.id, n]));
  const s = structuredClone(state);
  const trace = [];
  const plan = [];
  const limit = Math.min(definition.settings?.maxSteps ?? WORKFLOW_LIMITS.maxSteps, WORKFLOW_LIMITS.maxSteps);
  const result = { status: /** @type {string | null} */ (null), waitUntilMs: null, error: null, ignored: false };

  const note = (node, status, handle, detail) => trace.push({ nodeId: node.id, type: node.type, status, handle: handle ?? null, detail: detail ?? null, atMs: nowMs });
  const fail = (node, code, detail) => { if (node) note(node, 'failed', null, { error: code, ...(detail ?? {}) }); result.status = 'failed'; result.error = code; s.waiting = null; };
  const finish = (outcome, node) => { s.outcome = outcome; s.waiting = null; s.mode = 'outer'; result.status = 'completed'; if (node) note(node, 'completed', null, { outcome }); };

  /** Leave through a handle. An exit with no connection ends the workflow with the handle's implicit outcome. */
  const leave = (node, handle) => {
    const to = edgeTarget(definition, node.id, handle);
    if (to) { s.nodeId = to; return; }
    const spec = handlesOf(node, s.mode).find((h) => h.id === handle);
    const outcome = spec?.implicit ?? IMPLICIT_OUTCOMES[handle] ?? 'completed';
    if (s.mode === 'call') {
      plan.push({ type: 'say', system: handle === 'failed' && node.type === 'agent_transfer' ? 'transfer_failed' : 'goodbye' }, { type: 'hangup' });
      s.waiting = { kind: 'call_end', nodeId: node.id }; s.after = { to: null, outcome }; result.status = 'in_call';
    } else finish(outcome, null);
  };

  // ---- resume from the input the workflow was waiting for
  if (s.waiting) {
    const w = s.waiting; const node = nodes.get(w.nodeId);
    if (!input) { result.status = w.kind === 'timer' ? 'waiting' : w.kind === 'call' ? 'calling' : 'in_call'; result.waitUntilMs = w.untilMs ?? null; result.ignored = true; return { state: s, trace, plan, ...result }; }
    const place = nodes.get(s.callNodeId);
    if (input.type === 'call_ended' && ['dtmf', 'transfer', 'ai'].includes(w.kind)) {
      s.waiting = null; s.mode = 'outer'; note(node, 'resumed', 'dropped', { reason: 'customer hung up' }); leave(place, 'dropped');
    } else if (w.kind === 'timer' && input.type === 'timer') {
      if (nowMs < w.untilMs) { result.status = 'waiting'; result.waitUntilMs = w.untilMs; result.ignored = true; return { state: s, trace, plan, ...result }; }
      s.waiting = null; note(node, 'resumed', w.then === 'retry' ? 'again' : 'next', null);
      if (w.then === 'retry') s.nodeId = node.config.target; else leave(node, 'next');
    } else if (w.kind === 'call' && input.type === 'call_answered') {
      s.waiting = null; s.mode = 'call'; note(node, 'resumed', 'answered', null); leave(node, 'answered');
    } else if (w.kind === 'call' && input.type === 'call_ended') {
      s.waiting = null; s.lastCallResult = input.result; note(node, 'resumed', input.result, null); leave(node, ['no_answer', 'busy', 'failed', 'blocked', 'dropped'].includes(input.result) ? input.result : 'failed');
    } else if (w.kind === 'dtmf' && (input.type === 'dtmf' || input.type === 'dtmf_timeout')) {
      const digit = input.type === 'dtmf' ? String(input.digits ?? '').charAt(0) : '';
      const keys = (node.config.keys ?? []).map((k) => k.digit);
      if (digit && keys.includes(digit)) { s.waiting = null; s.lastKey = digit; note(node, 'resumed', `key_${digit}`, { key: digit }); leave(node, `key_${digit}`); }
      else {
        const used = s.dtmfRepeats[node.id] ?? 0;
        if (used < (node.config.maxRepeats ?? 1)) {
          s.dtmfRepeats[node.id] = used + 1;
          plan.push({ type: 'say', system: digit ? 'invalid_input' : 'no_input' }, { type: 'collect', node: node.id, prompt: node.config.prompt, ...(node.config.translations ? { translations: node.config.translations } : {}), keys, timeoutSeconds: node.config.timeoutSeconds ?? 8 });
          note(node, 'resumed', 'repeat', { reason: digit ? 'wrong key' : 'no key', pressed: digit || null }); result.status = 'in_call'; return { state: s, trace, plan, ...result };
        }
        s.waiting = null; note(node, 'resumed', 'no_valid_input', { pressed: digit || null }); leave(node, 'no_valid_input');
      }
    } else if (w.kind === 'ai' && input.type === 'ai_result') {
      // completed | handoff | no_response | unavailable. "Not available" and "no response" fall back when their exit is not connected.
      s.waiting = null;
      const r = ['completed', 'handoff', 'no_response', 'unavailable'].includes(input.result) ? input.result : 'unavailable';
      const handle = r === 'unavailable' && !edgeTarget(definition, node.id, 'unavailable') ? 'handoff' : r;
      note(node, 'resumed', handle, { result: r, turns: input.turns ?? null });
      leave(node, handle);
    } else if (w.kind === 'transfer' && input.type === 'transfer_connected') {
      note(node, 'resumed', 'connected', null);
      s.waiting = { kind: 'call_end', nodeId: node.id }; s.after = { to: edgeTarget(definition, node.id, 'connected'), outcome: 'agent_transferred' }; result.status = 'in_call';
      return { state: s, trace, plan, ...result };
    } else if (w.kind === 'transfer' && input.type === 'transfer_failed') {
      s.waiting = null; note(node, 'resumed', 'failed', null); leave(node, 'failed');
    } else if (w.kind === 'call_end' && input.type === 'call_ended') {
      s.waiting = null; s.mode = 'outer';
      const after = s.after ?? { to: null, outcome: 'completed' }; s.after = null;
      note(nodes.get(w.nodeId), 'resumed', 'after_call', { result: input.result ?? 'completed' });
      if (after.to) s.nodeId = after.to; else finish(after.outcome, null);
    } else { result.status = w.kind === 'timer' ? 'waiting' : w.kind === 'call' ? 'calling' : 'in_call'; result.waitUntilMs = w.untilMs ?? null; result.ignored = true; return { state: s, trace, plan, ...result }; }
  } else if (!s.nodeId) {
    const trigger = definition.nodes.find((n) => n.type === 'trigger');
    s.nodeId = trigger.id;
  }

  // ---- run until something has to wait
  while (!result.status) {
    if (!s.nodeId) { finish('completed', null); break; }
    const node = nodes.get(s.nodeId);
    if (!node) { fail(null, 'missing_node', { nodeId: s.nodeId }); break; }
    if (s.stepCount >= limit) { fail(node, 'step_limit', { limit }); break; }
    s.stepCount += 1;
    const c = node.config ?? {};
    try {
      switch (node.type) {
        case 'trigger': note(node, 'completed', 'next', null); leave(node, 'next'); break;
        case 'condition': {
          const fields = [...collectFields(c.rule)];
          const values = await effects.resolve(fields, s);
          const forced = effects.decide ? await effects.decide({ kind: 'condition', node, options: ['true', 'false'] }) : null;
          const yes = forced ? forced === 'true' : evaluateRule(c.rule, values);
          note(node, 'completed', yes ? 'true' : 'false', { values: Object.fromEntries(fields.map((f) => [f, values[f] ?? null])) });
          leave(node, yes ? 'true' : 'false'); break;
        }
        case 'wait': {
          const until = await effects.computeWait(c, nowMs, s);
          if (until - nowMs > (WORKFLOW_LIMITS.maxWaitDays + 1) * 86_400_000) { fail(node, 'wait_too_long'); break; }
          if (until <= nowMs) { note(node, 'completed', 'next', { waited: false }); leave(node, 'next'); break; }
          s.waiting = { kind: 'timer', nodeId: node.id, untilMs: until, then: 'next' }; note(node, 'waiting', null, { until: new Date(until).toISOString() });
          result.status = 'waiting'; result.waitUntilMs = until; break;
        }
        case 'place_call': {
          s.calls += 1; s.callNodeId = node.id; s.dtmfRepeats = {};
          const placed = await effects.placeCall(node, s);
          if (placed.status === 'blocked') { s.lastCallResult = 'blocked'; note(node, 'completed', 'blocked', { reason: placed.reason ?? null }); leave(node, 'blocked'); break; }
          s.waiting = { kind: 'call', nodeId: node.id }; note(node, 'waiting', null, placed.detail ?? { dialing: true }); result.status = 'calling'; break;
        }
        case 'voice_prompt': plan.push({ type: 'say', node: node.id, text: c.text, ...(c.translations ? { translations: c.translations } : {}) }); note(node, 'completed', 'next', null); leave(node, 'next'); break;
        case 'dtmf_input': {
          const keys = (c.keys ?? []).map((k) => k.digit);
          plan.push({ type: 'collect', node: node.id, prompt: c.prompt, ...(c.translations ? { translations: c.translations } : {}), keys, timeoutSeconds: c.timeoutSeconds ?? 8 });
          s.waiting = { kind: 'dtmf', nodeId: node.id }; note(node, 'waiting', null, { keys }); result.status = 'in_call'; break;
        }
        case 'ai_conversation':
          plan.push({ type: 'converse', node: node.id, goal: c.goal ?? 'order_support', maxTurns: c.maxTurns ?? 8, maxSeconds: c.maxSeconds ?? 180 });
          s.waiting = { kind: 'ai', nodeId: node.id }; note(node, 'waiting', null, { goal: c.goal ?? 'order_support' }); result.status = 'in_call'; break;
        case 'agent_transfer':
          if (c.announce) plan.push({ type: 'say', node: node.id, text: c.announce, ...(c.translations ? { translations: c.translations } : {}) });
          plan.push({ type: 'transfer', node: node.id, number: c.transferNumber || null });
          s.waiting = { kind: 'transfer', nodeId: node.id }; note(node, 'waiting', null, null); result.status = 'in_call'; break;
        case 'end_call':
          if (c.goodbye) plan.push({ type: 'say', node: node.id, text: c.goodbye, ...(c.translations ? { translations: c.translations } : {}) });
          plan.push({ type: 'hangup' });
          s.waiting = { kind: 'call_end', nodeId: node.id }; s.after = { to: edgeTarget(definition, node.id, 'next'), outcome: 'completed' }; note(node, 'completed', 'next', null); result.status = 'in_call'; break;
        case 'retry': {
          const used = s.retries[node.id] ?? 0;
          if (used >= c.maxRetries) { note(node, 'completed', 'exhausted', { used }); leave(node, 'exhausted'); break; }
          s.retries[node.id] = used + 1;
          const gap = (s.lastCallResult === 'busy' ? (c.busyGapMinutes ?? c.gapMinutes) : c.gapMinutes) ?? 30;
          const until = nowMs + gap * 60_000;
          s.waiting = { kind: 'timer', nodeId: node.id, untilMs: until, then: 'retry' }; note(node, 'waiting', null, { retry: used + 1, of: c.maxRetries, until: new Date(until).toISOString(), reason: s.lastCallResult });
          result.status = 'waiting'; result.waitUntilMs = until; break;
        }
        case 'send_message': { const r = await effects.sendMessage(node, s); note(node, 'completed', r.handle, r.detail ?? null); leave(node, r.handle); break; }
        case 'update_order': { const r = await effects.updateOrder(node, s); note(node, 'completed', r.handle, r.detail ?? null); leave(node, r.handle); break; }
        case 'update_external': case 'update_customer': case 'create_ticket': case 'schedule_callback': case 'notify_staff': {
          const r = await effects.perform(node, s); note(node, 'completed', 'next', r?.detail ?? null); leave(node, 'next'); break;
        }
        case 'end': finish(c.outcome, node); break;
        default: fail(node, NODE_TYPES[node.type] ? 'not_available' : 'unknown_node');
      }
    } catch (error) { fail(node, 'effect_error', { message: String(error?.message ?? error).slice(0, 300) }); }
  }
  return { state: s, trace, plan, ...result };
}
