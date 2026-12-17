import { v } from '../../common/platform.mjs';

export function contactPolicyRoutes({ services }) {
  const { contactPolicy } = services;
  const hm = v.string({ min: 5, max: 5, pattern: /^([01]\d|2[0-3]):[0-5]\d$/, patternMessage: 'must be a time such as 09:30' });
  return [
    {
      method: 'GET', path: '/businesses/:businessId/contact-policy', summary: 'Quiet hours, contact limits, budget and pause state', tags: ['Contact policy'], permission: 'contactpolicy.read',
      async handler({ tenant }) { return { body: { policy: contactPolicy.toPublic(tenant.businessId), emergencyStop: contactPolicy.emergencyStop() } }; },
    },
    {
      method: 'PATCH', path: '/businesses/:businessId/contact-policy', summary: 'Change the contact policy', tags: ['Contact policy'], permission: 'contactpolicy.manage',
      body: v.object({
        quietStart: v.optional(hm), quietEnd: v.optional(hm), workingHoursEnabled: v.optional(v.boolean()), workingDays: v.optional(v.array(v.integer({ min: 0, max: 6 }), { max: 7 })), workingStart: v.optional(hm), workingEnd: v.optional(hm),
        holidays: v.optional(v.array(v.string({ min: 10, max: 10 }), { max: 120 })), dailyCapPerCustomer: v.optional(v.integer({ min: 1, max: 50 })), weeklyCapPerCustomer: v.optional(v.integer({ min: 1, max: 200 })),
        minGapMinutes: v.optional(v.integer({ min: 0, max: 1440 })), maxConcurrentCalls: v.optional(v.integer({ min: 1, max: 200 })), dailyBudgetMinor: v.optional(v.integer({ min: 0, max: 2_000_000_000 })), requireExplicitConsent: v.optional(v.boolean()),
      }),
      async handler({ auth, tenant, body }) { return { body: { policy: await contactPolicy.update({ businessId: tenant.businessId, actorUser: auth.user, patch: body }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/contact-policy/pause', summary: 'Pause every call of this workspace', tags: ['Contact policy'], permission: 'contactpolicy.manage',
      body: v.object({ reason: v.optional(v.string({ max: 200 })) }),
      async handler({ auth, tenant, body }) { return { body: { policy: await contactPolicy.setPaused({ businessId: tenant.businessId, paused: true, reason: body.reason, actorUser: auth.user }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/contact-policy/resume', summary: 'Resume calls of this workspace', tags: ['Contact policy'], permission: 'contactpolicy.manage',
      async handler({ auth, tenant }) { return { body: { policy: await contactPolicy.setPaused({ businessId: tenant.businessId, paused: false, actorUser: auth.user }) } }; },
    },
    {
      method: 'GET', path: '/admin/emergency-stop', summary: 'Global emergency stop state', tags: ['Platform'], platformPermission: 'platform.businesses.read',
      async handler() { return { body: contactPolicy.emergencyStop() }; },
    },
    {
      method: 'POST', path: '/admin/emergency-stop', summary: 'Turn the global emergency stop on or off. While on, no call starts in any workspace', tags: ['Platform'], platformPermission: 'platform.businesses.manage',
      body: v.object({ enabled: v.boolean(), reason: v.optional(v.string({ max: 200 })) }),
      async handler({ auth, body }) { return { body: await contactPolicy.setEmergencyStop({ enabled: body.enabled, reason: body.reason, actorUser: auth.user }) }; },
    },
  ];
}
