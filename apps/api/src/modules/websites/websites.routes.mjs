import { v } from '../../common/platform.mjs';

const KINDS = ['website', 'app', 'backend', 'other'];

export function websitesRoutes({ services }) {
  const { websites } = services;
  const baseUrl = v.string({ max: 300, pattern: /^https?:\/\/[^\s/$.?#][^\s]*$/i, patternMessage: 'must be a full http or https address' });
  return [
    {
      method: 'GET', path: '/businesses/:businessId/websites', summary: 'List registered websites and apps', tags: ['Websites'], permission: 'integrations.read',
      async handler({ tenant }) { return { body: { items: websites.list(tenant.businessId) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/websites', summary: 'Register a website or app. Returns the request signing secret once', tags: ['Websites'], permission: 'integrations.manage',
      body: v.object({ name: v.string({ min: 2, max: 80 }), kind: v.optional(v.oneOf(KINDS)), baseUrl: v.optional(baseUrl), requireSignedEvents: v.optional(v.boolean()) }),
      async handler({ auth, tenant, body }) {
        const result = await websites.create({ businessId: tenant.businessId, actorUser: auth.user, ...body });
        return { status: 201, body: result };
      },
    },
    {
      method: 'PATCH', path: '/businesses/:businessId/websites/:websiteId', summary: 'Update or disable a website', tags: ['Websites'], permission: 'integrations.manage',
      body: v.object({ name: v.optional(v.string({ min: 2, max: 80 })), kind: v.optional(v.oneOf(KINDS)), baseUrl: v.optional(v.string({ max: 300 })), status: v.optional(v.oneOf(['active', 'disabled'])), requireSignedEvents: v.optional(v.boolean()) }),
      async handler({ auth, tenant, params, body }) {
        return { body: { website: await websites.update({ businessId: tenant.businessId, websiteId: params.websiteId, actorUser: auth.user, patch: body }) } };
      },
    },
    {
      method: 'POST', path: '/businesses/:businessId/websites/:websiteId/rotate-signing-secret', summary: 'Rotate the request signing secret. The new secret is returned once', tags: ['Websites'], permission: 'integrations.manage',
      body: v.object({ graceHours: v.optional(v.integer({ min: 0, max: 168 })) }),
      async handler({ auth, tenant, params, body }) {
        return { status: 201, body: await websites.rotateSigningSecret({ businessId: tenant.businessId, websiteId: params.websiteId, actorUser: auth.user, graceHours: body.graceHours ?? 24 }) };
      },
    },
  ];
}
