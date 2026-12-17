import { ROUTE_PURPOSES, ROUTE_REQUIRES, ROUTE_STATUSES, ROUTE_STRATEGIES, v } from '../../common/platform.mjs';

export function routingRoutes({ services }) {
  const env = v.oneOf(['test', 'live']);
  const member = v.object({
    accountId: v.uuid(), priority: v.optional(v.integer({ min: 1, max: 99 })), weight: v.optional(v.integer({ min: 1, max: 100 })), enabled: v.optional(v.boolean()),
    purposes: v.optional(v.array(v.oneOf(ROUTE_PURPOSES), { max: 2 })),
  });
  return [
    {
      method: 'GET', path: '/businesses/:businessId/provider-route', summary: 'The provider route of an environment: members, order strategy and required capabilities', tags: ['Provider routing'], permission: 'routing.read',
      query: v.object({ environment: env }),
      async handler({ tenant, query }) { return { body: { route: services.routing.get(tenant.businessId, query.environment), strategies: ROUTE_STRATEGIES, statuses: ROUTE_STATUSES, requires: ROUTE_REQUIRES, purposes: ROUTE_PURPOSES } }; },
    },
    {
      method: 'PUT', path: '/businesses/:businessId/provider-route', summary: 'Create or change the provider route of an environment', tags: ['Provider routing'], permission: 'routing.manage',
      body: v.object({
        environment: env, strategy: v.optional(v.oneOf(ROUTE_STRATEGIES)), status: v.optional(v.oneOf(ROUTE_STATUSES)), members: v.optional(v.array(member, { min: 1, max: 10 })),
        requires: v.optional(v.array(v.oneOf(ROUTE_REQUIRES), { max: 7 })), strict: v.optional(v.boolean()), pinPreferred: v.optional(v.boolean()),
      }),
      async handler({ auth, tenant, body }) { const { environment, ...patch } = body; return { body: { route: await services.routing.save({ businessId: tenant.businessId, actorUser: auth.user, environment, patch }) } }; },
    },
    {
      method: 'DELETE', path: '/businesses/:businessId/provider-route', summary: 'Remove the route: selection returns to the default account first', tags: ['Provider routing'], permission: 'routing.manage',
      query: v.object({ environment: env }),
      async handler({ auth, tenant, query }) { return { body: await services.routing.remove({ businessId: tenant.businessId, actorUser: auth.user, environment: query.environment }) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/provider-route/preview', summary: 'Dry run: which account would carry the next call and why the others would not', tags: ['Provider routing'], permission: 'routing.read',
      body: v.object({ environment: env, purpose: v.optional(v.oneOf(ROUTE_PURPOSES)), preferredId: v.optional(v.uuid()) }),
      async handler({ tenant, body }) { return { body: services.routing.preview({ businessId: tenant.businessId, ...body }) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/provider-route/advice', summary: 'Advice on the route: unhealthy accounts, cheaper healthy accounts, missing failover. Nothing is applied', tags: ['Provider routing'], permission: 'routing.read',
      query: v.object({ environment: env }),
      async handler({ tenant, query }) { return { body: services.routing.recommend(tenant.businessId, { environment: query.environment }) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/provider-health', summary: 'Health of every provider account over a time window', tags: ['Provider routing'], permission: 'routing.read',
      query: v.object({ environment: v.optional(env), hours: v.optional(v.integer({ min: 1, max: 720 })) }),
      async handler({ tenant, query }) { return { body: services.routing.health(tenant.businessId, query) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/provider-costs', summary: 'Compare configured and observed cost of every provider account', tags: ['Provider routing'], permission: 'routing.read',
      query: v.object({ environment: v.optional(env), hours: v.optional(v.integer({ min: 1, max: 2160 })) }),
      async handler({ tenant, query }) { return { body: services.routing.costs(tenant.businessId, query) }; },
    },
  ];
}
