export function auditRoutes({ services }) {
  const { audit } = services;
  return [
    {
      method: 'GET', path: '/businesses/:businessId/audit-logs', summary: 'List audit entries for a workspace', tags: ['Audit'],
      permission: 'audit.read', query: audit.querySchema,
      async handler({ params, query }) {
        const { items, nextCursor } = audit.list(params.businessId, query);
        return { body: { items: items.map(audit.toPublic), nextCursor } };
      },
    },
    {
      method: 'GET', path: '/businesses/:businessId/audit-logs/verify', summary: 'Verify the integrity of the workspace audit chain', tags: ['Audit'],
      permission: 'audit.verify',
      async handler({ params }) { return { body: audit.verify(params.businessId) }; },
    },
    {
      method: 'GET', path: '/admin/audit-logs', summary: 'List platform-level audit entries', tags: ['Platform administration'],
      platformPermission: 'platform.audit.read', query: audit.querySchema,
      async handler({ query }) {
        const { items, nextCursor } = audit.list(null, query);
        return { body: { items: items.map(audit.toPublic), nextCursor, integrity: audit.verify(null) } };
      },
    },
  ];
}
