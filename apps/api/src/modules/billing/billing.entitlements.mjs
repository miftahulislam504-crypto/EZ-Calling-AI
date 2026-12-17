import { AppError, FEATURE_KEYS, INTERNAL_PLAN_KEY, LIMIT_KEYS, TRIAL_PLAN_KEY } from '../../common/platform.mjs';

const HOLD_MS = 15 * 60_000;
const MAX_HOLD_MS = 24 * 3_600_000;

/**
 * What a workspace may do under its plan and its verification (plan sections 2.4, 14 and 15). Every gate runs on the server in the place the action
 * happens: before a call is dialled, before a message is sent, before a resource is created. On a private deployment (SAAS_MODE=private) no gate applies.
 */
export function createEntitlementsService(core, parts) {
  const { db, config, services } = core;
  const saas = () => config.saas.mode === 'saas';
  const planOf = (sub) => parts.plans.get(sub.plan_id);

  const service = {
    enforcing: saas,

    /** Current use of every capped resource. */
    counts(businessId) {
      const now = core.clock.now().toISOString();
      return {
        seats: db.table('business_members').count((m) => m.business_id === businessId && m.status === 'active') + db.table('invitations').count((i) => i.business_id === businessId && i.status === 'pending' && i.expires_at > now),
        websites: db.table('websites').count((w) => w.business_id === businessId && w.status !== 'disabled'),
        published_workflows: db.table('workflow_definitions').count((d) => d.business_id === businessId && d.status === 'active'),
        agents: db.table('agents').count((a) => a.business_id === businessId && a.status === 'active'),
      };
    },

    plan(businessId) { const sub = parts.subscriptions.row(businessId); return sub ? { sub, plan: planOf(sub) } : null; },

    /** Refuse to go over a plan limit. `adding` is how many the action would add. */
    assertLimit(businessId, key, adding = 1) {
      if (!saas()) return;
      const found = service.plan(businessId);
      if (!found || found.plan.key === INTERNAL_PLAN_KEY) return;
      const limit = found.plan.limits?.[key];
      if (limit === null || limit === undefined) return;
      const current = service.counts(businessId)[key] ?? 0;
      if (current + adding > limit) throw new AppError('PLAN_LIMIT_REACHED', `Your ${found.plan.name} plan allows ${limit} (${LIMIT_KEYS[key].toLowerCase()}). Upgrade the plan to add more`, { details: { limit: key, allowed: limit, current } });
    },

    assertFeature(businessId, feature) {
      if (!saas()) return;
      const found = service.plan(businessId);
      if (!found || found.plan.key === INTERNAL_PLAN_KEY) return;
      if (!found.plan.features?.[feature]) throw new AppError('FEATURE_NOT_IN_PLAN', `${FEATURE_KEYS[feature] ?? feature} is not part of the ${found.plan.name} plan`, { details: { feature } });
    },

    /** A new live resource (live API key, live provider account) needs an active subscription and a verified business. */
    assertLiveAllowed(businessId, what = 'live resources') {
      if (!saas()) return;
      const found = service.plan(businessId);
      if (!found || found.plan.key === INTERNAL_PLAN_KEY) return;
      if (parts.subscriptions.isRestricted(found.sub)) throw new AppError('SUBSCRIPTION_INACTIVE', `The subscription is ${found.sub.status.replace('_', ' ')}. Choose a plan or settle the invoice to create ${what}`);
      if (!services.onboarding.isVerified(businessId)) throw new AppError('VERIFICATION_REQUIRED', `Get the business verified before creating ${what}. Open Settings, Business profile`);
    },

    /**
     * The gate in front of every live call attempt. Returns { ok } or { ok: false, action: 'hold' | 'cancel', reason, untilMs }.
     * A restriction or a missing verification cancels the call; a used-up quota holds it (it is retried while the owner upgrades or tops up) and
     * cancels it after a day so a customer is not called about an order days later.
     */
    async checkCall({ businessId, environment, callerId = null, activeCalls = 0, callCreatedAt = null, nowMs }) {
      if (!saas() || environment !== 'live') return { ok: true };
      const found = service.plan(businessId);
      if (!found || found.plan.key === INTERNAL_PLAN_KEY) return { ok: true };
      const { sub, plan } = found;
      if (parts.subscriptions.isRestricted(sub)) return { ok: false, action: 'cancel', reason: 'subscription_restricted' };
      if (!services.onboarding.isVerified(businessId)) return { ok: false, action: 'cancel', reason: 'verification_required' };
      if (callerId && !services.onboarding.callerIdApproved(businessId, callerId)) return { ok: false, action: 'cancel', reason: 'caller_id_not_approved' };
      const limit = plan.limits?.concurrent_calls;
      if (limit !== null && limit !== undefined && activeCalls >= limit) return { ok: false, action: 'hold', reason: 'plan_concurrency', untilMs: nowMs + 30_000 };
      await parts.meter.sync(businessId);
      const quota = service.quotaState(businessId, ['call_attempts', 'connected_minutes']);
      if (quota.blocked) {
        const old = callCreatedAt && nowMs - Date.parse(callCreatedAt) > MAX_HOLD_MS;
        return { ok: false, action: old ? 'cancel' : 'hold', reason: quota.reason, untilMs: nowMs + HOLD_MS };
      }
      return { ok: true };
    },

    /** Same for SMS and WhatsApp. */
    async checkMessage({ businessId, environment, channel }) {
      if (!saas() || environment !== 'live') return { ok: true };
      const found = service.plan(businessId);
      if (!found || found.plan.key === INTERNAL_PLAN_KEY) return { ok: true };
      if (parts.subscriptions.isRestricted(found.sub)) return { ok: false, reason: 'subscription_restricted' };
      if (!found.plan.features?.messaging) return { ok: false, reason: 'messaging_not_in_plan' };
      await parts.meter.sync(businessId);
      const quota = service.quotaState(businessId, [channel === 'whatsapp' ? 'whatsapp_messages' : 'sms_messages']);
      return quota.blocked ? { ok: false, reason: quota.reason } : { ok: true };
    },

    /**
     * Is the quota for these units used up, and does the overage policy allow going on? Reads the ledger as it is: the caller runs
     * `meter.sync` first when it needs the latest numbers (the billing job and the dashboard do; the call gate uses the last sync, at most a minute old).
     */
    quotaState(businessId, units) {
      const found = service.plan(businessId);
      if (!found) return { blocked: false };
      const { sub, plan } = found;
      const summary = parts.meter.summarize(businessId, sub, plan, { live: false });
      const exhausted = summary.rows.filter((r) => units.includes(r.unit) && r.included !== null && r.used >= r.included);
      if (!exhausted.length) return { blocked: false, summary };
      const policy = plan.key === TRIAL_PLAN_KEY ? 'block' : sub.overage_policy;
      // a unit the plan has no overage price for cannot be bought beyond what is included
      if (policy === 'block' || exhausted.some((r) => !r.rateMinor)) return { blocked: true, reason: 'plan_quota_exhausted', summary };
      const accrued = summary.overageMinor;
      if (policy === 'allow_with_cap' && sub.spending_cap_minor !== null && accrued >= sub.spending_cap_minor) return { blocked: true, reason: 'spending_cap_reached', summary };
      if (sub.billing_mode === 'wallet' && parts.payments.balance(businessId) <= accrued) return { blocked: true, reason: 'wallet_empty', summary };
      return { blocked: false, summary };
    },
  };
  return service;
}
