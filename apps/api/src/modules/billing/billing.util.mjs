import { BILL_UNITS, METERS } from '../../common/platform.mjs';

export { addDaysIso, addMonthsIso } from '../../common/dates.mjs';

/** Raw ledger quantity -> the unit a plan prices, rounded up once for the whole period. */
export const billableUnits = (meterId, raw) => Math.ceil(Math.max(raw, 0) / METERS[meterId].divisor);
export const unitLabel = (unit) => BILL_UNITS[unit]?.label ?? unit;

/** The price a subscription pays per period: a negotiated override wins over the plan price. */
export const effectivePriceMinor = (subscription, plan) => subscription.price_override_minor ?? plan.price_minor;

export const publicPlan = (p) => p && ({
  id: p.id, key: p.key, version: p.version, name: p.name, description: p.description, status: p.status, isPublic: p.is_public, priceMinor: p.price_minor, currency: p.currency, trialDays: p.trial_days,
  included: p.included, overageMinor: p.overage_minor, limits: p.limits, features: p.features, sortOrder: p.sort_order, createdAt: p.created_at,
});
