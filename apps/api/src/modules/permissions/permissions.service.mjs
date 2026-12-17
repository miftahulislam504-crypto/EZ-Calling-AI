import { AppError, ROLE_PERMISSIONS, ROLES, PLATFORM_PERMISSIONS, isPrivilegedRole, roleHasPermission } from '../../common/platform.mjs';

/**
 * Authorization and tenant guard (plan sections 4.1 and 15.1). Runs on every request after authentication,
 * on the server, whatever the dashboard shows. Rules:
 *  - a business route needs an active membership; non-members get 404 so workspaces cannot be discovered
 *  - the role must hold the permission declared on the route
 *  - suspended workspaces are blocked
 *  - privileged roles must have two-step verification enabled when the policy is on
 */
export function createPermissionsService({ config, services, metrics }) {
  const denied = metrics.counter('authz_denied_total', 'Requests denied by authorization', ['reason']);

  const requireMfaIfPrivileged = (privileged, user) => {
    if (config.auth.requireMfaForPrivileged && privileged && !services.auth.mfa.isEnabled(user.id)) {
      denied.inc({ reason: 'mfa_enrollment_required' });
      throw new AppError('MFA_ENROLLMENT_REQUIRED');
    }
  };

  const service = {
    /** Whether this user must enrol in two-step verification before using privileged features. */
    mfaEnrollmentRequired(user, memberships) {
      if (!config.auth.requireMfaForPrivileged) return false;
      const privileged = user.platform_role === 'super_admin' || memberships.some((m) => isPrivilegedRole(m.role));
      return privileged && !services.auth.mfa.isEnabled(user.id);
    },

    permissionsFor(user, role) {
      const set = new Set(role ? ROLE_PERMISSIONS[role] ?? [] : []);
      if (user.platform_role === 'super_admin') for (const p of PLATFORM_PERMISSIONS) set.add(p);
      return [...set].sort();
    },

    /** @returns {Promise<null | { businessId: string, role: string, member: any, business: any }>} */
    async authorize({ auth, route, params }) {
      if (route.platformPermission) {
        const allowed = auth.user.platform_role === 'super_admin' && roleHasPermission(ROLES.PLATFORM_SUPER_ADMIN, route.platformPermission);
        if (!allowed) {
          denied.inc({ reason: 'platform_permission' });
          await services.audit.record({ actor: { userId: auth.user.id }, action: 'authz.denied', outcome: 'denied', metadata: { permission: route.platformPermission } });
          throw new AppError('FORBIDDEN');
        }
        requireMfaIfPrivileged(true, auth.user);
        return null;
      }
      if (route.permission) {
        const businessId = params.businessId;
        const member = services.members.getActive(auth.user.id, businessId);
        const business = member ? services.businesses.get(businessId) : null;
        if (!member || !business) { denied.inc({ reason: 'not_a_member' }); throw new AppError('NOT_FOUND', 'Workspace not found'); }
        if (business.status === 'suspended') { denied.inc({ reason: 'suspended' }); throw new AppError('BUSINESS_SUSPENDED'); }
        if (!roleHasPermission(member.role, route.permission)) {
          denied.inc({ reason: 'role_permission' });
          await services.audit.record({ businessId, actor: { userId: auth.user.id }, action: 'authz.denied', outcome: 'denied', metadata: { permission: route.permission, role: member.role } });
          throw new AppError('FORBIDDEN');
        }
        requireMfaIfPrivileged(isPrivilegedRole(member.role), auth.user);
        return { businessId, role: member.role, member, business };
      }
      return null;
    },
  };
  return service;
}
