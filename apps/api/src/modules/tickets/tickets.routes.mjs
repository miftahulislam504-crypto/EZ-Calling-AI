import { v } from '../../common/platform.mjs';

export function ticketsRoutes({ services, db }) {
  const t = services.tickets;
  return [
    { method: 'GET', path: '/businesses/:businessId/tickets', summary: 'Support tickets', tags: ['Tickets'], permission: 'calls.read',
      query: v.object({ environment: v.optional(v.oneOf(['test', 'live'])), status: v.optional(v.oneOf(['open', 'in_progress', 'resolved', 'closed'])), priority: v.optional(v.oneOf(['low', 'normal', 'high', 'urgent'])), search: v.optional(v.string({ max: 80 })), limit: v.optional(v.integer({ min: 1, max: 100 })), cursor: v.optional(v.string({ max: 300 })) }),
      async handler({ tenant, query }) { return { body: { ...t.list(tenant.businessId, query), counts: t.counts(tenant.businessId, query.environment) } }; } },
    { method: 'GET', path: '/businesses/:businessId/tickets/:ticketId', summary: 'One ticket with its customer (each look is audited)', tags: ['Tickets'], permission: 'calls.read',
      async handler({ auth, tenant, params }) { return { body: await t.detail({ businessId: tenant.businessId, id: params.ticketId, actorUser: auth.user }) }; } },
    { method: 'PATCH', path: '/businesses/:businessId/tickets/:ticketId', summary: 'Change status, priority or assignee', tags: ['Tickets'], permission: 'calls.manage',
      body: v.object({ status: v.optional(v.oneOf(['open', 'in_progress', 'resolved', 'closed'])), priority: v.optional(v.oneOf(['low', 'normal', 'high', 'urgent'])), assigneeUserId: v.optional(v.string({ max: 40 })), resolution: v.optional(v.string({ max: 500 })) }),
      async handler({ auth, tenant, params, body }) { return { body: { ticket: await t.update({ businessId: tenant.businessId, actorUser: auth.user, id: params.ticketId, patch: body }) } }; } },
    { method: 'POST', path: '/businesses/:businessId/tickets', summary: 'Open a ticket by hand', tags: ['Tickets'], permission: 'calls.manage',
      body: v.object({ environment: v.oneOf(['test', 'live']), title: v.string({ min: 3, max: 120 }), description: v.optional(v.string({ max: 1000 })), priority: v.optional(v.oneOf(['low', 'normal', 'high', 'urgent'])) }),
      async handler({ auth, tenant, body }) { const row = await db.transaction(async () => t.create({ businessId: tenant.businessId, source: 'manual', createdBy: auth.user.id, ...body })); return { status: 201, body: { ticket: t.toPublic(row) } }; } },
  ];
}
