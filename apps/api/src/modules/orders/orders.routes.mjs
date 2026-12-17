import { AppError, ENVIRONMENTS, ORDER_STATES, toJsonSchema, v } from '../../common/platform.mjs';
import { cancelRequestSchema, orderFullSchema, orderPartialSchema } from '../../common/event-schemas.mjs';

export function ordersRoutes({ services }) {
  const { orders, events } = services;
  const common = async (apiAuth, rawBody, req) => {
    const idempotencyKey = events.idempotencyKeyFrom(req.headers['idempotency-key']);
    await events.verifyRequestSignature(apiAuth, rawBody, req.headers['x-vap-signature']);
    return idempotencyKey;
  };
  const known = (apiAuth, ref) => {
    const order = orders.findByRef(apiAuth, ref);
    if (!order) throw new AppError('NOT_FOUND', 'Order not found for this website and environment');
    return order;
  };
  return [
    {
      method: 'POST', path: '/orders', summary: 'Create or sync an order', tags: ['Integration API'], auth: 'apikey', scope: 'orders:write', requestSchema: toJsonSchema(orderFullSchema),
      async handler({ apiAuth, body, rawBody, req, correlationId }) {
        const idempotencyKey = await common(apiAuth, rawBody, req);
        const ref = typeof body?.order_id === 'string' ? body.order_id.trim() : null;
        const exists = ref ? Boolean(orders.findByRef(apiAuth, ref)) : false;
        return events.ingestOrderCall(apiAuth, { type: exists ? 'order.updated' : 'order.created', data: body, schema: orderFullSchema, hashType: 'order.upsert', correlationId, idempotencyKey, successStatus: (r) => (r.created ? 201 : 200) });
      },
    },
    {
      method: 'PATCH', path: '/orders/:ref', summary: 'Update an order', tags: ['Integration API'], auth: 'apikey', scope: 'orders:write', requestSchema: toJsonSchema(orderPartialSchema),
      async handler({ apiAuth, params, body, rawBody, req, correlationId }) {
        const idempotencyKey = await common(apiAuth, rawBody, req);
        known(apiAuth, params.ref);
        const fields = body && typeof body === 'object' && !Array.isArray(body) ? body : null;
        if (fields && fields.order_id !== undefined && fields.order_id !== params.ref) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'order_id', message: 'must match the order in the URL' }] });
        return events.ingestOrderCall(apiAuth, { type: 'order.updated', data: fields ? { ...fields, order_id: params.ref } : body, correlationId, idempotencyKey, successStatus: () => 200 });
      },
    },
    {
      method: 'POST', path: '/orders/:ref/cancel', summary: 'Cancel an order, or record that the customer asked to cancel', tags: ['Integration API'], auth: 'apikey', scope: 'orders:write',
      body: cancelRequestSchema,
      async handler({ apiAuth, params, body, rawBody, req, correlationId }) {
        const idempotencyKey = await common(apiAuth, rawBody, req);
        known(apiAuth, params.ref);
        return events.ingestOrderCall(apiAuth, { type: body.mode === 'requested' ? 'order.cancellation_requested' : 'order.cancelled', data: { order_id: params.ref, ...(body.reason ? { reason: body.reason } : {}) }, correlationId, idempotencyKey, successStatus: () => 200 });
      },
    },
    {
      method: 'GET', path: '/orders/:ref', summary: 'Read an order', tags: ['Integration API'], auth: 'apikey', scope: 'orders:read',
      async handler({ apiAuth, params }) { return { body: { order: orders.toPublic(known(apiAuth, params.ref)) } }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/orders', summary: 'Orders mirrored from connected websites', tags: ['Orders'], permission: 'events.read',
      query: v.object({
        status: v.optional(v.oneOf(ORDER_STATES)), environment: v.optional(v.oneOf(ENVIRONMENTS)), websiteId: v.optional(v.uuid()), search: v.optional(v.string({ max: 100 })),
        limit: v.optional(v.integer({ min: 1, max: 100 })), cursor: v.optional(v.string({ max: 300 })),
      }),
      async handler({ tenant, query }) { return { body: { ...orders.list(tenant.businessId, query), counts: orders.counts(tenant.businessId, query.environment) } }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/orders/:orderId', summary: 'Order with lifecycle history (recorded as access to personal data)', tags: ['Orders'], permission: 'events.read',
      async handler({ auth, tenant, params }) { return { body: await orders.detail({ businessId: tenant.businessId, orderId: params.orderId, actorUser: auth.user }) }; },
    },
  ];
}
