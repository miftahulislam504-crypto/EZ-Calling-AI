import { BUSINESS_ROLES, ROLE_DESCRIPTIONS, ROLE_LABELS, ROLE_PERMISSIONS, ROLES, canManageRole, v } from '../../common/platform.mjs';

export function membersRoutes({ services }) {
  const { members } = services;
  const role = v.oneOf(BUSINESS_ROLES);

  return [
    {
      method: 'GET', path: '/roles', summary: 'Role catalog with permissions', tags: ['Members'],
      async handler() {
        const items = [ROLES.PLATFORM_SUPER_ADMIN, ...BUSINESS_ROLES].map((r) => ({
          role: r, label: ROLE_LABELS[r], description: ROLE_DESCRIPTIONS[r], scope: r === ROLES.PLATFORM_SUPER_ADMIN ? 'platform' : 'business', permissions: ROLE_PERMISSIONS[r],
        }));
        return { body: { items } };
      },
    },
    {
      method: 'GET', path: '/businesses/:businessId/members', summary: 'List workspace members', tags: ['Members'], permission: 'members.read',
      query: v.object({ search: v.optional(v.string({ max: 100 })), role: v.optional(role) }),
      async handler({ tenant, query }) {
        return { body: { items: members.listForBusiness(tenant.businessId, query), assignableRoles: BUSINESS_ROLES.filter((r) => canManageRole(tenant.role, r)) } };
      },
    },
    {
      method: 'POST', path: '/businesses/:businessId/members', summary: 'Add an existing user to the workspace', tags: ['Members'], permission: 'members.manage',
      body: v.object({ email: v.email(), role }),
      async handler({ auth, tenant, body }) {
        const member = await members.add({ businessId: tenant.businessId, actorUser: auth.user, actorRole: tenant.role, ...body });
        return { status: 201, body: { member } };
      },
    },
    {
      method: 'PATCH', path: '/businesses/:businessId/members/:memberId', summary: 'Change a member role', tags: ['Members'], permission: 'members.manage',
      body: v.object({ role }),
      async handler({ auth, tenant, params, body }) {
        return { body: { member: await members.changeRole({ businessId: tenant.businessId, memberId: params.memberId, actorUser: auth.user, actorRole: tenant.role, role: body.role }) } };
      },
    },
    {
      method: 'DELETE', path: '/businesses/:businessId/members/:memberId', summary: 'Remove a member from the workspace', tags: ['Members'], permission: 'members.manage',
      async handler({ auth, tenant, params }) {
        return { body: await members.remove({ businessId: tenant.businessId, memberId: params.memberId, actorUser: auth.user, actorRole: tenant.role }) };
      },
    },
    {
      method: 'POST', path: '/businesses/:businessId/leave', summary: 'Leave the workspace', tags: ['Members'], permission: 'business.read',
      async handler({ auth, tenant }) { return { body: await members.leave({ businessId: tenant.businessId, actorUser: auth.user }) }; },
    },
  ];
}
