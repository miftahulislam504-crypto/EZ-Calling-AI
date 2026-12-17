import { AppError, DISPOSITION_CATEGORIES, ENVIRONMENTS, QUALITY_STATUSES, SCREEN_POP_FIELDS, SKILL_MODES, WARM_TRANSFER_MODES, agentFeaturesOf, v } from '../../common/platform.mjs';

export function contactCenterRoutes({ services, clock }) {
  const cc = () => services.contactCenter;
  const key = v.string({ min: 2, max: 30, pattern: /^[a-z][a-z0-9_]*$/, patternMessage: 'must start with a letter and use lowercase letters, digits and underscores' });
  const env = v.oneOf(ENVIRONMENTS);
  const text = (max) => v.string({ min: 1, max });
  const level = v.integer({ min: 1, max: 5 });
  const criterion = v.object({ key, label: v.string({ min: 2, max: 80 }), weight: v.optional(v.integer({ min: 1, max: 5 })) });
  const myAgent = (businessId, userId) => {
    const agent = services.agents.forUser(businessId, userId);
    if (!agent) throw new AppError('NOT_FOUND', 'No agent profile is linked to your account. Ask a supervisor to link one');
    return agent;
  };
  const hours = v.optional(v.integer({ min: 1, max: 720 }));
  const sinceMs = (h) => clock.nowMs() - (h ?? 24) * 3600_000;

  return [
    // ---- settings
    {
      method: 'GET', path: '/businesses/:businessId/contact-center/settings', summary: 'Contact center settings: queue, skill routing, warm transfer, after-call work, softphone, screen-pop and scorecard', tags: ['Contact center'], permission: 'contactcenter.read',
      async handler({ tenant }) {
        const providers = services.providers.list(tenant.businessId).filter((a) => a.status === 'active').map((a) => {
          let features = { warmTransfer: false, softphone: false };
          try { features = agentFeaturesOf(services.providers.adapterFor(services.providers.getById(a.id))); } catch { /* adapter not installed */ }
          return { id: a.id, label: a.label, environment: a.environment, ...features };
        });
        return { body: { settings: cc().settings.get(tenant.businessId), defaults: cc().settings.defaults(), options: { skillModes: SKILL_MODES, warmTransferModes: WARM_TRANSFER_MODES, screenPopFields: SCREEN_POP_FIELDS }, providers } };
      },
    },
    {
      method: 'PATCH', path: '/businesses/:businessId/contact-center/settings', summary: 'Change contact center settings', tags: ['Contact center'], permission: 'contactcenter.manage',
      body: v.object({
        queueEnabled: v.optional(v.boolean()), maxWaitSeconds: v.optional(v.integer({ min: 1, max: 100_000 })), announceEverySeconds: v.optional(v.integer({ min: 1, max: 100_000 })), offerCallbackKey: v.optional(v.boolean()),
        skillMode: v.optional(v.oneOf(SKILL_MODES)), defaultSkills: v.optional(v.array(key, { max: 20 })), warmTransfer: v.optional(v.oneOf(WARM_TRANSFER_MODES)), whisperEnabled: v.optional(v.boolean()),
        requireDisposition: v.optional(v.boolean()), softphoneEnabled: v.optional(v.boolean()), screenPopFields: v.optional(v.array(v.oneOf(SCREEN_POP_FIELDS), { max: 5 })), scorecard: v.optional(v.array(criterion, { min: 1, max: 12 })),
      }),
      async handler({ auth, tenant, body }) { return { body: { settings: await cc().settings.update({ businessId: tenant.businessId, actorUser: auth.user, patch: body }) } }; },
    },

    // ---- skills
    {
      method: 'GET', path: '/businesses/:businessId/contact-center/skills', summary: 'Skills, and which agent holds which skill at what level', tags: ['Contact center'], permission: 'contactcenter.read',
      async handler({ tenant }) { return { body: cc().skills.list(tenant.businessId) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/contact-center/skills', summary: 'Add a skill', tags: ['Contact center'], permission: 'contactcenter.manage',
      body: v.object({ key, label: v.string({ min: 2, max: 60 }), description: v.optional(v.string({ max: 200 })) }),
      async handler({ auth, tenant, body }) { return { status: 201, body: { skill: await cc().skills.create({ businessId: tenant.businessId, actorUser: auth.user, ...body }) } }; },
    },
    {
      method: 'PATCH', path: '/businesses/:businessId/contact-center/skills/:skillId', summary: 'Rename, describe, archive or restore a skill', tags: ['Contact center'], permission: 'contactcenter.manage',
      body: v.object({ label: v.optional(v.string({ min: 2, max: 60 })), description: v.optional(v.string({ max: 200 })), archived: v.optional(v.boolean()) }),
      async handler({ auth, tenant, params, body }) { return { body: { skill: await cc().skills.update({ businessId: tenant.businessId, actorUser: auth.user, id: params.skillId, patch: body }) } }; },
    },
    {
      method: 'PUT', path: '/businesses/:businessId/agents/:agentId/skills', summary: 'Set the skills of an agent (replaces the list)', tags: ['Contact center'], permission: 'contactcenter.manage',
      body: v.object({ skills: v.array(v.object({ key, level }), { max: 12 }) }),
      async handler({ auth, tenant, params, body }) { return { body: await cc().skills.setForAgent({ businessId: tenant.businessId, actorUser: auth.user, agentId: params.agentId, skills: body.skills }) }; },
    },

    // ---- disposition codes
    {
      method: 'GET', path: '/businesses/:businessId/contact-center/dispositions', summary: 'Disposition codes, active and turned off', tags: ['Contact center'], permission: 'contactcenter.read',
      async handler({ tenant }) { return { body: await cc().dispositions.listCodes(tenant.businessId) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/contact-center/dispositions', summary: 'Add a disposition code', tags: ['Contact center'], permission: 'contactcenter.manage',
      body: v.object({ code: key, label: v.string({ min: 2, max: 80 }), category: v.oneOf(DISPOSITION_CATEGORIES), requiresNote: v.optional(v.boolean()) }),
      async handler({ auth, tenant, body }) { return { status: 201, body: { code: await cc().dispositions.createCode({ businessId: tenant.businessId, actorUser: auth.user, ...body }) } }; },
    },
    {
      method: 'PATCH', path: '/businesses/:businessId/contact-center/dispositions/:codeId', summary: 'Change or turn off a disposition code (codes are never deleted)', tags: ['Contact center'], permission: 'contactcenter.manage',
      body: v.object({ label: v.optional(v.string({ min: 2, max: 80 })), category: v.optional(v.oneOf(DISPOSITION_CATEGORIES)), requiresNote: v.optional(v.boolean()), active: v.optional(v.boolean()), sortOrder: v.optional(v.integer({ min: 0, max: 10_000 })) }),
      async handler({ auth, tenant, params, body }) { return { body: { code: await cc().dispositions.updateCode({ businessId: tenant.businessId, actorUser: auth.user, id: params.codeId, patch: body }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/contact-center/calls/:callId/disposition', summary: 'Supervisor: record or correct how a call ended', tags: ['Contact center'], permission: 'contactcenter.manage',
      body: v.object({ code: key, note: v.optional(text(1000)), followUpAt: v.optional(v.datetime()) }),
      async handler({ auth, tenant, params, body }) { return { body: { disposition: await cc().dispositions.record({ businessId: tenant.businessId, actorUser: auth.user, callId: params.callId, agentId: null, ...body }) } }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/contact-center/calls/:callId/context', summary: 'Supervisor: the screen-pop of a call', tags: ['Contact center'], permission: 'contactcenter.read',
      async handler({ tenant, params }) { return { body: cc().console.screenPop({ businessId: tenant.businessId, callId: params.callId, agentId: null }) }; },
    },

    // ---- the signed-in agent
    {
      method: 'GET', path: '/businesses/:businessId/agents/me/dispositions', summary: 'The disposition codes I can choose from', tags: ['Contact center'], permission: 'agents.work',
      async handler({ tenant }) { return { body: await cc().dispositions.listCodes(tenant.businessId, { activeOnly: true }) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/agents/me/calls/:callId/context', summary: 'Screen-pop: the customer context of a call offered to me', tags: ['Contact center'], permission: 'agents.work',
      async handler({ auth, tenant, params }) { const agent = myAgent(tenant.businessId, auth.user.id); return { body: cc().console.screenPop({ businessId: tenant.businessId, callId: params.callId, agentId: agent.id }) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/agents/me/calls/:callId/notes', summary: 'Add a note to a call I took', tags: ['Contact center'], permission: 'agents.work',
      body: v.object({ body: text(1000) }),
      async handler({ auth, tenant, params, body }) {
        const agent = myAgent(tenant.businessId, auth.user.id);
        if (!cc().dispositions.tookCall(tenant.businessId, params.callId, agent.id)) throw new AppError('NOT_FOUND', 'Call not found');
        return { status: 201, body: { note: await cc().dispositions.addNote({ businessId: tenant.businessId, actorUser: auth.user, callId: params.callId, agentId: agent.id, body: body.body }) } };
      },
    },
    {
      method: 'POST', path: '/businesses/:businessId/agents/me/calls/:callId/disposition', summary: 'Record how a call I took ended', tags: ['Contact center'], permission: 'agents.work',
      body: v.object({ code: key, note: v.optional(text(1000)), followUpAt: v.optional(v.datetime()) }),
      async handler({ auth, tenant, params, body }) {
        const agent = myAgent(tenant.businessId, auth.user.id);
        if (!cc().dispositions.tookCall(tenant.businessId, params.callId, agent.id)) throw new AppError('NOT_FOUND', 'Call not found');
        return { body: { disposition: await cc().dispositions.record({ businessId: tenant.businessId, actorUser: auth.user, callId: params.callId, agentId: agent.id, ...body }) } };
      },
    },
    {
      method: 'GET', path: '/businesses/:businessId/agents/me/softphone', summary: 'Can I take calls in the browser?', tags: ['Contact center'], permission: 'agents.work',
      query: v.object({ environment: v.optional(env) }),
      async handler({ auth, tenant, query }) { return { body: await cc().console.softphone({ businessId: tenant.businessId, userId: auth.user.id, actorUser: auth.user, environment: query.environment ?? 'test' }) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/agents/me/softphone/session', summary: 'Start a browser calling session', tags: ['Contact center'], permission: 'agents.work',
      body: v.object({ environment: v.optional(env) }),
      async handler({ auth, tenant, body }) { return { status: 201, body: await cc().console.softphone({ businessId: tenant.businessId, userId: auth.user.id, actorUser: auth.user, environment: body.environment ?? 'test', create: true }) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/agents/me/quality', summary: 'Quality reviews of my calls', tags: ['Contact center'], permission: 'quality.read.own',
      async handler({ auth, tenant }) { const agent = myAgent(tenant.businessId, auth.user.id); return { body: cc().quality.forAgent(tenant.businessId, agent.id) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/agents/me/quality/:reviewId/acknowledge', summary: 'Acknowledge a quality review, with an optional reply', tags: ['Contact center'], permission: 'quality.read.own',
      body: v.object({ note: v.optional(text(1000)) }),
      async handler({ auth, tenant, params, body }) { const agent = myAgent(tenant.businessId, auth.user.id); return { body: { review: await cc().quality.acknowledge({ businessId: tenant.businessId, actorUser: auth.user, id: params.reviewId, agentId: agent.id, note: body.note }) } }; },
    },

    // ---- supervisor wall, queue, callbacks
    {
      method: 'GET', path: '/businesses/:businessId/contact-center/wall', summary: 'Supervisor wall: agents, waiting callers, callbacks and today\'s numbers', tags: ['Contact center'], permission: 'contactcenter.read',
      async handler({ tenant }) { return { body: cc().console.wall(tenant.businessId) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/contact-center/queue', summary: 'Callers waiting now and queue statistics', tags: ['Contact center'], permission: 'contactcenter.read',
      query: v.object({ hours }),
      async handler({ tenant, query }) { return { body: { waiting: cc().queue.waiting(tenant.businessId), stats: cc().queue.stats(tenant.businessId, sinceMs(query.hours)), hours: query.hours ?? 24 } }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/contact-center/callbacks', summary: 'Callback queue: open callback requests, oldest due first, numbers hidden', tags: ['Contact center'], permission: 'contactcenter.read',
      async handler({ tenant }) { return { body: cc().console.callbacks(tenant.businessId) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/contact-center/dispositions/summary', summary: 'Dispositions by category and code, and calls taken without one', tags: ['Contact center'], permission: 'contactcenter.read',
      query: v.object({ hours }),
      async handler({ tenant, query }) { return { body: cc().dispositions.summary(tenant.businessId, sinceMs(query.hours)) }; },
    },

    // ---- quality review and coaching (supervisors)
    {
      method: 'GET', path: '/businesses/:businessId/quality/summary', summary: 'Quality by agent and calls that nobody has reviewed yet', tags: ['Contact center'], permission: 'quality.review',
      query: v.object({ hours }),
      async handler({ tenant, query }) { return { body: { ...cc().quality.summary(tenant.businessId, sinceMs(query.hours ?? 24 * 30)), scorecard: cc().quality.scorecard(tenant.businessId) } }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/quality/reviews', summary: 'Quality reviews', tags: ['Contact center'], permission: 'quality.review',
      query: v.object({ agentId: v.optional(v.uuid()), status: v.optional(v.oneOf(QUALITY_STATUSES)), limit: v.optional(v.integer({ min: 1, max: 100 })) }),
      async handler({ tenant, query }) { return { body: cc().quality.list(tenant.businessId, query) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/quality/reviews', summary: 'Start a quality review of a call an agent took (saved as a draft, or submitted)', tags: ['Contact center'], permission: 'quality.review',
      body: v.object({ callId: v.uuid(), scores: v.optional(v.jsonObject({ maxBytes: 1000, maxDepth: 1 })), comment: v.optional(v.string({ max: 1000 })), coachingNote: v.optional(v.string({ max: 1000 })), submit: v.optional(v.boolean()) }),
      async handler({ auth, tenant, body }) { return { status: 201, body: { review: await cc().quality.save({ businessId: tenant.businessId, actorUser: auth.user, ...body }) } }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/quality/reviews/:reviewId', summary: 'One quality review', tags: ['Contact center'], permission: 'quality.review',
      async handler({ tenant, params }) { const review = cc().quality.get(tenant.businessId, params.reviewId); if (!review) throw new AppError('NOT_FOUND', 'Review not found'); return { body: { review } }; },
    },
    {
      method: 'PATCH', path: '/businesses/:businessId/quality/reviews/:reviewId', summary: 'Change a draft review, or submit it', tags: ['Contact center'], permission: 'quality.review',
      body: v.object({ scores: v.optional(v.jsonObject({ maxBytes: 1000, maxDepth: 1 })), comment: v.optional(v.string({ max: 1000 })), coachingNote: v.optional(v.string({ max: 1000 })), submit: v.optional(v.boolean()) }),
      async handler({ auth, tenant, params, body }) { return { body: { review: await cc().quality.save({ businessId: tenant.businessId, actorUser: auth.user, id: params.reviewId, ...body }) } }; },
    },
  ];
}
