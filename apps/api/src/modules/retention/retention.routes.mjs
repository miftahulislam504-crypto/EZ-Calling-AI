import { v } from '../../common/platform.mjs';

export function retentionRoutes({ services }) {
  const { retention } = services;
  const days = v.optional(v.integer({ min: 7, max: 3650 }));
  return [
    {
      method: 'GET', path: '/businesses/:businessId/privacy/retention', summary: 'Retention policy and what it would redact now', tags: ['Privacy'], permission: 'settings.read',
      async handler({ tenant }) { return { body: { policy: retention.policy(tenant.businessId), preview: retention.preview(tenant.businessId) } }; },
    },
    {
      method: 'PATCH', path: '/businesses/:businessId/privacy/retention', summary: 'Change the retention policy (automatic purging is off until you turn it on)', tags: ['Privacy'], permission: 'privacy.manage',
      body: v.object({ enabled: v.optional(v.boolean()), eventPayloadDays: days, orderPersonalDataDays: days, customerInactiveDays: days }),
      async handler({ auth, tenant, body }) { return { body: { policy: await retention.updatePolicy({ businessId: tenant.businessId, actorUser: auth.user, patch: body }), preview: retention.preview(tenant.businessId) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/privacy/retention/run', summary: 'Run the retention purge now', tags: ['Privacy'], permission: 'privacy.manage',
      async handler({ auth, tenant }) { return { body: { summary: await retention.run({ businessId: tenant.businessId, actorUser: auth.user }) } }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/privacy/requests', summary: 'Export and erasure requests that were carried out', tags: ['Privacy'], permission: 'privacy.manage',
      query: v.object({ limit: v.optional(v.integer({ min: 1, max: 100 })), cursor: v.optional(v.string({ max: 300 })) }),
      async handler({ tenant, query }) { return { body: retention.listRequests(tenant.businessId, query) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/customers/:customerId/export', summary: 'Export everything held about one customer (audited)', tags: ['Privacy'], permission: 'privacy.manage',
      async handler({ auth, tenant, params }) { return { body: await retention.exportCustomer({ businessId: tenant.businessId, customerId: params.customerId, actorUser: auth.user }) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/customers/:customerId/erase', summary: 'Erase one customer\'s personal data (cannot be undone)', tags: ['Privacy'], permission: 'privacy.manage',
      body: v.object({ confirm: v.oneOf(['ERASE']) }),
      async handler({ auth, tenant, params }) { return { body: await retention.eraseCustomer({ businessId: tenant.businessId, customerId: params.customerId, actorUser: auth.user }) }; },
    },
  ];
}
