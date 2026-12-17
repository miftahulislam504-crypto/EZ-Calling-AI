import { SUPPORT_CATEGORIES, SUPPORT_PRIORITIES, SUPPORT_STATUSES, v } from '../../common/platform.mjs';

export function supportRoutes({ services }) {
  const s = () => services.support;
  const body = v.string({ min: 2, max: 4000 });
  return [
    { method: 'GET', path: '/businesses/:businessId/support/requests', summary: 'Support requests of the workspace', tags: ['Support'], permission: 'support.read',
      query: v.object({ status: v.optional(v.oneOf(SUPPORT_STATUSES)) }), async handler({ tenant, query }) { return { body: { items: s().list(tenant.businessId, query), categories: SUPPORT_CATEGORIES } }; } },
    { method: 'POST', path: '/businesses/:businessId/support/requests', summary: 'Ask the platform for help', tags: ['Support'], permission: 'support.manage',
      body: v.object({ subject: v.string({ min: 3, max: 160 }), category: v.oneOf(Object.keys(SUPPORT_CATEGORIES)), priority: v.optional(v.oneOf(SUPPORT_PRIORITIES)), body, relatedType: v.optional(v.string({ max: 30 })), relatedRef: v.optional(v.string({ max: 80 })) }),
      async handler({ auth, tenant, body: b }) { return { status: 201, body: { request: await s().create({ businessId: tenant.businessId, user: auth.user, ...b }) } }; } },
    { method: 'GET', path: '/businesses/:businessId/support/requests/:requestId', summary: 'One request with its messages', tags: ['Support'], permission: 'support.read', async handler({ tenant, params }) { return { body: s().get(tenant.businessId, params.requestId) }; } },
    { method: 'POST', path: '/businesses/:businessId/support/requests/:requestId/messages', summary: 'Reply to a request', tags: ['Support'], permission: 'support.manage',
      body: v.object({ body }), async handler({ auth, tenant, params, body: b }) { return { status: 201, body: await s().reply({ businessId: tenant.businessId, id: params.requestId, user: auth.user, body: b.body }) }; } },
    { method: 'POST', path: '/businesses/:businessId/support/requests/:requestId/resolve', summary: 'Mark a request as resolved', tags: ['Support'], permission: 'support.manage',
      async handler({ auth, tenant, params }) { return { body: { request: await s().resolve({ businessId: tenant.businessId, id: params.requestId, user: auth.user }) } }; } },
    { method: 'POST', path: '/businesses/:businessId/support/requests/:requestId/rating', summary: 'Rate the help received', tags: ['Support'], permission: 'support.manage',
      body: v.object({ satisfaction: v.integer({ min: 1, max: 5 }), note: v.optional(v.string({ max: 500 })) }),
      async handler({ tenant, params, body: b }) { return { body: { request: await s().rate({ businessId: tenant.businessId, id: params.requestId, ...b }) } }; } },

    { method: 'GET', path: '/admin/support/requests', summary: 'Support queue across workspaces, overdue first', tags: ['Platform administration'], platformPermission: 'platform.support.manage',
      query: v.object({ status: v.optional(v.oneOf(SUPPORT_STATUSES)), priority: v.optional(v.oneOf(SUPPORT_PRIORITIES)), overdue: v.optional(v.flag()) }),
      async handler({ query }) { return { body: { items: s().queue({ status: query.status, priority: query.priority, overdue: query.overdue }) } }; } },
    { method: 'GET', path: '/admin/support/requests/:requestId', summary: 'One request with internal notes', tags: ['Platform administration'], platformPermission: 'platform.support.manage', async handler({ params }) { return { body: s().getForAdmin(params.requestId) }; } },
    { method: 'POST', path: '/admin/support/requests/:requestId/messages', summary: 'Reply to the customer, or leave an internal note', tags: ['Platform administration'], platformPermission: 'platform.support.manage',
      body: v.object({ body, internal: v.optional(v.boolean()), status: v.optional(v.oneOf(['waiting_on_customer', 'resolved', 'waiting_on_platform'])) }),
      async handler({ auth, params, body: b }) { return { status: 201, body: await s().adminReply({ id: params.requestId, user: auth.user, ...b }) }; } },
    { method: 'PATCH', path: '/admin/support/requests/:requestId', summary: 'Assign, change priority or status', tags: ['Platform administration'], platformPermission: 'platform.support.manage',
      body: v.object({ assignedTo: v.optional(v.uuid()), priority: v.optional(v.oneOf(SUPPORT_PRIORITIES)), status: v.optional(v.oneOf(SUPPORT_STATUSES)) }),
      async handler({ auth, params, body: b }) { return { body: { request: await s().adminUpdate({ id: params.requestId, user: auth.user, ...b }) } }; } },
  ];
}
