import { AppError, SKILL_LEVELS, SKILL_LIMITS, newId } from '../../common/platform.mjs';

/**
 * Skills and skill-based routing (plan 4.8). A skill is a named ability (a language, a topic). Agents hold skills at a level from 1 to 5.
 * `orderCandidates` is called by the transfer routing with the agents that are available right now: with skill mode `require` only agents that have every
 * needed skill stay; with `prefer` they come first and everyone else after them. Skills are never deleted, only archived, so history keeps its meaning.
 */
export function createSkills(core, { settings }) {
  const { db, clock, services } = core;
  const catalog = db.table('contact_skills');
  const held = db.table('agent_skills');
  const now = () => clock.now().toISOString();
  const fail = (path, message) => new AppError('VALIDATION_FAILED', undefined, { details: [{ path, message }] });
  const byKey = (businessId, key) => catalog.findOne((s) => s.business_id === businessId && s.key === key);

  const publicSkill = (s, counts = {}) => ({ id: s.id, key: s.key, label: s.label, description: s.description, archived: Boolean(s.archived_at), agentCount: counts[s.id] ?? 0, createdAt: s.created_at });

  const skills = {
    list(businessId) {
      const rows = catalog.find((s) => s.business_id === businessId).sort((a, b) => a.label.localeCompare(b.label));
      const mine = held.find((h) => h.business_id === businessId);
      const counts = {}; for (const h of mine) counts[h.skill_id] = (counts[h.skill_id] ?? 0) + 1;
      const agents = services.agents.list(businessId).items.filter((a) => a.status === 'active');
      const byAgent = new Map();
      for (const h of mine) { const s = catalog.get(h.skill_id); if (!s) continue; byAgent.set(h.agent_id, [...(byAgent.get(h.agent_id) ?? []), { key: s.key, label: s.label, level: h.level, archived: Boolean(s.archived_at) }]); }
      return { items: rows.map((s) => publicSkill(s, counts)), agents: agents.map((a) => ({ agentId: a.id, name: a.name, state: a.state, skills: (byAgent.get(a.id) ?? []).sort((x, y) => x.key.localeCompare(y.key)) })), limits: { ...SKILL_LIMITS, levels: SKILL_LEVELS } };
    },

    async create({ businessId, actorUser, key, label, description }) {
      return db.transaction(async () => {
        if (catalog.count((s) => s.business_id === businessId) >= SKILL_LIMITS.maxSkills) throw fail('key', `A workspace can have at most ${SKILL_LIMITS.maxSkills} skills`);
        if (byKey(businessId, key)) throw new AppError('CONFLICT', 'A skill with this key already exists');
        const stamp = now();
        const row = catalog.insert({ id: newId(), business_id: businessId, key, label, description: description ?? null, archived_at: null, created_by: actorUser.id, created_at: stamp, updated_at: stamp });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'contact_skill.created', targetType: 'contact_skill', targetId: row.id, metadata: { key } });
        return publicSkill(row);
      });
    },

    async update({ businessId, actorUser, id, patch }) {
      return db.transaction(async () => {
        const row = catalog.get(id);
        if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Skill not found');
        const next = { updated_at: now() };
        if (patch.label !== undefined) next.label = patch.label;
        if (patch.description !== undefined) next.description = patch.description || null;
        if (patch.archived !== undefined) next.archived_at = patch.archived ? (row.archived_at ?? now()) : null;
        const updated = catalog.update(id, next);
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'contact_skill.updated', targetType: 'contact_skill', targetId: id, metadata: { fields: Object.keys(patch) } });
        return publicSkill(updated);
      });
    },

    /** Replace the skills of one agent. */
    async setForAgent({ businessId, actorUser, agentId, skills: wanted }) {
      return db.transaction(async () => {
        const agent = services.agents.getRow(businessId, agentId);
        if (!agent) throw new AppError('NOT_FOUND', 'Agent not found');
        if (wanted.length > SKILL_LIMITS.maxPerAgent) throw fail('skills', `An agent can hold at most ${SKILL_LIMITS.maxPerAgent} skills`);
        const seen = new Set(); const rows = [];
        for (const [i, w] of wanted.entries()) {
          const skill = byKey(businessId, w.key);
          if (!skill || skill.archived_at) throw fail(`skills.${i}.key`, `"${w.key}" is not an active skill`);
          if (seen.has(skill.id)) throw fail(`skills.${i}.key`, 'is listed twice'); seen.add(skill.id);
          if (!Number.isInteger(w.level) || w.level < SKILL_LEVELS.min || w.level > SKILL_LEVELS.max) throw fail(`skills.${i}.level`, `must be from ${SKILL_LEVELS.min} to ${SKILL_LEVELS.max}`);
          rows.push({ skill, level: w.level });
        }
        const stamp = now();
        for (const h of held.find((x) => x.agent_id === agentId)) if (!seen.has(h.skill_id)) held.delete(h.id);
        for (const { skill, level } of rows) {
          const current = held.findOne((x) => x.agent_id === agentId && x.skill_id === skill.id);
          if (current) { if (current.level !== level) held.update(current.id, { level, updated_at: stamp }); } else held.insert({ id: newId(), business_id: businessId, agent_id: agentId, skill_id: skill.id, level, created_at: stamp, updated_at: stamp });
        }
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'agent.skills_set', targetType: 'agent', targetId: agentId, metadata: { skills: rows.map((r) => `${r.skill.key}:${r.level}`) } });
        return { agentId, skills: rows.map((r) => ({ key: r.skill.key, label: r.skill.label, level: r.level })) };
      });
    },

    ofAgent(agentId) {
      const out = new Map();
      for (const h of held.find((x) => x.agent_id === agentId)) { const s = catalog.get(h.skill_id); if (s && !s.archived_at) out.set(s.key, h.level); }
      return out;
    },

    /** Skills this call needs: the workspace defaults, plus a language skill (lang_en for a customer who speaks English) when such a skill exists. */
    requiredFor(call) {
      const cfg = settings.get(call.business_id);
      if (cfg.skillMode === 'off') return [];
      const keys = new Set(cfg.defaultSkills.filter((k) => byKey(call.business_id, k) && !byKey(call.business_id, k).archived_at));
      const order = call.order_id ? services.orders.get(call.business_id, call.order_id) : null;
      const customer = call.customer_id ? services.customers.get(call.business_id, call.customer_id) : null;
      const language = String(customer?.language ?? order?.customer_language ?? 'bn').toLowerCase().split(/[-_]/)[0];
      const langKey = `lang_${language}`;
      if (language !== 'bn' && byKey(call.business_id, langKey) && !byKey(call.business_id, langKey).archived_at) keys.add(langKey);
      return [...keys];
    },

    /** Reorder or filter the agents offered a transfer. `candidates` items look like { a: agentRow, p: presenceRow, today: number }. */
    orderCandidates(call, candidates) {
      const cfg = settings.get(call.business_id);
      if (cfg.skillMode === 'off' || candidates.length === 0) return candidates;
      const need = skills.requiredFor(call);
      if (need.length === 0) return candidates;
      const scored = candidates.map((c) => { const has = skills.ofAgent(c.a.id); return { c, ok: need.every((k) => has.has(k)), level: need.reduce((s, k) => s + (has.get(k) ?? 0), 0) }; });
      if (cfg.skillMode === 'require') return scored.filter((x) => x.ok).map((x) => x.c);
      return [...scored.filter((x) => x.ok), ...scored.filter((x) => !x.ok)].map((x) => x.c);
    },
  };
  return skills;
}
