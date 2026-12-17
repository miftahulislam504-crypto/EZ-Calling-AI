import { AppError, v } from '../../common/platform.mjs';

const name = v.string({ min: 2, max: 80 });

export function businessesRoutes({ services, config }) {
  const { businesses } = services;
  const lookup = (id) => { const b = businesses.get(id); if (!b) throw new AppError('NOT_FOUND', 'Workspace not found'); return b; };

  return [
    {
      method: 'GET', path: '/businesses', summary: 'List the workspaces the signed-in user belongs to', tags: ['Workspaces'],
      async handler({ auth }) {
        const items = services.members.listForUser(auth.user.id)
          .map((m) => ({ ...businesses.toPublic(businesses.get(m.business_id)), role: m.role }));
        return { body: { items } };
      },
    },
    {
      method: 'POST', path: '/businesses', summary: 'Create a workspace; the creator becomes its owner', tags: ['Workspaces'],
      body: v.object({ name, timezone: v.optional(v.timezone()), locale: v.optional(v.locale()) }),
      async handler({ auth, body }) {
        if (auth.user.platform_role !== 'super_admin' && config.auth.registrationMode !== 'open') {
          throw new AppError('FORBIDDEN', 'Workspace creation is limited to platform administrators');
        }
        const business = await businesses.create({ user: auth.user, name: body.name, timezone: body.timezone ?? 'Asia/Dhaka', locale: body.locale ?? 'bn-BD', sessionId: auth.session.id });
        return { status: 201, body: { business: { ...businesses.toPublic(business), role: 'business_owner' } } };
      },
    },
    {
      method: 'GET', path: '/businesses/:businessId', summary: 'Get a workspace', tags: ['Workspaces'], permission: 'business.read',
      async handler({ tenant }) { return { body: { business: { ...businesses.toPublic(tenant.business), role: tenant.role } } }; },
    },
    {
      method: 'PATCH', path: '/businesses/:businessId', summary: 'Update workspace name, timezone or locale', tags: ['Workspaces'], permission: 'business.update',
      body: v.object({ name: v.optional(name), timezone: v.optional(v.timezone()), locale: v.optional(v.locale()) }),
      async handler({ auth, tenant, body }) {
        if (Object.keys(body).length === 0) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: '(root)', message: 'provide at least one field to change' }] });
        const updated = await businesses.update(tenant.businessId, body, auth.user);
        return { body: { business: { ...businesses.toPublic(updated), role: tenant.role } } };
      },
    },
    {
      method: 'GET', path: '/admin/businesses', summary: 'List every workspace on the platform', tags: ['Platform administration'], platformPermission: 'platform.businesses.read',
      async handler() {
        return { body: { items: businesses.listAll().map((b) => ({ ...businesses.toPublic(b), memberCount: services.members.countForBusiness(b.id) })) } };
      },
    },
    ...['suspend', 'reactivate'].map((verb) => ({
      method: 'POST', path: `/admin/businesses/:targetBusinessId/${verb}`, summary: `${verb[0].toUpperCase()}${verb.slice(1)} a workspace`, tags: ['Platform administration'], platformPermission: 'platform.businesses.manage',
      async handler({ auth, params }) {
        lookup(params.targetBusinessId);
        const row = await businesses.setStatus(params.targetBusinessId, verb === 'suspend' ? 'suspended' : 'active', auth.user);
        return { body: { business: businesses.toPublic(row) } };
      },
    })),
  ];
}
