import { CONSENT_BASES, CONSENT_PURPOSES, SUPPRESSION_REASONS, SUPPRESSION_SCOPES, v } from '../../common/platform.mjs';
import { isHm } from '../../common/time-zone.mjs';

export function customersRoutes({ services }) {
  const { customers } = services;
  const hm = v.string({ min: 5, max: 5, pattern: /^([01]\d|2[0-3]):[0-5]\d$/, patternMessage: 'must be a time such as 09:30' });
  return [
    {
      method: 'GET', path: '/businesses/:businessId/customers', summary: 'Customers of this workspace', tags: ['Customers'], permission: 'customers.read',
      query: v.object({ search: v.optional(v.string({ max: 100 })), limit: v.optional(v.integer({ min: 1, max: 100 })), cursor: v.optional(v.string({ max: 300 })) }),
      async handler({ tenant, query }) { return { body: { ...customers.list(tenant.businessId, query), stats: customers.stats(tenant.businessId) } }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/customers/:customerId', summary: 'Customer with consent history and interaction timeline (recorded as access to personal data)', tags: ['Customers'], permission: 'customers.read',
      async handler({ auth, tenant, params }) { return { body: await customers.detail({ businessId: tenant.businessId, customerId: params.customerId, actorUser: auth.user }) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/customers/:customerId/consent', summary: 'Record or withdraw consent for one purpose', tags: ['Customers'], permission: 'customers.manage',
      body: v.object({ purpose: v.oneOf(CONSENT_PURPOSES), granted: v.boolean(), basis: v.optional(v.oneOf(CONSENT_BASES)), note: v.optional(v.string({ max: 300 })) }),
      async handler({ auth, tenant, params, body }) { return { status: 201, body: { consent: await customers.setConsent({ businessId: tenant.businessId, customerId: params.customerId, actorUser: auth.user, ...body }) } }; },
    },
    {
      method: 'PATCH', path: '/businesses/:businessId/customers/:customerId/contact-window', summary: 'Set or clear the hours a customer prefers to be called', tags: ['Customers'], permission: 'customers.manage',
      body: v.object({ start: v.optional(hm), end: v.optional(hm) }),
      async handler({ auth, tenant, params, body }) {
        const both = isHm(body.start) && isHm(body.end);
        return { body: { customer: await customers.setPreferredWindow({ businessId: tenant.businessId, customerId: params.customerId, actorUser: auth.user, start: both ? body.start : null, end: both ? body.end : null }) } };
      },
    },
    {
      method: 'GET', path: '/businesses/:businessId/suppression', summary: 'Opt-out and Do Not Call list', tags: ['Contact policy'], permission: 'contactpolicy.read',
      query: v.object({ status: v.optional(v.oneOf(['active', 'lifted'])) }),
      async handler({ tenant, query }) { return { body: { items: customers.listSuppression(tenant.businessId, { status: query.status ?? 'active' }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/suppression', summary: 'Add a phone number to the opt-out list; waiting calls to it stop at once', tags: ['Contact policy'], permission: 'contactpolicy.manage',
      body: v.object({ phone: v.string({ min: 3, max: 32 }), reason: v.oneOf(SUPPRESSION_REASONS), scope: v.optional(v.oneOf(SUPPRESSION_SCOPES)), note: v.optional(v.string({ max: 300 })) }),
      async handler({ auth, tenant, body }) { return { status: 201, body: { entry: await customers.suppress({ businessId: tenant.businessId, actorUser: auth.user, ...body }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/suppression/:entryId/lift', summary: 'Remove a number from the opt-out list', tags: ['Contact policy'], permission: 'contactpolicy.manage',
      async handler({ auth, tenant, params }) { return { body: { entry: await customers.lift({ businessId: tenant.businessId, id: params.entryId, actorUser: auth.user }) } }; },
    },
  ];
}
