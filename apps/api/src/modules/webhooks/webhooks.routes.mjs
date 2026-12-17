import { ENVIRONMENTS, OUTBOUND_EVENTS, TEST_EVENT_TYPE, WEBHOOK_DELIVERY_STATUSES, v } from '../../common/platform.mjs';

export function webhooksRoutes({ services }) {
  const { webhooks } = services;
  const eventTypes = v.array(v.string({ min: 1, max: 60 }), { min: 1, max: 20 });
  return [
    {
      method: 'GET', path: '/businesses/:businessId/webhook-endpoints', summary: 'List webhook endpoints', tags: ['Webhooks'], permission: 'integrations.read',
      query: v.object({ websiteId: v.optional(v.uuid()), environment: v.optional(v.oneOf(ENVIRONMENTS)), status: v.optional(v.oneOf(['active', 'paused', 'disabled'])) }),
      async handler({ tenant, query }) { return { body: { items: webhooks.listEndpoints(tenant.businessId, query), eventTypes: webhooks.SUBSCRIBABLE } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/webhook-endpoints', summary: 'Register a webhook endpoint. The signing secret is returned once', tags: ['Webhooks'], permission: 'webhooks.manage',
      body: v.object({ websiteId: v.uuid(), environment: v.oneOf(ENVIRONMENTS), url: v.string({ min: 8, max: 2048 }), description: v.optional(v.string({ max: 200 })), eventTypes: v.optional(eventTypes) }),
      async handler({ auth, tenant, body }) { return { status: 201, body: await webhooks.createEndpoint({ businessId: tenant.businessId, actorUser: auth.user, ...body }) }; },
    },
    {
      method: 'PATCH', path: '/businesses/:businessId/webhook-endpoints/:endpointId', summary: 'Update, pause, resume or disable an endpoint', tags: ['Webhooks'], permission: 'webhooks.manage',
      body: v.object({ url: v.optional(v.string({ min: 8, max: 2048 })), description: v.optional(v.string({ max: 200 })), eventTypes: v.optional(eventTypes), status: v.optional(v.oneOf(['active', 'paused', 'disabled'])) }),
      async handler({ auth, tenant, params, body }) { return { body: { endpoint: await webhooks.updateEndpoint({ businessId: tenant.businessId, endpointId: params.endpointId, actorUser: auth.user, patch: body }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/webhook-endpoints/:endpointId/rotate-secret', summary: 'Rotate the signing secret. The new secret is returned once', tags: ['Webhooks'], permission: 'webhooks.manage',
      body: v.object({ graceHours: v.optional(v.integer({ min: 0, max: 168 })) }),
      async handler({ auth, tenant, params, body }) { return { status: 201, body: await webhooks.rotateSecret({ businessId: tenant.businessId, endpointId: params.endpointId, actorUser: auth.user, graceHours: body.graceHours ?? 24 }) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/webhook-endpoints/:endpointId/test', summary: 'Send a signed test event and report the result', tags: ['Webhooks'], permission: 'webhooks.manage',
      body: v.object({ eventType: v.optional(v.oneOf([TEST_EVENT_TYPE, ...Object.keys(OUTBOUND_EVENTS)])) }),
      async handler({ auth, tenant, params, body }) { return { body: await webhooks.sendTest({ businessId: tenant.businessId, endpointId: params.endpointId, actorUser: auth.user, eventType: body.eventType }) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/webhook-deliveries', summary: 'Delivery log', tags: ['Webhooks'], permission: 'integrations.read',
      query: v.object({
        endpointId: v.optional(v.uuid()), status: v.optional(v.oneOf(WEBHOOK_DELIVERY_STATUSES)), eventType: v.optional(v.string({ max: 60 })), environment: v.optional(v.oneOf(ENVIRONMENTS)),
        limit: v.optional(v.integer({ min: 1, max: 100 })), cursor: v.optional(v.string({ max: 300 })),
      }),
      async handler({ tenant, query }) { return { body: { ...webhooks.listDeliveries(tenant.businessId, query), summary: webhooks.stats(tenant.businessId) } }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/webhook-deliveries/:deliveryId', summary: 'Delivery detail with every attempt', tags: ['Webhooks'], permission: 'integrations.read',
      async handler({ tenant, params }) { return { body: webhooks.deliveryDetail(tenant.businessId, params.deliveryId) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/webhook-deliveries/:deliveryId/replay', summary: 'Deliver the same event again (audited)', tags: ['Webhooks'], permission: 'webhooks.manage',
      async handler({ auth, tenant, params }) { return { status: 201, body: await webhooks.replayDelivery({ businessId: tenant.businessId, deliveryId: params.deliveryId, actorUser: auth.user }) }; },
    },
  ];
}
