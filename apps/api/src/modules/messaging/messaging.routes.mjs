import { v } from '../../common/platform.mjs';

export function messagingRoutes({ services }) {
  const m = services.messaging;
  const channel = v.oneOf(['sms', 'whatsapp']);
  return [
    { method: 'GET', path: '/businesses/:businessId/message-templates', summary: 'SMS and WhatsApp templates', tags: ['Messaging'], permission: 'workflows.read',
      query: v.object({ channel: v.optional(channel), status: v.optional(v.oneOf(['draft', 'approved', 'retired'])) }),
      async handler({ tenant, query }) { return { body: { items: m.listTemplates(tenant.businessId, query), channels: m.channels } }; } },
    { method: 'POST', path: '/businesses/:businessId/message-templates', summary: 'Create a message template (starts as a draft)', tags: ['Messaging'], permission: 'workflows.manage',
      body: v.object({ channel, name: v.string({ min: 2, max: 80 }), body: v.string({ min: 1, max: 480 }), language: v.optional(v.oneOf(['bn', 'en'])) }),
      async handler({ auth, tenant, body }) { return { status: 201, body: { template: await m.createTemplate({ businessId: tenant.businessId, actorUser: auth.user, ...body }) } }; } },
    { method: 'PATCH', path: '/businesses/:businessId/message-templates/:templateId', summary: 'Change a template. New wording needs approval again', tags: ['Messaging'], permission: 'workflows.manage',
      body: v.object({ name: v.optional(v.string({ min: 2, max: 80 })), body: v.optional(v.string({ min: 1, max: 480 })) }),
      async handler({ auth, tenant, params, body }) { return { body: { template: await m.updateTemplate({ businessId: tenant.businessId, actorUser: auth.user, id: params.templateId, patch: body }) } }; } },
    { method: 'POST', path: '/businesses/:businessId/message-templates/:templateId/approve', summary: 'Approve a draft template so workflows can send it', tags: ['Messaging'], permission: 'workflows.publish',
      async handler({ auth, tenant, params }) { return { body: { template: await m.setTemplateStatus({ businessId: tenant.businessId, actorUser: auth.user, id: params.templateId, status: 'approved' }) } }; } },
    { method: 'POST', path: '/businesses/:businessId/message-templates/:templateId/retire', summary: 'Stop a template from being sent', tags: ['Messaging'], permission: 'workflows.publish',
      async handler({ auth, tenant, params }) { return { body: { template: await m.setTemplateStatus({ businessId: tenant.businessId, actorUser: auth.user, id: params.templateId, status: 'retired' }) } }; } },
    { method: 'GET', path: '/businesses/:businessId/messages', summary: 'Message history with delivery result and the reason a message was blocked', tags: ['Messaging'], permission: 'workflows.read',
      query: v.object({ environment: v.optional(v.oneOf(['test', 'live'])), status: v.optional(v.oneOf(['sent', 'failed', 'blocked'])), executionId: v.optional(v.uuid()), limit: v.optional(v.integer({ min: 1, max: 100 })), cursor: v.optional(v.string({ max: 300 })) }),
      async handler({ tenant, query }) { return { body: m.list(tenant.businessId, query) }; } },
  ];
}
