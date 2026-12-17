import { SANDBOX_SCENARIOS, v } from '../../common/platform.mjs';

export function campaignsRoutes({ services }) {
  const { campaigns } = services; // the calls service is created later, so it is looked up when the route runs
  return [
    {
      method: 'GET', path: '/businesses/:businessId/campaigns', summary: 'Campaigns (the order confirmation campaign of each environment)', tags: ['Campaigns'], permission: 'campaigns.read',
      async handler({ tenant }) {
        const items = await campaigns.list(tenant.businessId);
        return { body: { items: items.map((c) => ({ ...c, readiness: campaigns.readiness(tenant.businessId, campaigns.get(tenant.businessId, c.id)) })) } };
      },
    },
    {
      method: 'PATCH', path: '/businesses/:businessId/campaigns/:campaignId', summary: 'Change the delay, retry policy, spoken details and transfer number', tags: ['Campaigns'], permission: 'campaigns.manage',
      body: v.object({
        delayMinutes: v.optional(v.integer({ min: 0, max: 10_080 })), maxAttempts: v.optional(v.integer({ min: 1, max: 10 })),
        retryGaps: v.optional(v.jsonObject({ maxBytes: 300, maxDepth: 2 })), essential: v.optional(v.boolean()), greeting: v.optional(v.string({ min: 1, max: 60 })), spokenName: v.optional(v.string({ max: 80 })),
        transferNumber: v.optional(v.string({ max: 32 })), callerId: v.optional(v.string({ max: 32 })), voiceId: v.optional(v.string({ max: 60 })), playTestNotice: v.optional(v.boolean()), priority: v.optional(v.oneOf(['high', 'normal', 'low'])), providerAccountId: v.optional(v.uuid()),
      }),
      async handler({ auth, tenant, params, body }) { return { body: { campaign: await campaigns.update({ businessId: tenant.businessId, actorUser: auth.user, id: params.campaignId, patch: body }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/campaigns/:campaignId/status', summary: 'Activate, pause or move a campaign back to draft', tags: ['Campaigns'], permission: 'campaigns.manage',
      body: v.object({ status: v.oneOf(['active', 'paused', 'draft']) }),
      async handler({ auth, tenant, params, body }) { return { body: { campaign: await campaigns.setStatus({ businessId: tenant.businessId, actorUser: auth.user, id: params.campaignId, status: body.status }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/campaigns/:campaignId/test-call', summary: 'Place a test call with a sample order. The sandbox simulates it; a live call goes to the number you give and needs your confirmation that it is your own', tags: ['Campaigns'], permission: 'campaigns.manage',
      body: v.object({ phone: v.string({ min: 3, max: 32 }), scenario: v.optional(v.oneOf(SANDBOX_SCENARIOS)), ownNumber: v.optional(v.boolean()) }),
      async handler({ auth, tenant, params, body }) { return { status: 201, body: { call: await services.calls.testCall({ businessId: tenant.businessId, campaignId: params.campaignId, actorUser: auth.user, ...body }) } }; },
    },
  ];
}
