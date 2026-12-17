import { AppError, v } from '../../common/platform.mjs';

export function mailRoutes({ services, config }) {
  return [
    { method: 'GET', path: '/admin/mail', summary: 'Recent outgoing email (preview only, links removed)', tags: ['Platform administration'], platformPermission: 'platform.audit.read',
      query: v.object({ status: v.optional(v.oneOf(['queued', 'sent', 'failed', 'suppressed'])), kind: v.optional(v.string({ max: 40 })), limit: v.optional(v.integer({ min: 1, max: 200 })) }),
      async handler({ query }) { return { body: { items: services.mail.list({ status: query.status, kind: query.kind, limit: query.limit ?? 100 }), adapter: services.mail.activeAdapter().name, live: services.mail.isLive() } }; } },
    { method: 'GET', path: '/admin/mail/sandbox', summary: 'What the sandbox mail adapter received, including links (not available in staging or production)', tags: ['Platform administration'], platformPermission: 'platform.audit.read',
      async handler() {
        if (config.strict) throw new AppError('NOT_FOUND');
        return { body: { items: services.mail.sandboxInbox().slice(0, 50).map((m) => ({ id: m.id, to: m.to, kind: m.kind, subject: m.subject, body: m.body, at: m.at })) } };
      } },
  ];
}
