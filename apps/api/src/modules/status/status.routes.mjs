import { INCIDENT_FLOW, MAINTENANCE_FLOW, STATUS_COMPONENTS, STATUS_IMPACTS, v } from '../../common/platform.mjs';

export function statusRoutes({ services }) {
  const st = () => services.status;
  const components = v.array(v.oneOf(Object.keys(STATUS_COMPONENTS)), { min: 1, max: 10 });
  const message = v.string({ min: 3, max: 1000 });
  return [
    { method: 'GET', path: '/public/status', summary: 'Public platform status: components, open incidents, maintenance and recent history', tags: ['Public'], auth: 'public', rateLimit: 'apikey',
      async handler() { return { body: await st().snapshot(), headers: { 'cache-control': 'public, max-age=15' } }; } },
    { method: 'GET', path: '/admin/status/incidents', summary: 'Incidents and maintenance windows', tags: ['Platform administration'], platformPermission: 'platform.status.manage', async handler() { return { body: { items: st().list() } }; } },
    { method: 'POST', path: '/admin/status/incidents', summary: 'Post an incident or schedule maintenance', tags: ['Platform administration'], platformPermission: 'platform.status.manage',
      body: v.object({ title: v.string({ min: 3, max: 160 }), kind: v.optional(v.oneOf(['incident', 'maintenance'])), impact: v.optional(v.oneOf(STATUS_IMPACTS)), components, message, scheduledFor: v.optional(v.datetime()), scheduledUntil: v.optional(v.datetime()) }),
      async handler({ auth, body }) { return { status: 201, body: { incident: await st().create({ ...body, actor: auth.user }) } }; } },
    { method: 'POST', path: '/admin/status/incidents/:incidentId/updates', summary: 'Add an update to an incident and move it along', tags: ['Platform administration'], platformPermission: 'platform.status.manage',
      body: v.object({ status: v.oneOf([...new Set([...INCIDENT_FLOW, ...MAINTENANCE_FLOW])]), message, impact: v.optional(v.oneOf(STATUS_IMPACTS)), components: v.optional(components) }),
      async handler({ auth, params, body }) { return { body: { incident: await st().addUpdate({ id: params.incidentId, ...body, actor: auth.user }) } }; } },
  ];
}
