import { v } from '../../common/platform.mjs';

export function deadLettersRoutes({ services }) {
  const { deadLetters } = services;
  return [
    {
      method: 'GET', path: '/businesses/:businessId/dead-letters', summary: 'List events that failed processing or delivery', tags: ['Events'], permission: 'events.read',
      query: v.object({ status: v.optional(v.oneOf(['open', 'replayed', 'dismissed'])), source: v.optional(v.oneOf(['ingestion', 'outbox', 'webhook_delivery'])), limit: v.optional(v.integer({ min: 1, max: 100 })), cursor: v.optional(v.string({ max: 300 })) }),
      async handler({ tenant, query }) { return { body: deadLetters.list(tenant.businessId, query) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/dead-letters/:deadLetterId/replay', summary: 'Replay a dead-lettered item (audited)', tags: ['Events'], permission: 'integrations.manage',
      async handler({ auth, tenant, params }) { return { body: await deadLetters.replay({ businessId: tenant.businessId, id: params.deadLetterId, actorUser: auth.user }) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/dead-letters/:deadLetterId/dismiss', summary: 'Dismiss a dead-lettered item without replaying it (audited)', tags: ['Events'], permission: 'integrations.manage',
      async handler({ auth, tenant, params }) { return { body: { deadLetter: await deadLetters.dismiss({ businessId: tenant.businessId, id: params.deadLetterId, actorUser: auth.user }) } }; },
    },
  ];
}
