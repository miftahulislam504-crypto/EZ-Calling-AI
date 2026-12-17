import { BUSINESS_ROLES, v } from '../../common/platform.mjs';

export function invitationsRoutes({ services }) {
  const inv = () => services.invitations;
  const role = v.oneOf(BUSINESS_ROLES);
  const token = v.string({ min: 20, max: 80 });
  return [
    { method: 'GET', path: '/businesses/:businessId/invitations', summary: 'Pending, accepted and expired invitations', tags: ['Invitations'], permission: 'members.read', async handler({ tenant }) { return { body: { items: inv().list(tenant.businessId) } }; } },
    { method: 'POST', path: '/businesses/:businessId/invitations', summary: 'Invite a person by email (they need not have an account yet)', tags: ['Invitations'], permission: 'members.manage',
      body: v.object({ email: v.email(), role }),
      async handler({ auth, tenant, body }) { return { status: 201, body: await inv().create({ businessId: tenant.businessId, actorUser: auth.user, actorRole: tenant.role, ...body }) }; } },
    { method: 'POST', path: '/businesses/:businessId/invitations/:id/resend', summary: 'Send the invitation again with a new link', tags: ['Invitations'], permission: 'members.manage',
      async handler({ auth, tenant, params }) { return { body: await inv().resend({ businessId: tenant.businessId, id: params.id, actorUser: auth.user }) }; } },
    { method: 'DELETE', path: '/businesses/:businessId/invitations/:id', summary: 'Revoke an invitation', tags: ['Invitations'], permission: 'members.manage',
      async handler({ auth, tenant, params }) { return { body: { invitation: await inv().revoke({ businessId: tenant.businessId, id: params.id, actorUser: auth.user }) } }; } },
    { method: 'POST', path: '/invitations/preview', summary: 'What an invitation link is for (workspace, role, address)', tags: ['Invitations'], auth: 'public', rateLimit: 'auth',
      body: v.object({ token }), async handler({ body }) { return { body: await inv().preview(body.token) }; } },
    { method: 'POST', path: '/invitations/accept', summary: 'Accept an invitation as the signed-in person', tags: ['Invitations'],
      body: v.object({ token }), async handler({ auth, body }) { return { body: await inv().accept({ token: body.token, user: auth.user }) }; } },
    { method: 'POST', path: '/invitations/accept-new', summary: 'Accept an invitation by creating an account', tags: ['Invitations'], auth: 'public', rateLimit: 'auth',
      body: v.object({ token, name: v.string({ min: 1, max: 100 }), password: v.string({ min: 1, max: 200 }) }),
      async handler({ body }) { return { status: 201, body: await inv().acceptNew(body) }; } },
  ];
}
