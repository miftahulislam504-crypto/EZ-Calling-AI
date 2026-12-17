import { AppError, newId } from '../../common/platform.mjs';
import { AI_DEFAULTS, mergeConfig } from './ai.config.mjs';

const GATE_MAX_AGE_DAYS = 30;

/**
 * The AI agent profile of a workspace and environment (plan section 5, release 2.3). There is one profile per environment. Its configuration is
 * versioned: every change is a new immutable version, and a conversation keeps the version it started with.
 *
 * Switching the agent on for live calls is gated (plan decisions 5 and 10; Phase 6 exit criteria):
 *   1. the owner confirms that callers are told the call is automated and that transcript retention is set;
 *   2. the evaluation of this exact configuration version passed the release gate, within the last 30 days;
 *   3. the language model is not the sandbox one (a rule-based stand-in must never speak to a real customer).
 */
export function createAiAgentService(core, { adapters }) {
  const { db, clock, services, metrics } = core;
  const agents = db.table('ai_agents'); const versions = db.table('ai_agent_versions'); const evaluations = db.table('ai_evaluations');
  const now = () => clock.now().toISOString();
  const switched = metrics.counter('ai_agent_switches_total', 'AI agent switched on or off', ['environment', 'state']);

  const toPublic = (a) => ({
    id: a.id, environment: a.environment, name: a.name, enabled: a.enabled, configVersion: a.config_version, config: a.config, gateEvaluationId: a.gate_evaluation_id,
    enabledAt: a.enabled_at, disabledReason: a.disabled_reason, updatedAt: a.updated_at,
    adapters: { llm: adapters.llm.key, stt: adapters.stt.key, tts: adapters.tts.key, sandbox: Boolean(adapters.llm.sandbox) },
  });

  const service = {
    toPublic,
    /** Create the disabled default profile the first time it is needed. Runs inside the caller's transaction when there is one. */
    ensure(businessId, environment, actorUserId = null) {
      const found = agents.findOne((a) => a.business_id === businessId && a.environment === environment);
      if (found) return found;
      const stamp = now();
      const row = agents.insert({ id: newId(), business_id: businessId, environment, name: 'AI assistant', enabled: false, config_version: 1, config: structuredClone(AI_DEFAULTS), gate_evaluation_id: null, enabled_by: null, enabled_at: null, disabled_reason: 'not_enabled_yet', created_by: actorUserId, created_at: stamp, updated_at: stamp });
      versions.insert({ id: newId(), business_id: businessId, agent_id: row.id, version: 1, config: structuredClone(AI_DEFAULTS), note: 'Default configuration', created_by: actorUserId, created_at: stamp });
      return row;
    },
    /** The profile row, created on first use. For read routes that need the configuration. */
    ensureView: (businessId, environment) => db.transaction(async () => service.ensure(businessId, environment)),
    find: (businessId, environment) => agents.findOne((a) => a.business_id === businessId && a.environment === environment) ?? null,
    get: (id) => agents.get(id) ?? null,
    version(agentId, version) { return versions.findOne((v) => v.agent_id === agentId && v.version === version) ?? null; },
    versions: (businessId, environment) => { const a = service.find(businessId, environment); return a ? versions.find((v) => v.agent_id === a.id).sort((x, y) => y.version - x.version).map((v) => ({ version: v.version, note: v.note, createdAt: v.created_at, createdBy: v.created_by })) : []; },

    async view({ businessId, environment }) {
      return db.transaction(async () => {
        const a = service.ensure(businessId, environment);
        return { agent: toPublic(a), gate: service.gateStatus(a) };
      });
    },

    /** A new version. Changing a live agent switches it off: the new settings were not evaluated yet. */
    async update({ businessId, environment, actorUser, patch, note = null }) {
      return db.transaction(async () => {
        const a = service.ensure(businessId, environment, actorUser.id);
        const config = mergeConfig(a.config, patch);
        if (JSON.stringify(config) === JSON.stringify(a.config)) throw new AppError('CONFLICT', 'Nothing changed');
        const stamp = now(); const version = a.config_version + 1;
        versions.insert({ id: newId(), business_id: businessId, agent_id: a.id, version, config, note: note ? String(note).slice(0, 200) : null, created_by: actorUser.id, created_at: stamp });
        const switchedOff = a.enabled && environment === 'live';
        const next = agents.update(a.id, { config, config_version: version, updated_at: stamp, ...(switchedOff ? { enabled: false, disabled_reason: 'config_changed', enabled_at: null } : {}) });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'ai.agent.updated', targetType: 'ai_agent', targetId: a.id, metadata: { environment, version, switchedOff, groups: Object.keys(patch) } });
        return { agent: toPublic(next), gate: service.gateStatus(next), switchedOff };
      });
    },

    /** Where the release gate stands for the current configuration version. */
    gateStatus(agent) {
      const latest = evaluations.find((e) => e.agent_id === agent.id).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.agent_version - a.agent_version)[0] ?? null;
      const ageDays = latest ? (clock.nowMs() - Date.parse(latest.created_at)) / 86_400_000 : null;
      const current = Boolean(latest) && latest.agent_version === agent.config_version && latest.adapter_key === adapters.llm.key;
      return { required: agent.environment === 'live', evaluationId: latest?.id ?? null, passed: Boolean(latest?.passed), forThisVersion: current, ageDays: ageDays === null ? null : Math.round(ageDays * 10) / 10, fresh: ageDays !== null && ageDays <= GATE_MAX_AGE_DAYS, ok: Boolean(latest?.passed) && current && ageDays !== null && ageDays <= GATE_MAX_AGE_DAYS };
    },

    /** @param {{ businessId: string, environment: string, actorUser: { id: string }, acknowledge?: { disclosure?: boolean, retention?: boolean } }} input */
    async enable({ businessId, environment, actorUser, acknowledge = {} }) {
      return db.transaction(async () => {
        const a = service.ensure(businessId, environment, actorUser.id);
        if (environment === 'live') {
          services.billing.assertFeature(businessId, 'ai_agent');
          services.billing.assertLiveAllowed(businessId, 'the live AI assistant');
          const problems = [];
          if (!acknowledge.disclosure) problems.push({ path: 'acknowledge.disclosure', message: 'Confirm that callers are told the call is automated and by which business' });
          if (!acknowledge.retention) problems.push({ path: 'acknowledge.retention', message: 'Confirm that the transcript and summary retention periods are set' });
          if (problems.length) throw new AppError('VALIDATION_FAILED', undefined, { details: problems });
          if (adapters.llm.sandbox) throw new AppError('CONFLICT', 'The language model in use is the sandbox one. Connect a real language model before the assistant speaks to customers.', { details: [{ path: 'adapter', message: 'sandbox adapter in live environment' }] });
          const gate = service.gateStatus(a);
          if (!gate.ok) throw new AppError('CONFLICT', gate.evaluationId ? 'The latest evaluation did not pass for this configuration, or it is older than 30 days. Run the evaluation again.' : 'Run the evaluation first. The assistant may only be switched on for live calls after it passes.', { details: [{ path: 'gate', message: JSON.stringify(gate) }] });
        }
        const stamp = now();
        const gate = service.gateStatus(a);
        const next = agents.update(a.id, { enabled: true, enabled_by: actorUser.id, enabled_at: stamp, disabled_reason: null, gate_evaluation_id: gate.evaluationId, updated_at: stamp });
        switched.inc({ environment, state: 'on' });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'ai.agent.enabled', targetType: 'ai_agent', targetId: a.id, metadata: { environment, version: a.config_version, evaluationId: gate.evaluationId } });
        return { agent: toPublic(next), gate: service.gateStatus(next) };
      });
    },

    async disable({ businessId, environment, actorUser, reason = 'switched_off' }) {
      return db.transaction(async () => {
        const a = service.find(businessId, environment);
        if (!a) throw new AppError('NOT_FOUND', 'The assistant has not been set up yet');
        const next = agents.update(a.id, { enabled: false, disabled_reason: String(reason).slice(0, 80), updated_at: now() });
        switched.inc({ environment, state: 'off' });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'ai.agent.disabled', targetType: 'ai_agent', targetId: a.id, metadata: { environment, reason } });
        return { agent: toPublic(next), gate: service.gateStatus(next) };
      });
    },
  };
  return service;
}
