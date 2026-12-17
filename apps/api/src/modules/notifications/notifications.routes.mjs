import { v } from '../../common/platform.mjs';

export function notificationsRoutes({ services }) {
  const n = services.notifications;
  const channel = v.object({ enabled: v.optional(v.boolean()), numbers: v.optional(v.array(v.string({ min: 5, max: 32 }), { max: 5 })) });
  return [
    { method: 'GET', path: '/businesses/:businessId/notifications', summary: 'My notification inbox', tags: ['Notifications'], permission: 'business.read',
      query: v.object({ unreadOnly: v.optional(v.flag()), limit: v.optional(v.integer({ min: 1, max: 100 })), cursor: v.optional(v.string({ max: 300 })) }),
      async handler({ auth, tenant, query }) { return { body: n.list({ businessId: tenant.businessId, userId: auth.user.id, role: tenant.role, ...query }) }; } },
    { method: 'GET', path: '/businesses/:businessId/notifications/unread-count', summary: 'How many notices I have not read', tags: ['Notifications'], permission: 'business.read',
      async handler({ auth, tenant }) { return { body: { unread: n.unreadCount({ businessId: tenant.businessId, userId: auth.user.id, role: tenant.role }) } }; } },
    { method: 'POST', path: '/businesses/:businessId/notifications/read', summary: 'Mark notices as read (all of them when no ids are given)', tags: ['Notifications'], permission: 'business.read',
      body: v.object({ ids: v.optional(v.array(v.uuid(), { max: 100 })) }),
      async handler({ auth, tenant, body }) { return { body: await n.markRead({ businessId: tenant.businessId, userId: auth.user.id, role: tenant.role, ids: body.ids ?? null }) }; } },
    { method: 'GET', path: '/businesses/:businessId/notification-settings', summary: 'Where copies of important notices are sent', tags: ['Notifications'], permission: 'settings.read',
      async handler({ tenant }) { return { body: { settings: n.settings(tenant.businessId) } }; } },
    { method: 'PATCH', path: '/businesses/:businessId/notification-settings', summary: 'Choose staff numbers and addresses for SMS, WhatsApp and email copies', tags: ['Notifications'], permission: 'settings.manage',
      body: v.object({ minSeverityForCopies: v.optional(v.oneOf(['info', 'warning', 'critical'])), sms: v.optional(channel), whatsapp: v.optional(channel), email: v.optional(v.object({ enabled: v.optional(v.boolean()), addresses: v.optional(v.array(v.string({ max: 254 }), { max: 5 })) })) }),
      async handler({ auth, tenant, body }) { return { body: { settings: await n.updateSettings({ businessId: tenant.businessId, actorUser: auth.user, patch: body }) } }; } },
  ];
}
