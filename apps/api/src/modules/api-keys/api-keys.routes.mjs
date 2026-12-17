import { API_KEY_SCOPES, ENVIRONMENTS, v } from '../../common/platform.mjs';

export function apiKeysRoutes({ services }) {
  const { apikeys } = services;
  const scopes = v.array(v.oneOf(Object.keys(API_KEY_SCOPES)), { min: 1, max: 10 });
  return [
    {
      method: 'GET', path: '/businesses/:businessId/api-keys', summary: 'List API keys (prefixes only, never the secret)', tags: ['API keys'], permission: 'integrations.read',
      query: v.object({ websiteId: v.optional(v.uuid()), environment: v.optional(v.oneOf(ENVIRONMENTS)), status: v.optional(v.oneOf(['active', 'revoked', 'expired'])) }),
      async handler({ tenant, query }) { return { body: { items: apikeys.list(tenant.businessId, query), scopes: API_KEY_SCOPES } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/api-keys', summary: 'Issue an API key. The key is returned once', tags: ['API keys'], permission: 'apikeys.manage',
      body: v.object({
        websiteId: v.uuid(), name: v.string({ min: 2, max: 80 }), environment: v.oneOf(ENVIRONMENTS), scopes: v.optional(scopes),
        expiresInDays: v.optional(v.integer({ min: 1, max: 730 })), rateLimitPerMinute: v.optional(v.integer({ min: 10, max: 6000 })),
      }),
      async handler({ auth, tenant, body }) {
        const result = await apikeys.create({ businessId: tenant.businessId, actorUser: auth.user, ...body });
        return { status: 201, body: { key: result.key, secret: result.secret } };
      },
    },
    {
      method: 'POST', path: '/businesses/:businessId/api-keys/:keyId/rotate', summary: 'Replace a key; the old key keeps working for the grace period', tags: ['API keys'], permission: 'apikeys.manage',
      body: v.object({ graceHours: v.optional(v.integer({ min: 0, max: 168 })) }),
      async handler({ auth, tenant, params, body }) {
        const result = await apikeys.rotate({ businessId: tenant.businessId, keyId: params.keyId, actorUser: auth.user, graceHours: body.graceHours ?? 24 });
        return { status: 201, body: { key: result.key, secret: result.secret, previous: result.previous } };
      },
    },
    {
      method: 'POST', path: '/businesses/:businessId/api-keys/:keyId/revoke', summary: 'Revoke a key immediately', tags: ['API keys'], permission: 'apikeys.manage',
      body: v.object({ reason: v.optional(v.string({ max: 200 })) }),
      async handler({ auth, tenant, params, body }) {
        return { body: { key: await apikeys.revoke({ businessId: tenant.businessId, keyId: params.keyId, actorUser: auth.user, reason: body.reason || 'revoked' }) } };
      },
    },
    {
      method: 'GET', path: '/businesses/:businessId/api-usage', summary: 'API usage per key and current rate-limit status', tags: ['API keys'], permission: 'integrations.read',
      query: v.object({ hours: v.optional(v.integer({ min: 1, max: 168 })), environment: v.optional(v.oneOf(ENVIRONMENTS)) }),
      async handler({ tenant, query }) { return { body: await apikeys.usageReport(tenant.businessId, { hours: query.hours ?? 24, environment: query.environment }) }; },
    },
  ];
}
