import { ENVIRONMENTS, v } from '../../common/platform.mjs';

export function usageRoutes({ services }) {
  const { usage } = services;
  return [
    {
      method: 'GET', path: '/businesses/:businessId/reports/calls', summary: 'Call performance: answer, confirmation and cancellation rates, cost per confirmed order', tags: ['Reports'], permission: 'analytics.read',
      query: v.object({ environment: v.optional(v.oneOf(ENVIRONMENTS)), days: v.optional(v.integer({ min: 1, max: 90 })) }),
      async handler({ tenant, query }) { return { body: usage.callReport({ businessId: tenant.businessId, environment: query.environment ?? 'live', days: query.days ?? 7 }) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/usage', summary: 'Call usage and estimated cost by day, with today against the daily budget', tags: ['Reports'], permission: 'billing.read',
      query: v.object({ environment: v.optional(v.oneOf(ENVIRONMENTS)), days: v.optional(v.integer({ min: 1, max: 90 })) }),
      async handler({ tenant, query }) { return { body: usage.usage({ businessId: tenant.businessId, environment: query.environment ?? 'live', days: query.days ?? 14 }) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/usage/costs', summary: 'Cost dashboard: budget, cost per call and per confirmed order, by provider, campaign, day and hour', tags: ['Reports'], permission: 'billing.read',
      query: v.object({ environment: v.optional(v.oneOf(ENVIRONMENTS)), days: v.optional(v.integer({ min: 1, max: 90 })) }),
      async handler({ tenant, query }) { return { body: usage.costs.report({ businessId: tenant.businessId, environment: query.environment ?? 'live', days: query.days ?? 14 }) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/reports/operations', summary: 'Operational analytics: best hours, attempt number, campaigns, time to decision and agent transfers', tags: ['Reports'], permission: 'analytics.read',
      query: v.object({ environment: v.optional(v.oneOf(ENVIRONMENTS)), days: v.optional(v.integer({ min: 1, max: 90 })) }),
      async handler({ tenant, query }) { return { body: usage.operations.report({ businessId: tenant.businessId, environment: query.environment ?? 'live', days: query.days ?? 14 }) }; },
    },
  ];
}
