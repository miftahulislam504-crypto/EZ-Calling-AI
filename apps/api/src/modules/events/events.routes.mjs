import { ENVIRONMENTS, EVENT_STATUSES, INBOUND_EVENTS, toJsonSchema, v } from '../../common/platform.mjs';
import { envelopeSchema } from '../../common/event-schemas.mjs';

export function eventsRoutes({ services }) {
  const { events } = services;
  return [
    {
      // Integration API: a website or business system sends an event.
      method: 'POST', path: '/events', summary: 'Submit a business event', tags: ['Integration API'], auth: 'apikey', scope: 'events:write',
      requestSchema: toJsonSchema(envelopeSchema),
      async handler({ apiAuth, body, rawBody, req, correlationId }) {
        const idempotencyKey = events.idempotencyKeyFrom(req.headers['idempotency-key']);
        await events.verifyRequestSignature(apiAuth, rawBody, req.headers['x-vap-signature']);
        return events.ingestEnvelope(apiAuth, { body, correlationId, idempotencyKey });
      },
    },
    {
      method: 'GET', path: '/businesses/:businessId/events', summary: 'Integration event log', tags: ['Events'], permission: 'events.read',
      query: v.object({
        status: v.optional(v.oneOf(EVENT_STATUSES)), type: v.optional(v.oneOf(Object.keys(INBOUND_EVENTS))), websiteId: v.optional(v.uuid()), environment: v.optional(v.oneOf(ENVIRONMENTS)),
        search: v.optional(v.string({ max: 100 })), limit: v.optional(v.integer({ min: 1, max: 100 })), cursor: v.optional(v.string({ max: 300 })),
      }),
      async handler({ tenant, query }) { return { body: { ...events.list(tenant.businessId, query), summary: events.stats(tenant.businessId) } }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/events/:eventId', summary: 'Event detail with masked payload (recorded as access to personal data)', tags: ['Events'], permission: 'events.read',
      async handler({ auth, tenant, params }) { return { body: await events.detail({ businessId: tenant.businessId, id: params.eventId, actorUser: auth.user }) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/events/:eventId/replay', summary: 'Re-run processing for a stored event (audited)', tags: ['Events'], permission: 'integrations.manage',
      async handler({ auth, tenant, params }) { return { body: await events.replay({ businessId: tenant.businessId, eventId: params.eventId, actorUser: auth.user }) }; },
    },
  ];
}
