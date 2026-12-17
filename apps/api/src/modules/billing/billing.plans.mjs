import { AppError, BILL_UNIT_IDS, DEFAULT_PLANS, FEATURE_KEYS, LIMIT_KEYS, NON_SELECTABLE_PLAN_KEYS, newId } from '../../common/platform.mjs';
import { publicPlan } from './billing.util.mjs';

/**
 * The plan catalog (plan section 14: Starter, Growth, Business, free trial). A plan is never edited in place: publishing a change writes a new
 * version and retires the old one, so a workspace keeps the price and quotas it signed up for until it is moved to a newer version on purpose.
 */
export function createPlansService(core) {
  const { db, clock } = core;
  const table = db.table('plans');
  const now = () => clock.now().toISOString();

  const byKeyDesc = (key) => table.find((p) => p.key === key).sort((a, b) => b.version - a.version);
  const checkMap = (value, allowed, path, kind, errors) => {
    if (value === undefined) return {};
    for (const [k, x] of Object.entries(value)) {
      if (!allowed.includes(k)) errors.push({ path: `${path}.${k}`, message: 'is not a known name' });
      else if (kind === 'bool' ? typeof x !== 'boolean' : !(Number.isInteger(x) && x >= 0) && !(x === null && path !== 'overageMinor')) errors.push({ path: `${path}.${k}`, message: kind === 'bool' ? 'must be true or false' : 'must be a whole number of at least 0 (or null for unlimited)' });
    }
    return value;
  };

  const service = {
    toPublic: publicPlan,
    selectable: (p) => Boolean(p) && p.status === 'active' && p.is_public && !NON_SELECTABLE_PLAN_KEYS.includes(p.key),
    get: (id) => table.get(id),
    latest: (key) => byKeyDesc(key).find((p) => p.status === 'active') ?? null,

    /** Plans a business can choose from: the newest active version of each public plan except the trial and the internal plan. */
    catalog({ includeTrial = false } = {}) {
      const keys = [...new Set(table.find().map((p) => p.key))];
      return keys.map((k) => service.latest(k)).filter((p) => p && p.is_public && (includeTrial || !NON_SELECTABLE_PLAN_KEYS.includes(p.key))).sort((a, b) => a.sort_order - b.sort_order).map(publicPlan);
    },
    listAllVersions: () => table.find().sort((a, b) => a.sort_order - b.sort_order || a.key.localeCompare(b.key) || b.version - a.version).map(publicPlan),

    /** Insert the default plans that do not exist yet. Safe to run on every start. */
    async seed() {
      await db.transaction(async () => {
        for (const d of DEFAULT_PLANS) {
          if (table.findOne((p) => p.key === d.key)) continue;
          table.insert({ id: newId(), key: d.key, version: 1, name: d.name, description: d.description, status: 'active', is_public: d.isPublic, price_minor: d.priceMinor, currency: 'BDT', trial_days: d.trialDays, included: d.included, overage_minor: d.overageMinor, limits: d.limits, features: d.features, sort_order: d.sortOrder, created_by: null, created_at: now() });
        }
      });
    },

    /** Publish a plan: a new key becomes version 1, an existing key gets the next version and the previous one is retired. */
    async publish(input, actor) {
      const errors = [];
      if (!/^[a-z][a-z0-9_-]{1,29}$/.test(input.key)) errors.push({ path: 'key', message: 'use 2 to 30 lowercase letters, digits, dashes or underscores, starting with a letter' });
      const included = checkMap(input.included, BILL_UNIT_IDS, 'included', 'int', errors);
      const overageMinor = checkMap(input.overageMinor, BILL_UNIT_IDS, 'overageMinor', 'int', errors);
      const limits = checkMap(input.limits, Object.keys(LIMIT_KEYS), 'limits', 'int', errors);
      const features = checkMap(input.features, Object.keys(FEATURE_KEYS), 'features', 'bool', errors);
      if (errors.length) throw new AppError('VALIDATION_FAILED', undefined, { details: errors });
      return db.transaction(async () => {
        const previous = byKeyDesc(input.key);
        const base = previous[0] ?? null;
        if (base && (input.key === 'trial' || input.key === 'internal') && input.priceMinor > 0) throw new AppError('CONFLICT', 'The trial and internal plans cannot have a price');
        const row = table.insert({
          id: newId(), key: input.key, version: (base?.version ?? 0) + 1, name: input.name ?? base?.name ?? input.key, description: input.description ?? base?.description ?? null, status: 'active', is_public: input.isPublic ?? base?.is_public ?? true,
          price_minor: input.priceMinor ?? base?.price_minor ?? 0, currency: 'BDT', trial_days: input.trialDays ?? base?.trial_days ?? 0, included: { ...(base?.included ?? {}), ...included }, overage_minor: { ...(base?.overage_minor ?? {}), ...overageMinor },
          limits: { ...(base?.limits ?? {}), ...limits }, features: { ...(base?.features ?? {}), ...features }, sort_order: input.sortOrder ?? base?.sort_order ?? 50, created_by: actor.id, created_at: now(),
        });
        for (const p of previous.filter((x) => x.status === 'active')) table.update(p.id, { status: 'retired' });
        await core.services.audit.record({ actor: { userId: actor.id }, action: 'admin.plan.published', targetType: 'plan', targetId: row.id, metadata: { key: row.key, version: row.version, priceMinor: row.price_minor } });
        return publicPlan(row);
      });
    },

    /** Take a plan out of the catalog. Workspaces already on it keep it. */
    async retire(key, actor) {
      if (key === 'trial' || key === 'internal') throw new AppError('CONFLICT', 'The trial and internal plans cannot be retired');
      return db.transaction(async () => {
        const active = byKeyDesc(key).filter((p) => p.status === 'active');
        if (!active.length) throw new AppError('NOT_FOUND', 'Plan not found');
        for (const p of active) table.update(p.id, { status: 'retired' });
        await core.services.audit.record({ actor: { userId: actor.id }, action: 'admin.plan.retired', targetType: 'plan', targetId: active[0].id, metadata: { key } });
        return { retired: active.length };
      });
    },
  };
  return service;
}
