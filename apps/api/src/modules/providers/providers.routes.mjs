import { ENVIRONMENTS, SANDBOX_SCENARIO_HELP, SANDBOX_VOICES, v } from '../../common/platform.mjs';

export function providersRoutes({ services }) {
  const { providers } = services;
  const callerId = v.string({ min: 3, max: 32 });
  const rates = {
    concurrencyLimit: v.optional(v.integer({ min: 1, max: 1000 })), rateLimitPerMinute: v.optional(v.integer({ min: 1, max: 100_000 })), ratePerMinuteMinor: v.optional(v.integer({ min: 0, max: 100_000 })),
    billingIncrementSeconds: v.optional(v.integer({ min: 1, max: 600 })), attemptFeeMinor: v.optional(v.integer({ min: 0, max: 100_000 })),
  };
  return [
    {
      method: 'GET', path: '/businesses/:businessId/provider-accounts', summary: 'Voice provider accounts', tags: ['Voice providers'], permission: 'integrations.read',
      async handler({ tenant }) { return { body: { items: providers.list(tenant.businessId), kinds: providers.kinds(), sandbox: { scenarios: SANDBOX_SCENARIO_HELP, voices: SANDBOX_VOICES } } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/provider-accounts', summary: 'Add a voice provider account. The webhook secret is returned once', tags: ['Voice providers'], permission: 'integrations.manage',
      body: v.object({ environment: v.oneOf(ENVIRONMENTS), provider: v.string({ min: 2, max: 30 }), label: v.string({ min: 2, max: 60 }), callerId: v.optional(callerId), currency: v.optional(v.string({ min: 3, max: 3 })), isDefault: v.optional(v.boolean()), ...rates }),
      async handler({ auth, tenant, body }) { return { status: 201, body: await providers.create({ businessId: tenant.businessId, actorUser: auth.user, ...body }) }; },
    },
    {
      method: 'PATCH', path: '/businesses/:businessId/provider-accounts/:accountId', summary: 'Change, pause or disable a provider account', tags: ['Voice providers'], permission: 'integrations.manage',
      body: v.object({ label: v.optional(v.string({ min: 2, max: 60 })), status: v.optional(v.oneOf(['active', 'paused', 'disabled'])), callerId: v.optional(callerId), isDefault: v.optional(v.boolean()), ...rates }),
      async handler({ auth, tenant, params, body }) { return { body: { account: await providers.update({ businessId: tenant.businessId, actorUser: auth.user, id: params.accountId, patch: body }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/provider-accounts/:accountId/rotate-webhook-secret', summary: 'Rotate the callback signing secret. The new secret is returned once and the old one stops working', tags: ['Voice providers'], permission: 'integrations.manage',
      async handler({ auth, tenant, params }) { return { status: 201, body: await providers.rotateWebhookSecret({ businessId: tenant.businessId, actorUser: auth.user, id: params.accountId }) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/provider-accounts/:accountId/test', summary: 'Check the connection to the provider', tags: ['Voice providers'], permission: 'integrations.manage',
      async handler({ tenant, params }) { return { body: await providers.test({ businessId: tenant.businessId, id: params.accountId }) }; },
    },
    {
      method: 'POST', path: '/provider-webhooks/:accountId', summary: 'Callbacks from a voice provider. Authenticated by the provider signature; the response carries call-control instructions', tags: ['Voice providers'], auth: 'public', rateLimit: 'apikey',
      async handler({ params, req, rawBody }) {
        const headers = Object.fromEntries(Object.entries(req.headers).map(([k, val]) => [k.toLowerCase(), Array.isArray(val) ? val[0] : val]));
        const result = await providers.handleWebhook({ accountId: params.accountId, headers, rawBody: rawBody ?? '' });
        return { status: result.status, raw: result.body, contentType: result.contentType };
      },
    },
  ];
}
