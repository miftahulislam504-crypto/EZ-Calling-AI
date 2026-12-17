import { AppError, newId, randomToken } from '../../common/platform.mjs';

const slugify = (name) => {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return base.length >= 3 ? base : 'workspace';
};

export function createBusinessesService({ db, clock, services }) {
  const table = db.table('businesses');
  const now = () => clock.now().toISOString();

  const service = {
    get: (id) => table.get(id),

    /** @param {{ user: any, name: string, timezone: string, locale: string, sessionId?: string }} input */
    async create({ user, name, timezone, locale, sessionId }) {
      return db.transaction(async () => {
        const base = slugify(name);
        let business = null;
        for (let attempt = 0; attempt < 6 && !business; attempt += 1) {
          const slug = attempt === 0 ? base : `${base}-${randomToken(3).toLowerCase().replace(/[^a-z0-9]/g, 'x').slice(0, 4)}`;
          if (!table.findOne((b) => b.slug === slug)) {
            const stamp = now();
            business = table.insert({ id: newId(), name, slug, timezone, locale, status: 'active', created_by: user.id, created_at: stamp, updated_at: stamp });
          }
        }
        if (!business) throw new AppError('CONFLICT', 'Could not allocate a unique workspace address. Try a different name');
        services.members.createMembership({ businessId: business.id, userId: user.id, role: 'business_owner', invitedBy: null });
        if (sessionId) await services.auth.sessions.setActiveBusiness(sessionId, business.id);
        await services.audit.record({ businessId: business.id, actor: { userId: user.id }, action: 'business.created', targetType: 'business', targetId: business.id, metadata: { name, timezone, locale } });
        await services.billing.onWorkspaceCreated({ business, user }); // Phase 7: a trial on a SaaS deployment, the internal plan on a private one
        return business;
      });
    },

    async update(businessId, patch, actor) {
      return db.transaction(async () => {
        const before = table.get(businessId);
        const after = table.update(businessId, { ...patch, updated_at: now() });
        const changed = Object.fromEntries(Object.keys(patch).filter((k) => before[k] !== patch[k]).map((k) => [k, { from: before[k], to: patch[k] }]));
        await services.audit.record({ businessId, actor: { userId: actor.id }, action: 'business.updated', targetType: 'business', targetId: businessId, metadata: { changed } });
        return after;
      });
    },

    async setStatus(businessId, status, actor) {
      return db.transaction(async () => {
        const target = table.get(businessId);
        if (!target) throw new AppError('NOT_FOUND', 'Workspace not found');
        const row = table.update(businessId, { status, updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actor.id }, action: status === 'suspended' ? 'business.suspended' : 'business.reactivated', targetType: 'business', targetId: businessId });
        await services.audit.record({ actor: { userId: actor.id }, action: `admin.business.${status === 'suspended' ? 'suspended' : 'reactivated'}`, targetType: 'business', targetId: businessId });
        return row;
      });
    },

    listAll: () => table.find().sort((a, b) => a.created_at.localeCompare(b.created_at)),

    toPublic: (b) => ({ id: b.id, name: b.name, slug: b.slug, timezone: b.timezone, locale: b.locale, status: b.status, createdAt: b.created_at, updatedAt: b.updated_at }),
  };
  return service;
}
