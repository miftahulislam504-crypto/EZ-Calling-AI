import { AppError, CONNECTOR_AUTH_SCHEMES, CONNECTOR_CATEGORIES, CONNECTOR_DELIVERY_STATUSES, CONNECTOR_OUTBOUND_AUTH, CONNECTOR_REQUEST_STATUSES, ENVIRONMENTS, OUTBOUND_EVENTS, v } from '../../common/platform.mjs';

export function connectorsRoutes({ services }) {
  const { connectors } = services;
  const header = v.string({ min: 1, max: 64, pattern: /^[A-Za-z0-9-]+$/, patternMessage: 'may contain letters, digits and -' });
  const auth = v.object({ scheme: v.optional(v.oneOf(CONNECTOR_AUTH_SCHEMES)), header: v.optional(header), encoding: v.optional(v.oneOf(['hex', 'base64'])), prefix: v.optional(v.string({ max: 32 })) });
  const rule = v.jsonObject({ maxBytes: 12_000 });
  const outbound = v.object({
    enabled: v.optional(v.boolean()), url: v.optional(v.string({ max: 500 })), auth: v.optional(v.oneOf(CONNECTOR_OUTBOUND_AUTH)), authHeader: v.optional(v.string({ max: 64 })),
    credential: v.optional(v.string({ max: 500 })), rules: v.optional(v.array(rule, { max: 10 })),
  });
  const name = v.string({ min: 2, max: 80 });
  const page = { limit: v.optional(v.integer({ min: 1, max: 100 })), cursor: v.optional(v.string({ max: 300 })) };
  return [
    {
      // The address another system calls. Authenticated by the connector's own signature or secret, never by a session. The raw body is needed to check the signature.
      method: 'POST', path: '/connector-inbound/:connectorId', summary: 'Inbound address of a connector: a request from a connected CRM, ERP, payment, courier or store system', tags: ['Connectors'], auth: 'public', rateLimit: 'apikey', lenientBody: true,
      async handler({ params, req, body, rawBody, ip, correlationId }) { return connectors.receive({ connectorId: params.connectorId, req, body, rawBody, ip, correlationId }); },
    },
    {
      method: 'GET', path: '/businesses/:businessId/connector-catalog', summary: 'Categories, starter profiles with sample requests, event names and field conversions', tags: ['Connectors'], permission: 'connectors.read',
      async handler() { return { body: connectors.catalog() }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/connectors', summary: 'Connectors of the workspace with their last 24 hours', tags: ['Connectors'], permission: 'connectors.read',
      query: v.object({ environment: v.optional(v.oneOf(ENVIRONMENTS)), includeArchived: v.optional(v.flag()) }),
      async handler({ tenant, query }) { return { body: { items: connectors.list(tenant.businessId, query), stats: connectors.stats(tenant.businessId) } }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/connector-options', summary: 'Connector and event names a workflow trigger can choose from', tags: ['Connectors'], permission: 'workflows.read',
      query: v.object({ environment: v.optional(v.oneOf(ENVIRONMENTS)) }),
      async handler({ tenant, query }) { return { body: { items: connectors.options(tenant.businessId, query.environment) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/connectors', summary: 'Create a connector from a starter profile or from scratch. The inbound secret is shown once', tags: ['Connectors'], permission: 'connectors.manage',
      body: v.object({
        environment: v.oneOf(ENVIRONMENTS), name, profile: v.optional(v.string({ max: 40 })), category: v.optional(v.oneOf(CONNECTOR_CATEGORIES)), direction: v.optional(v.oneOf(['inbound', 'outbound', 'both'])),
        websiteId: v.optional(v.uuid()), auth: v.optional(auth), rules: v.optional(v.array(rule, { max: 20 })), outbound: v.optional(outbound),
      }),
      async handler({ auth: session, tenant, body }) { return { status: 201, body: await connectors.create({ businessId: tenant.businessId, actorUser: session.user, ...body }) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/connectors/:connectorId', summary: 'One connector with its rules and last 24 hours', tags: ['Connectors'], permission: 'connectors.read',
      async handler({ tenant, params }) { return { body: { connector: connectors.get(tenant.businessId, params.connectorId) } }; },
    },
    {
      method: 'PATCH', path: '/businesses/:businessId/connectors/:connectorId', summary: 'Change a connector: name, pause or resume, authentication, rules, sending', tags: ['Connectors'], permission: 'connectors.manage',
      body: v.object({
        name: v.optional(name), status: v.optional(v.oneOf(['active', 'paused'])), category: v.optional(v.oneOf(CONNECTOR_CATEGORIES)), direction: v.optional(v.oneOf(['inbound', 'outbound', 'both'])),
        auth: v.optional(auth), rules: v.optional(v.array(rule, { max: 20 })), outbound: v.optional(outbound),
      }),
      async handler({ auth: session, tenant, params, body }) { return { body: { connector: await connectors.update({ businessId: tenant.businessId, actorUser: session.user, id: params.connectorId, patch: body }) } }; },
    },
    {
      method: 'DELETE', path: '/businesses/:businessId/connectors/:connectorId', summary: 'Archive a connector. Its history stays; it no longer receives or sends', tags: ['Connectors'], permission: 'connectors.manage',
      async handler({ auth: session, tenant, params }) { return { body: { connector: await connectors.archive({ businessId: tenant.businessId, actorUser: session.user, id: params.connectorId }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/connectors/:connectorId/rotate-secret', summary: 'New inbound secret. The old one keeps working for the grace period', tags: ['Connectors'], permission: 'connectors.manage',
      body: v.object({ graceHours: v.optional(v.integer({ min: 0, max: 168 })) }),
      async handler({ auth: session, tenant, params, body }) { return { body: await connectors.rotateSecret({ businessId: tenant.businessId, actorUser: session.user, id: params.connectorId, graceHours: body.graceHours }) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/connectors/:connectorId/test-mapping', summary: 'Try a sample request against the saved rules or rules still being edited. Nothing is created or sent', tags: ['Connectors'], permission: 'connectors.read',
      body: v.object({ headers: v.optional(v.jsonObject({ maxBytes: 4_000 })), body: v.jsonObject({ maxBytes: 65_536 }), rules: v.optional(v.array(rule, { max: 20 })) }),
      async handler({ tenant, params, body }) {
        const connector = connectors.owned(tenant.businessId, params.connectorId);
        if (!connector) throw new AppError('NOT_FOUND', 'Connector not found');
        return { body: connectors.testMapping({ connector, rules: body.rules, headers: body.headers ?? {}, body: body.body }) };
      },
    },
    {
      method: 'POST', path: '/businesses/:businessId/connectors/:connectorId/test-send', summary: 'Send one sample event through the outbound rules and report the answer', tags: ['Connectors'], permission: 'connectors.manage',
      body: v.object({ eventType: v.oneOf(Object.keys(OUTBOUND_EVENTS)) }),
      async handler({ auth: session, tenant, params, body }) { return { body: await connectors.sendTest({ businessId: tenant.businessId, actorUser: session.user, id: params.connectorId, eventType: body.eventType }) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/connector-requests', summary: 'Log of requests received from connected systems', tags: ['Connectors'], permission: 'connectors.read',
      query: v.object({ connectorId: v.optional(v.uuid()), status: v.optional(v.oneOf(CONNECTOR_REQUEST_STATUSES)), search: v.optional(v.string({ max: 100 })), ...page }),
      async handler({ tenant, query }) { return { body: connectors.listRequests(tenant.businessId, query) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/connector-requests/:requestId', summary: 'One received request with its masked body (recorded as access to personal data)', tags: ['Connectors'], permission: 'connectors.read',
      async handler({ auth: session, tenant, params }) { return { body: await connectors.requestDetail({ businessId: tenant.businessId, id: params.requestId, actorUser: session.user }) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/connector-requests/:requestId/replay', summary: 'Run a stored request through the rules again (audited)', tags: ['Connectors'], permission: 'connectors.manage',
      async handler({ auth: session, tenant, params }) { return { body: await connectors.replayRequest({ businessId: tenant.businessId, id: params.requestId, actorUser: session.user }) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/connector-deliveries', summary: 'Log of events sent to connected systems', tags: ['Connectors'], permission: 'connectors.read',
      query: v.object({ connectorId: v.optional(v.uuid()), status: v.optional(v.oneOf(CONNECTOR_DELIVERY_STATUSES)), eventType: v.optional(v.string({ max: 64 })), ...page }),
      async handler({ tenant, query }) { return { body: connectors.listDeliveries(tenant.businessId, query) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/connector-deliveries/:deliveryId/retry', summary: 'Send a stopped delivery again (audited)', tags: ['Connectors'], permission: 'connectors.manage',
      async handler({ auth: session, tenant, params }) { return { body: await connectors.retryDelivery({ businessId: tenant.businessId, id: params.deliveryId, actorUser: session.user }) }; },
    },
  ];
}
