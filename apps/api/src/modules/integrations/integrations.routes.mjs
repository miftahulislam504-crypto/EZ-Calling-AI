export function integrationsRoutes({ services }) {
  const { integrations } = services;
  return [
    {
      // Integration API: lets a business system confirm that its key, environment and scopes work.
      method: 'GET', path: '/integrations/health', summary: 'Check the connection', tags: ['Integration API'], auth: 'apikey', scope: 'health:read',
      async handler({ apiAuth }) {
        return {
          body: {
            status: 'ok', apiVersion: 'v1', serverTime: new Date().toISOString(), environment: apiAuth.environment,
            workspace: { id: apiAuth.business.id, name: apiAuth.business.name }, website: { id: apiAuth.website.id, name: apiAuth.website.name, requireSignedEvents: apiAuth.website.require_signed_events },
            key: { prefix: apiAuth.key.key_prefix, scopes: apiAuth.key.scopes, rateLimit: { limit: apiAuth.rate.limit, remaining: apiAuth.rate.remaining } },
          },
        };
      },
    },
    {
      method: 'GET', path: '/businesses/:businessId/integrations/health', summary: 'Integration health summary', tags: ['Integrations'], permission: 'integrations.read',
      async handler({ tenant }) { return { body: integrations.health(tenant.businessId) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/integrations/catalog', summary: 'Event catalog, scopes and signature specification', tags: ['Integrations'], permission: 'integrations.read',
      async handler() { return { body: integrations.catalog() }; },
    },
  ];
}
