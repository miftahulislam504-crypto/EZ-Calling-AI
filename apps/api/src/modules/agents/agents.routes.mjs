import { ROUTING_STRATEGIES, TRANSFER_STATUSES, v } from '../../common/platform.mjs';

export function agentsRoutes({ services }) {
  const { agents } = services;
  const hm = v.string({ min: 5, max: 5, pattern: /^([01]\d|2[0-3]):[0-5]\d$/, patternMessage: 'must be a time such as 09:30' });
  const schedule = v.object({ enabled: v.optional(v.boolean()), days: v.optional(v.array(v.integer({ min: 0, max: 6 }), { max: 7 })), start: v.optional(hm), end: v.optional(hm) });
  const phone = v.string({ min: 5, max: 32 });
  return [
    // ---- the signed-in agent's own console (registered first so "me" is never read as an agent id)
    {
      method: 'GET', path: '/businesses/:businessId/agents/me', summary: 'My agent profile and availability', tags: ['Agents'], permission: 'agents.work',
      async handler({ auth, tenant }) { return { body: await agents.myProfile({ businessId: tenant.businessId, userId: auth.user.id }) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/agents/me/availability', summary: 'Set myself available or offline (also ends wrap-up)', tags: ['Agents'], permission: 'agents.work',
      body: v.object({ available: v.boolean() }),
      async handler({ auth, tenant, body }) { return { body: { agent: await agents.setMyAvailability({ businessId: tenant.businessId, userId: auth.user.id, available: body.available, actorUser: auth.user }) } }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/agents/me/transfers', summary: 'Calls transferred to me, with the order context I need', tags: ['Agents'], permission: 'calls.read.assigned',
      query: v.object({ limit: v.optional(v.integer({ min: 1, max: 50 })) }),
      async handler({ auth, tenant, query }) { return { body: agents.myTransfers({ businessId: tenant.businessId, userId: auth.user.id, role: tenant.role, limit: query.limit }) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/agents/me/callbacks', summary: 'Open callback requests with the number to call (each look is audited)', tags: ['Agents'], permission: 'agents.work',
      async handler({ auth, tenant }) { return { body: await agents.myCallbacks({ businessId: tenant.businessId, actorUser: auth.user }) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/agents/me/callbacks/:callbackId/complete', summary: 'Mark a callback as done, with a short note', tags: ['Agents'], permission: 'agents.work',
      body: v.object({ note: v.optional(v.string({ max: 300 })) }),
      async handler({ auth, tenant, params, body }) { return { body: { callback: await agents.completeMyCallback({ businessId: tenant.businessId, id: params.callbackId, note: body.note, actorUser: auth.user }) } }; },
    },

    // ---- directory
    {
      method: 'GET', path: '/businesses/:businessId/agents', summary: 'Agents with their availability, schedule and today\'s transfers', tags: ['Agents'], permission: 'agents.read',
      query: v.object({ includeArchived: v.optional(v.flag()) }),
      async handler({ tenant, query }) { return { body: agents.list(tenant.businessId, { includeArchived: query.includeArchived }) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/agents', summary: 'Add an agent', tags: ['Agents'], permission: 'agents.manage',
      body: v.object({ name: v.string({ min: 2, max: 80 }), phone, userId: v.optional(v.uuid()), acceptsTransfers: v.optional(v.boolean()), schedule: v.optional(schedule) }),
      async handler({ auth, tenant, body }) { return { status: 201, body: { agent: await agents.create({ businessId: tenant.businessId, actorUser: auth.user, ...body }) } }; },
    },
    {
      method: 'PATCH', path: '/businesses/:businessId/agents/:agentId', summary: 'Change an agent', tags: ['Agents'], permission: 'agents.manage',
      body: v.object({ name: v.optional(v.string({ min: 2, max: 80 })), phone: v.optional(phone), userId: v.optional(v.string({ max: 40 })), acceptsTransfers: v.optional(v.boolean()), schedule: v.optional(schedule) }),
      async handler({ auth, tenant, params, body }) { return { body: { agent: await agents.update({ businessId: tenant.businessId, actorUser: auth.user, id: params.agentId, patch: body }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/agents/:agentId/archive', summary: 'Archive an agent (history is kept)', tags: ['Agents'], permission: 'agents.manage',
      async handler({ auth, tenant, params }) { return { body: { agent: await agents.archive({ businessId: tenant.businessId, actorUser: auth.user, id: params.agentId }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/agents/:agentId/restore', summary: 'Bring an archived agent back', tags: ['Agents'], permission: 'agents.manage',
      async handler({ auth, tenant, params }) { return { body: { agent: await agents.restore({ businessId: tenant.businessId, actorUser: auth.user, id: params.agentId }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/agents/:agentId/presence', summary: 'Supervisor control: set an agent online or offline, or reset one that is stuck', tags: ['Agents'], permission: 'agents.manage',
      body: v.object({ action: v.oneOf(['online', 'offline', 'reset']) }),
      async handler({ auth, tenant, params, body }) {
        const args = { businessId: tenant.businessId, agentId: params.agentId, actorUser: auth.user };
        const agent = body.action === 'reset' ? await agents.resetAgent(args) : await agents.setAvailability({ ...args, available: body.action === 'online', source: 'supervisor' });
        return { body: { agent } };
      },
    },
    {
      method: 'GET', path: '/businesses/:businessId/agents/:agentId/history', summary: 'State changes of one agent', tags: ['Agents'], permission: 'agents.read',
      async handler({ tenant, params }) { const items = agents.history(tenant.businessId, params.agentId); return items ? { body: { items } } : { status: 404, body: { error: { code: 'NOT_FOUND', message: 'Agent not found' } } }; },
    },

    // ---- routing and the transfer log
    {
      method: 'GET', path: '/businesses/:businessId/routing-policy', summary: 'How transfers pick an agent, the fallback number and the callback delay', tags: ['Agents'], permission: 'agents.read',
      async handler({ tenant }) { return { body: { policy: agents.policyPublic(tenant.businessId) } }; },
    },
    {
      method: 'PATCH', path: '/businesses/:businessId/routing-policy', summary: 'Change transfer routing', tags: ['Agents'], permission: 'agents.manage',
      body: v.object({
        strategy: v.optional(v.oneOf(ROUTING_STRATEGIES)), ringTimeoutSeconds: v.optional(v.integer({ min: 10, max: 60 })), maxAgentsPerCall: v.optional(v.integer({ min: 1, max: 10 })), wrapUpSeconds: v.optional(v.integer({ min: 0, max: 600 })),
        fallbackNumber: v.optional(v.string({ max: 32 })), useCampaignNumber: v.optional(v.boolean()), callbackDelayMinutes: v.optional(v.integer({ min: 5, max: 1440 })),
      }),
      async handler({ auth, tenant, body }) { return { body: { policy: await agents.updatePolicy({ businessId: tenant.businessId, actorUser: auth.user, patch: body }) } }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/agent-transfers', summary: 'Transfer outcome log: every target tried for every transfer', tags: ['Agents'], permission: 'agents.read',
      query: v.object({ agentId: v.optional(v.uuid()), callId: v.optional(v.uuid()), status: v.optional(v.oneOf(TRANSFER_STATUSES)), limit: v.optional(v.integer({ min: 1, max: 100 })), cursor: v.optional(v.string({ max: 300 })) }),
      async handler({ tenant, query }) { return { body: agents.listTransfers(tenant.businessId, query) }; },
    },
  ];
}
