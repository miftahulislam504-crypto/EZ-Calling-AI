import { INCIDENT_SEVERITIES, v } from '../../common/platform.mjs';

export function alertsRoutes({ services }) {
  const { alerts } = services;
  return [
    {
      method: 'GET', path: '/businesses/:businessId/alerts/rules', summary: 'Alert rules with the thresholds in force', tags: ['Monitor'], permission: 'monitor.read',
      async handler({ tenant }) { return { body: { rules: alerts.rules(tenant.businessId) } }; },
    },
    {
      method: 'PATCH', path: '/businesses/:businessId/alerts/rules', summary: 'Change alert thresholds or switch rules on and off', tags: ['Monitor'], permission: 'monitor.control',
      body: v.object({ rules: v.jsonObject() }),
      async handler({ auth, tenant, body }) { return { body: { rules: await alerts.updateRules({ businessId: tenant.businessId, actorUser: auth.user, rules: body.rules }) } }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/incidents', summary: 'Incidents, newest first', tags: ['Monitor'], permission: 'monitor.read',
      query: v.object({ status: v.optional(v.oneOf(['active', 'open', 'acknowledged', 'resolved'])), source: v.optional(v.oneOf(['alert', 'manual'])), limit: v.optional(v.integer({ min: 1, max: 100 })), cursor: v.optional(v.string({ max: 300 })) }),
      async handler({ tenant, query }) { return { body: alerts.list(tenant.businessId, query) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/incidents/timeline', summary: 'Incident timeline: incident changes and operator actions', tags: ['Monitor'], permission: 'monitor.read',
      query: v.object({ limit: v.optional(v.integer({ min: 1, max: 100 })) }),
      async handler({ tenant, query }) { return { body: alerts.timeline(tenant.businessId, query) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/incidents', summary: 'Open an incident by hand', tags: ['Monitor'], permission: 'monitor.control',
      body: v.object({ title: v.string({ min: 3, max: 120 }), severity: v.optional(v.oneOf(INCIDENT_SEVERITIES)), summary: v.optional(v.string({ max: 500 })) }),
      async handler({ auth, tenant, body }) { return { status: 201, body: { incident: await alerts.openManual({ businessId: tenant.businessId, actorUser: auth.user, ...body }) } }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/incidents/:incidentId', summary: 'One incident with its timeline', tags: ['Monitor'], permission: 'monitor.read',
      async handler({ tenant, params }) { const d = alerts.detail(tenant.businessId, params.incidentId); return d ? { body: d } : { status: 404, body: { error: { code: 'NOT_FOUND', message: 'Incident not found' } } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/incidents/:incidentId/acknowledge', summary: 'Acknowledge an incident', tags: ['Monitor'], permission: 'monitor.control',
      async handler({ auth, tenant, params }) { return { body: { incident: await alerts.acknowledge({ businessId: tenant.businessId, actorUser: auth.user, id: params.incidentId }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/incidents/:incidentId/notes', summary: 'Add a note to an incident', tags: ['Monitor'], permission: 'monitor.control',
      body: v.object({ message: v.string({ min: 1, max: 500 }) }),
      async handler({ auth, tenant, params, body }) { return { body: await alerts.note({ businessId: tenant.businessId, actorUser: auth.user, id: params.incidentId, message: body.message }) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/incidents/:incidentId/resolve', summary: 'Resolve an incident', tags: ['Monitor'], permission: 'monitor.control',
      body: v.object({ message: v.optional(v.string({ max: 500 })) }),
      async handler({ auth, tenant, params, body }) { return { body: { incident: await alerts.resolve({ businessId: tenant.businessId, actorUser: auth.user, id: params.incidentId, message: body.message ?? null }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/incidents/:incidentId/reopen', summary: 'Reopen a resolved incident', tags: ['Monitor'], permission: 'monitor.control',
      async handler({ auth, tenant, params }) { return { body: { incident: await alerts.reopen({ businessId: tenant.businessId, actorUser: auth.user, id: params.incidentId }) } }; },
    },
  ];
}
