import { AppError, BUSINESS_ROLES, canManageRole, newId } from '../../common/platform.mjs';

export function createMembersService({ db, clock, services }) {
  const table = db.table('business_members');
  const now = () => clock.now().toISOString();

  /** Tenant-scoped lookup: a member id from another workspace is simply "not found". */
  const inBusiness = (businessId, memberId) => {
    const row = table.get(memberId);
    return row && row.business_id === businessId ? row : null;
  };
  const activeOwners = (businessId) => table.count((m) => m.business_id === businessId && m.role === 'business_owner' && m.status === 'active');

  const service = {
    getActive: (userId, businessId) => table.findOne((m) => m.user_id === userId && m.business_id === businessId && m.status === 'active'),
    listForUser: (userId) => table.find((m) => m.user_id === userId && m.status === 'active').sort((a, b) => a.created_at.localeCompare(b.created_at)),
    countForBusiness: (businessId) => table.count((m) => m.business_id === businessId && m.status === 'active'),

    createMembership({ businessId, userId, role, invitedBy }) {
      const stamp = now();
      return table.insert({ id: newId(), business_id: businessId, user_id: userId, role, status: 'active', invited_by: invitedBy, created_at: stamp, updated_at: stamp });
    },

    /** @param {string} businessId @param {{ search?: string, role?: string }} [filters] */
    listForBusiness(businessId, { search, role } = {}) {
      let rows = table.find((m) => m.business_id === businessId && m.status === 'active');
      if (role) rows = rows.filter((m) => m.role === role);
      let result = rows.map((m) => ({ m, u: services.users.get(m.user_id) })).filter(({ u }) => u);
      if (search) { const s = search.toLowerCase(); result = result.filter(({ u }) => u.email_normalized.includes(s) || u.name.toLowerCase().includes(s)); }
      return result.sort((a, b) => a.m.created_at.localeCompare(b.m.created_at)).map(({ m, u }) => service.toPublic(m, u));
    },

    async add({ businessId, actorUser, actorRole, email, role }) {
      if (!canManageRole(actorRole, role)) throw new AppError('FORBIDDEN', 'You cannot assign this role');
      return db.transaction(async () => {
        const user = services.users.findByEmail(email);
        if (!user || user.status !== 'active') throw new AppError('NOT_FOUND', 'No active account exists for that email. Ask a platform administrator to create it first');
        if (service.getActive(user.id, businessId)) throw new AppError('CONFLICT', 'This person is already a member of the workspace');
        services.billing.assertLimit(businessId, 'seats', 1);
        const row = service.createMembership({ businessId, userId: user.id, role, invitedBy: actorUser.id });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'member.added', targetType: 'member', targetId: row.id, metadata: { userId: user.id, role } });
        return service.toPublic(row, user);
      });
    },

    async changeRole({ businessId, memberId, actorUser, actorRole, role }) {
      return db.transaction(async () => {
        const target = inBusiness(businessId, memberId);
        if (!target || target.status !== 'active') throw new AppError('NOT_FOUND', 'Member not found');
        if (target.user_id === actorUser.id) throw new AppError('CONFLICT', 'You cannot change your own role');
        if (!canManageRole(actorRole, target.role) || !canManageRole(actorRole, role)) throw new AppError('FORBIDDEN', 'You cannot change this role');
        if (target.role === role) return service.toPublic(target, services.users.get(target.user_id));
        if (target.role === 'business_owner' && activeOwners(businessId) <= 1) throw new AppError('CONFLICT', 'A workspace must keep at least one owner');
        const row = table.update(memberId, { role, updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'member.role_changed', targetType: 'member', targetId: memberId, metadata: { userId: target.user_id, from: target.role, to: role } });
        return service.toPublic(row, services.users.get(row.user_id));
      });
    },

    async remove({ businessId, memberId, actorUser, actorRole }) {
      return db.transaction(async () => {
        const target = inBusiness(businessId, memberId);
        if (!target || target.status !== 'active') throw new AppError('NOT_FOUND', 'Member not found');
        if (target.user_id === actorUser.id) throw new AppError('CONFLICT', 'Use "leave workspace" to remove yourself');
        if (!canManageRole(actorRole, target.role)) throw new AppError('FORBIDDEN', 'You cannot remove this member');
        table.delete(memberId);
        await services.auth.sessions.clearActiveBusiness(target.user_id, businessId);
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'member.removed', targetType: 'member', targetId: memberId, metadata: { userId: target.user_id, role: target.role } });
        return { removed: true };
      });
    },

    async leave({ businessId, actorUser }) {
      return db.transaction(async () => {
        const mine = service.getActive(actorUser.id, businessId);
        if (!mine) throw new AppError('NOT_FOUND', 'Membership not found');
        if (mine.role === 'business_owner' && activeOwners(businessId) <= 1) throw new AppError('CONFLICT', 'The last owner cannot leave. Transfer ownership first');
        table.delete(mine.id);
        await services.auth.sessions.clearActiveBusiness(actorUser.id, businessId);
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'member.left', targetType: 'member', targetId: mine.id, metadata: { role: mine.role } });
        return { left: true };
      });
    },

    toPublic: (m, u) => ({ id: m.id, userId: m.user_id, email: u?.email ?? null, name: u?.name ?? null, role: m.role, status: m.status, createdAt: m.created_at, lastLoginAt: u?.last_login_at ?? null }),
  };
  return service;
}
