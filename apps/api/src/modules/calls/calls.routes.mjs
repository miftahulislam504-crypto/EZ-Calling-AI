import { CALL_STATES, ENVIRONMENTS, FINAL_OUTCOMES, v } from '../../common/platform.mjs';

export function callsRoutes({ services }) {
  const { calls } = services;
  return [
    {
      method: 'GET', path: '/businesses/:businessId/calls', summary: 'Calls with their state and outcome', tags: ['Calls'], permission: 'calls.read',
      query: v.object({ status: v.optional(v.oneOf(CALL_STATES)), outcome: v.optional(v.oneOf(FINAL_OUTCOMES)), environment: v.optional(v.oneOf(ENVIRONMENTS)), purpose: v.optional(v.oneOf(['order_confirmation', 'test_call'])), needsReview: v.optional(v.flag()), search: v.optional(v.string({ max: 100 })), limit: v.optional(v.integer({ min: 1, max: 100 })), cursor: v.optional(v.string({ max: 300 })) }),
      async handler({ tenant, query }) { return { body: calls.list(tenant.businessId, query) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/calls/overview', summary: 'Counts for the overview page', tags: ['Calls'], permission: 'calls.read',
      query: v.object({ environment: v.optional(v.oneOf(ENVIRONMENTS)) }),
      async handler({ tenant, query }) { return { body: calls.overview(tenant.businessId, query.environment ?? 'live') }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/calls/:callId', summary: 'One call with attempts, the pinned prompt versions and the full history', tags: ['Calls'], permission: 'calls.read',
      async handler({ tenant, params }) { return { body: calls.detail(tenant.businessId, params.callId) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/calls/:callId/cancel', summary: 'Cancel a call that has not been answered', tags: ['Calls'], permission: 'calls.manage',
      async handler({ auth, tenant, params }) { return { body: { call: await calls.cancelCall({ businessId: tenant.businessId, callId: params.callId, actorUser: auth.user }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/calls/:callId/start-now', summary: 'Do not wait: try this waiting call as soon as the pre-call checks allow', tags: ['Calls'], permission: 'calls.manage',
      async handler({ auth, tenant, params }) { return { body: { call: await calls.retryNow({ businessId: tenant.businessId, callId: params.callId, actorUser: auth.user }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/orders/:orderId/confirmation-call', summary: 'Start the confirmation call for an order that is waiting for confirmation', tags: ['Calls'], permission: 'calls.manage',
      async handler({ auth, tenant, params }) { return { status: 201, body: { call: await calls.startForOrder({ businessId: tenant.businessId, orderId: params.orderId, actorUser: auth.user }) } }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/callbacks', summary: 'Callback requests left when nobody could take a transfer', tags: ['Calls'], permission: 'calls.read',
      query: v.object({ status: v.optional(v.oneOf(['open', 'done'])) }),
      async handler({ tenant, query }) { return { body: { items: calls.listCallbacks(tenant.businessId, query) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/callbacks/:callbackId/complete', summary: 'Mark a callback request as done', tags: ['Calls'], permission: 'calls.manage',
      async handler({ auth, tenant, params }) { return { body: { callback: await calls.completeCallback({ businessId: tenant.businessId, id: params.callbackId, actorUser: auth.user }) } }; },
    },
  ];
}
