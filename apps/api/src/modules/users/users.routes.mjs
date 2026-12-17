import { AppError, v } from '../../common/platform.mjs';

const nameSchema = v.string({ min: 1, max: 100 });

export function usersRoutes({ services, db }) {
  const { users, audit } = services;
  const listQuery = v.object({ limit: v.optional(v.integer({ min: 1, max: 100 })), cursor: v.optional(v.string({ max: 200 })), search: v.optional(v.string({ max: 100 })) });

  return [
    {
      method: 'GET', path: '/users/me', summary: 'Get the signed-in user', tags: ['Users'],
      async handler({ auth: a }) { return { body: { user: users.toPublic(a.user) } }; },
    },
    {
      method: 'PATCH', path: '/users/me', summary: 'Update the signed-in user profile', tags: ['Users'],
      body: v.object({ name: nameSchema }),
      async handler({ auth: a, body }) {
        const updated = await db.transaction(async () => {
          const row = users.update(a.user.id, { name: body.name });
          await audit.record({ actor: { userId: a.user.id }, action: 'user.profile.updated', targetType: 'user', targetId: a.user.id });
          return row;
        });
        return { body: { user: users.toPublic(updated) } };
      },
    },
    {
      method: 'GET', path: '/admin/users', summary: 'List all platform users', tags: ['Platform administration'],
      platformPermission: 'platform.users.read', query: listQuery,
      async handler({ query }) {
        const { items, nextCursor } = users.list(query);
        return { body: { items: items.map(users.toPublic), nextCursor } };
      },
    },
    {
      method: 'POST', path: '/admin/users', summary: 'Create a user with a temporary password', tags: ['Platform administration'],
      platformPermission: 'platform.users.manage',
      body: v.object({ email: v.email(), name: nameSchema, password: v.string({ min: 1, max: 256, trim: false }) }),
      async handler({ auth: a, body }) {
        const created = await db.transaction(async () => {
          const user = await users.create({ ...body, mustChangePassword: true });
          await audit.record({ actor: { userId: a.user.id }, action: 'admin.user.created', targetType: 'user', targetId: user.id });
          return user;
        });
        return { status: 201, body: { user: users.toPublic(created) } };
      },
    },
    ...['disable', 'enable'].map((verb) => ({
      method: 'POST', path: `/admin/users/:userId/${verb}`, summary: `${verb[0].toUpperCase()}${verb.slice(1)} a user account`, tags: ['Platform administration'],
      platformPermission: 'platform.users.manage',
      async handler({ auth: a, params }) {
        const { userId } = params;
        const target = users.get(userId);
        if (!target) throw new AppError('NOT_FOUND', 'User not found');
        if (verb === 'disable') {
          if (target.id === a.user.id) throw new AppError('CONFLICT', 'You cannot disable your own account');
          if (target.platform_role === 'super_admin' && users.countActiveSuperAdmins() <= 1) throw new AppError('CONFLICT', 'The last active platform administrator cannot be disabled');
        }
        const updated = await db.transaction(async () => {
          const row = users.update(userId, { status: verb === 'disable' ? 'disabled' : 'active' });
          if (verb === 'disable') await services.auth.sessions.revokeAllForUser(userId, { reason: 'account_disabled' });
          await audit.record({ actor: { userId: a.user.id }, action: `admin.user.${verb}d`, targetType: 'user', targetId: userId });
          return row;
        });
        return { body: { user: users.toPublic(updated) } };
      },
    })),
  ];
}
