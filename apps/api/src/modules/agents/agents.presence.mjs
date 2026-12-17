import { findAgentTransition } from '../../common/platform.mjs';
import { newId } from '../../common/platform.mjs';
import { orderedId } from '../../common/ordered-id.mjs';

/**
 * Agent presence and the agent state machine (plan section 8.1). Every state change goes through the transition table in the contracts package:
 * a change that is not allowed is refused and recorded, never applied. Presence and its history are separate tables; the history is append-only.
 */
export function createAgentPresence(core) {
  const { db, clock, metrics } = core;
  const table = db.table('agent_presence');
  const history = db.table('agent_state_events');
  const now = () => clock.now().toISOString();
  const moved = metrics.counter('agent_state_transitions_total', 'Agent state transitions', ['to']);
  const refused = metrics.counter('agent_transitions_refused_total', 'Agent transitions refused by the state machine', ['from', 'trigger']);

  const presence = {
    table, history,
    forAgent: (agentId) => table.findOne((p) => p.agent_id === agentId),

    /** The presence row of an agent, created offline the first time it is needed. Runs inside a transaction. */
    ensure(agent) {
      return presence.forAgent(agent.id) ?? table.insert({
        id: newId(), business_id: agent.business_id, agent_id: agent.id, state: 'OFFLINE', state_since: now(), wrap_up_until: null, current_call_id: null, current_transfer_id: null,
        last_offered_at: null, last_connected_at: null, updated_at: now(),
      });
    },

    /**
     * Apply `trigger` to the agent. Not allowed from the current state: nothing changes and the refusal is recorded.
     * @returns {{ applied: boolean, row: any }}
     */
    move(agent, trigger, { source = 'platform', actorUserId = null, callId = null, detail = {}, patch = {} } = {}) {
      const row = presence.ensure(agent);
      const t = findAgentTransition(row.state, trigger);
      const stamp = now();
      if (!t) {
        refused.inc({ from: row.state, trigger });
        history.insert({ id: orderedId(), business_id: agent.business_id, agent_id: agent.id, from_state: row.state, to_state: row.state, trigger, source, actor_user_id: actorUserId, call_id: callId, applied: false, detail: { ...detail, refused: true }, occurred_at: stamp });
        return { applied: false, row };
      }
      const idle = t.to === 'AVAILABLE' || t.to === 'OFFLINE';
      const next = table.update(row.id, { state: t.to, state_since: stamp, updated_at: stamp, ...(idle ? { wrap_up_until: null, current_call_id: null, current_transfer_id: null } : {}), ...patch });
      moved.inc({ to: t.to });
      history.insert({ id: orderedId(), business_id: agent.business_id, agent_id: agent.id, from_state: row.state, to_state: t.to, trigger, source, actor_user_id: actorUserId, call_id: callId, applied: true, detail, occurred_at: stamp });
      return { applied: true, row: next };
    },

    recent: (agentId, limit = 50) => history.find((e) => e.agent_id === agentId).sort((a, b) => b.occurred_at.localeCompare(a.occurred_at) || b.id.localeCompare(a.id)).slice(0, limit),
  };
  return presence;
}
