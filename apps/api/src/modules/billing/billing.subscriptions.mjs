import { AppError, BILLING_DEFAULTS, INTERNAL_PLAN_KEY, LIMIT_KEYS, OVERAGE_POLICIES, RESTRICTED_SUBSCRIPTION_STATUSES, SUBSCRIPTION_STATUSES, TRIAL_PLAN_KEY, newId } from '../../common/platform.mjs';
import { addDaysIso, addMonthsIso, effectivePriceMinor, publicPlan } from './billing.util.mjs';

/**
 * One subscription per workspace: its plan version, status, billing period and payment settings (plan sections 2.4 and 14).
 * Statuses: trialing -> (paid) active -> past_due (an invoice is overdue, still working) -> suspended (restricted: no live calls or messages,
 * the dashboard stays open so the owner can pay or export) -> cancelled. A trial that ends unpaid becomes expired and is restricted the same way.
 * The workspace itself is only suspended by a platform administrator (abuse, legal), never by billing.
 */
export function createSubscriptionsService(core, parts) {
  const { db, clock, config, services } = core;
  const subs = db.table('subscriptions');
  const events = db.table('subscription_events');
  const now = () => clock.now().toISOString();
  const money = (m) => `BDT ${(m / 100).toFixed(2)}`;
  const ownerEmails = (businessId) => services.members.listForBusiness(businessId, { role: 'business_owner' }).map((m) => m.email).filter(Boolean);

  const service = {
    row: (businessId) => subs.findOne((s) => s.business_id === businessId),
    all: () => subs.find(),
    getById: (id) => subs.get(id),

    /** Write a history row. A row with a dedupe key is written once (a warning is not repeated every time the job runs). Returns null when it already exists. */
    event(sub, kind, detail = {}, { dedupeKey = null, actor = null } = {}) {
      if (dedupeKey && events.findOne((e) => e.business_id === sub.business_id && e.dedupe_key === dedupeKey)) return null;
      return events.insert({ id: newId(), business_id: sub.business_id, subscription_id: sub.id, kind, detail, dedupe_key: dedupeKey, actor_user_id: actor?.id ?? null, created_at: now() });
    },
    history: (businessId, limit = 50) => events.find((e) => e.business_id === businessId).reverse().sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limit)
      .map((e) => ({ id: e.id, kind: e.kind, detail: e.detail, at: e.created_at })),

    /** The subscription of a workspace; a workspace that existed before billing was switched on gets the internal plan (no limits, no charges). */
    async ensure(businessId) {
      const found = service.row(businessId);
      if (found) return found;
      return db.transaction(async () => {
        const again = service.row(businessId);
        if (again) return again;
        const plan = parts.plans.latest(INTERNAL_PLAN_KEY) ?? parts.plans.latest(TRIAL_PLAN_KEY);
        const stamp = now();
        const row = subs.insert({ id: newId(), business_id: businessId, plan_id: plan.id, pending_plan_id: null, status: 'active', billing_mode: 'invoice', overage_policy: 'block', spending_cap_minor: null, price_override_minor: null, period_seq: 1, period_start: stamp, period_end: addMonthsIso(stamp, 1), trial_ends_at: null, cancel_at_period_end: false, cancelled_at: null, past_due_since: null, grace_ends_at: null, restricted_at: null, restricted_reason: null, wallet_low_threshold_minor: 0, metered_through: null, created_at: stamp, updated_at: stamp });
        service.event(row, 'created', { plan: plan.key, reason: 'existing_workspace' });
        return row;
      });
    },

    /** Called when a workspace is created, inside the same transaction. A new workspace on a SaaS deployment starts a free trial; on a private one it gets the internal plan. */
    async onWorkspaceCreated({ business, user }) {
      const saas = config.saas.mode === 'saas';
      const plan = (saas ? parts.plans.latest(TRIAL_PLAN_KEY) : null) ?? parts.plans.latest(INTERNAL_PLAN_KEY);
      if (!plan) return null;
      const stamp = now();
      const trial = saas && plan.key === TRIAL_PLAN_KEY;
      const end = trial ? addDaysIso(stamp, plan.trial_days || 14) : addMonthsIso(stamp, 1);
      const row = subs.insert({ id: newId(), business_id: business.id, plan_id: plan.id, pending_plan_id: null, status: trial ? 'trialing' : 'active', billing_mode: 'invoice', overage_policy: 'block', spending_cap_minor: null, price_override_minor: null, period_seq: 1, period_start: stamp, period_end: end, trial_ends_at: trial ? end : null, cancel_at_period_end: false, cancelled_at: null, past_due_since: null, grace_ends_at: null, restricted_at: null, restricted_reason: null, wallet_low_threshold_minor: 0, metered_through: null, created_at: stamp, updated_at: stamp });
      service.event(row, trial ? 'trial_started' : 'created', { plan: plan.key, planVersion: plan.version, trialEndsAt: row.trial_ends_at }, { actor: user });
      return row;
    },

    isRestricted: (sub) => RESTRICTED_SUBSCRIPTION_STATUSES.includes(sub.status),

    /** Everything the dashboard needs about the subscription in one object. */
    view(businessId) {
      const sub = service.row(businessId);
      if (!sub) return null;
      const plan = parts.plans.get(sub.plan_id);
      const pending = sub.pending_plan_id ? parts.plans.get(sub.pending_plan_id) : null;
      const ms = clock.nowMs();
      return {
        mode: config.saas.mode, status: sub.status, plan: publicPlan(plan), pendingPlan: pending ? publicPlan(pending) : null, billingMode: sub.billing_mode, overagePolicy: plan.key === TRIAL_PLAN_KEY ? 'block' : sub.overage_policy,
        spendingCapMinor: sub.spending_cap_minor, priceMinor: effectivePriceMinor(sub, plan), priceOverridden: sub.price_override_minor !== null,
        period: { seq: sub.period_seq, start: sub.period_start, end: sub.period_end }, trialEndsAt: sub.trial_ends_at, trialDaysLeft: sub.trial_ends_at ? Math.max(Math.ceil((Date.parse(sub.trial_ends_at) - ms) / 86_400_000), 0) : null,
        cancelAtPeriodEnd: sub.cancel_at_period_end, cancelledAt: sub.cancelled_at, pastDueSince: sub.past_due_since, graceEndsAt: sub.grace_ends_at, restricted: service.isRestricted(sub), restrictedAt: sub.restricted_at, restrictedReason: sub.restricted_reason,
        walletBalanceMinor: parts.payments.balance(businessId), walletLowThresholdMinor: sub.wallet_low_threshold_minor, outstandingMinor: parts.invoices.outstandingMinor(businessId), overdueInvoices: parts.invoices.overdueOf(businessId).length,
        unlimited: plan.key === INTERNAL_PLAN_KEY,
      };
    },

    /** Limits a target plan would break for this workspace right now. */
    misfits(businessId, plan) {
      const counts = parts.entitlements.counts(businessId);
      const problems = [];
      for (const [key, label] of Object.entries(LIMIT_KEYS)) {
        const limit = plan.limits?.[key];
        if (limit === null || limit === undefined || counts[key] === undefined) continue;
        if (counts[key] > limit) problems.push({ limit: key, label, current: counts[key], allowed: limit });
      }
      return problems;
    },

    /** Move to another plan. Business owners may pick any public paid plan; platform administrators use `adminAssign`. */
    async changePlan({ businessId, planKey, actor }) {
      const target = parts.plans.latest(planKey);
      if (!target || !parts.plans.selectable(target)) throw new AppError('NOT_FOUND', 'Plan not found');
      return db.transaction(async () => {
        const sub = await service.ensure(businessId);
        const current = parts.plans.get(sub.plan_id);
        if (target.id === sub.plan_id && !sub.pending_plan_id && sub.status === 'active') throw new AppError('CONFLICT', 'The workspace is already on this plan');
        if (parts.invoices.overdueOf(businessId).length) throw new AppError('PAYMENT_REQUIRED', 'Pay the overdue invoice before changing the plan');
        const misfit = service.misfits(businessId, target);
        if (misfit.length) throw new AppError('CONFLICT', `The ${target.name} plan allows less than this workspace uses: ${misfit.map((m) => `${m.label} (${m.current} of ${m.allowed})`).join(', ')}. Reduce them first`, { details: { misfits: misfit } });
        const stamp = now();
        const currentPrice = effectivePriceMinor(sub, current);
        const free = currentPrice === 0 || ['trialing', 'expired', 'cancelled', 'suspended'].includes(sub.status);

        if (free) {
          const walletNeed = sub.billing_mode === 'wallet' ? Math.round(target.price_minor * (1 + parts.settings.get().taxRateBps / 10_000)) : 0;
          if (walletNeed && parts.payments.balance(businessId) < walletNeed) throw new AppError('PAYMENT_REQUIRED', 'Top up the wallet before starting this plan', { details: { balanceMinor: parts.payments.balance(businessId), requiredMinor: walletNeed } });
          await parts.meter.sync(businessId);
          const end = addMonthsIso(stamp, 1);
          const row = subs.update(sub.id, { plan_id: target.id, pending_plan_id: null, status: 'active', period_seq: sub.period_seq + 1, period_start: stamp, period_end: end, trial_ends_at: null, cancel_at_period_end: false, cancelled_at: null, past_due_since: null, grace_ends_at: null, restricted_at: null, restricted_reason: null, price_override_minor: null, metered_through: null, updated_at: stamp });
          service.event(row, 'plan_started', { plan: target.key, version: target.version, from: current.key }, { actor });
          await parts.invoices.issue({ businessId, subscription: row, kind: 'subscription', periodSeq: row.period_seq, periodStart: stamp, periodEnd: end, items: [{ kind: 'plan_fee', description: `${target.name} plan, ${stamp.slice(0, 10)} to ${end.slice(0, 10)}`, quantity: 1, unitMinor: target.price_minor, amountMinor: target.price_minor }], actor });
          if (row.billing_mode === 'wallet') await parts.payments.autoPayFromWallet(businessId);
          await services.audit.record({ businessId, actor: { userId: actor.id }, action: 'billing.plan.started', targetType: 'subscription', targetId: row.id, metadata: { plan: target.key } });
          return { effective: 'now', view: service.view(businessId) };
        }

        if (target.price_minor > currentPrice) {
          const total = Date.parse(sub.period_end) - Date.parse(sub.period_start);
          const fraction = Math.min(Math.max((Date.parse(sub.period_end) - clock.nowMs()) / total, 0), 1);
          const credit = -Math.round(currentPrice * fraction); const charge = Math.round(target.price_minor * fraction); const net = credit + charge;
          const walletNeed = sub.billing_mode === 'wallet' && net > 0 ? Math.round(net * (1 + parts.settings.get().taxRateBps / 10_000)) : 0;
          if (walletNeed && parts.payments.balance(businessId) < walletNeed) throw new AppError('PAYMENT_REQUIRED', 'Top up the wallet before upgrading', { details: { balanceMinor: parts.payments.balance(businessId), requiredMinor: walletNeed } });
          const row = subs.update(sub.id, { plan_id: target.id, pending_plan_id: null, price_override_minor: null, cancel_at_period_end: false, updated_at: stamp });
          service.event(row, 'plan_upgraded', { from: current.key, to: target.key, netMinor: net }, { actor });
          if (net > 0) {
            await parts.invoices.issue({ businessId, subscription: row, kind: 'proration', periodSeq: row.period_seq, periodStart: stamp, periodEnd: row.period_end, actor,
              items: [{ kind: 'proration', description: `Unused time on ${current.name}`, quantity: 1, unitMinor: credit, amountMinor: credit }, { kind: 'proration', description: `${target.name} for the rest of the period`, quantity: 1, unitMinor: charge, amountMinor: charge }] });
            if (row.billing_mode === 'wallet') await parts.payments.autoPayFromWallet(businessId);
          }
          await services.audit.record({ businessId, actor: { userId: actor.id }, action: 'billing.plan.upgraded', targetType: 'subscription', targetId: row.id, metadata: { from: current.key, to: target.key } });
          return { effective: 'now', view: service.view(businessId) };
        }

        const row = subs.update(sub.id, { pending_plan_id: target.id, updated_at: stamp });
        service.event(row, 'plan_change_scheduled', { from: current.key, to: target.key, at: row.period_end }, { actor });
        await services.audit.record({ businessId, actor: { userId: actor.id }, action: 'billing.plan.change_scheduled', targetType: 'subscription', targetId: row.id, metadata: { from: current.key, to: target.key } });
        return { effective: 'period_end', at: row.period_end, view: service.view(businessId) };
      });
    },

    async cancelPendingChange({ businessId, actor }) {
      return db.transaction(async () => {
        const sub = await service.ensure(businessId);
        if (!sub.pending_plan_id) throw new AppError('CONFLICT', 'No plan change is scheduled');
        const row = subs.update(sub.id, { pending_plan_id: null, updated_at: now() });
        service.event(row, 'plan_change_cancelled', {}, { actor });
        return service.view(businessId);
      });
    },

    async setCancelAtPeriodEnd({ businessId, cancel, actor }) {
      return db.transaction(async () => {
        const sub = await service.ensure(businessId);
        if (sub.status !== 'active' && sub.status !== 'past_due') throw new AppError('CONFLICT', 'Only a paid subscription can be cancelled. A trial simply ends');
        if (parts.plans.get(sub.plan_id).key === INTERNAL_PLAN_KEY) throw new AppError('CONFLICT', 'The internal plan cannot be cancelled');
        const row = subs.update(sub.id, { cancel_at_period_end: cancel, updated_at: now() });
        service.event(row, cancel ? 'cancel_scheduled' : 'cancel_withdrawn', { at: row.period_end }, { actor });
        await services.audit.record({ businessId, actor: { userId: actor.id }, action: cancel ? 'billing.subscription.cancel_scheduled' : 'billing.subscription.cancel_withdrawn', targetType: 'subscription', targetId: row.id });
        return service.view(businessId);
      });
    },

    /** Owner settings: how to pay, what to do when the included usage runs out, the wallet alert level. */
    async updateSettings({ businessId, patch, actor }) {
      return db.transaction(async () => {
        const sub = await service.ensure(businessId);
        const plan = parts.plans.get(sub.plan_id);
        const next = {};
        if (patch.billingMode !== undefined && patch.billingMode !== sub.billing_mode) {
          if (parts.invoices.openOf(businessId).length) throw new AppError('CONFLICT', 'Pay or void the open invoices before changing how you pay');
          next.billing_mode = patch.billingMode;
        }
        if (patch.overagePolicy !== undefined) {
          if (!OVERAGE_POLICIES.includes(patch.overagePolicy)) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'overagePolicy', message: 'is not a known policy' }] });
          if (plan.key === TRIAL_PLAN_KEY && patch.overagePolicy !== 'block') throw new AppError('CONFLICT', 'A trial stops when its included usage is used up');
          next.overage_policy = patch.overagePolicy;
        }
        if (patch.spendingCapMinor !== undefined) next.spending_cap_minor = patch.spendingCapMinor;
        if (patch.walletLowThresholdMinor !== undefined) next.wallet_low_threshold_minor = patch.walletLowThresholdMinor;
        const policy = next.overage_policy ?? sub.overage_policy; const cap = next.spending_cap_minor !== undefined ? next.spending_cap_minor : sub.spending_cap_minor;
        if (policy === 'allow_with_cap' && !(Number.isInteger(cap) && cap > 0)) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'spendingCapMinor', message: 'set a spending cap above zero for this policy' }] });
        if (!Object.keys(next).length) return service.view(businessId);
        const row = subs.update(sub.id, { ...next, updated_at: now() });
        service.event(row, 'settings_changed', next, { actor });
        await services.audit.record({ businessId, actor: { userId: actor.id }, action: 'billing.settings.updated', targetType: 'subscription', targetId: row.id, metadata: next });
        return service.view(businessId);
      });
    },

    /** Platform administrator: assign a plan version directly, extend a trial, set a negotiated price, change the status. No invoice is created. */
    async adminAssign({ businessId, planId, status, extendTrialDays, priceOverrideMinor, billingMode, overagePolicy, spendingCapMinor, actor }) {
      return db.transaction(async () => {
        const sub = await service.ensure(businessId);
        const next = {}; const detail = {};
        if (planId) { const p = parts.plans.get(planId); if (!p) throw new AppError('NOT_FOUND', 'Plan not found'); next.plan_id = p.id; next.pending_plan_id = null; detail.plan = `${p.key}@${p.version}`; }
        if (status) {
          if (!SUBSCRIPTION_STATUSES.includes(status)) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'status', message: 'is not a known status' }] });
          next.status = status; detail.status = status;
          if (RESTRICTED_SUBSCRIPTION_STATUSES.includes(status)) { next.restricted_at = sub.restricted_at ?? now(); next.restricted_reason = 'set_by_platform'; } else { next.restricted_at = null; next.restricted_reason = null; next.past_due_since = null; next.grace_ends_at = null; }
          if (status === 'cancelled') next.cancelled_at = now();
        }
        if (extendTrialDays) {
          const base = sub.trial_ends_at && sub.trial_ends_at > now() ? sub.trial_ends_at : now();
          next.trial_ends_at = addDaysIso(base, extendTrialDays); next.period_end = next.trial_ends_at; detail.trialEndsAt = next.trial_ends_at;
          if (sub.status === 'expired' || sub.status === 'cancelled') { next.status = 'trialing'; next.restricted_at = null; next.restricted_reason = null; }
        }
        if (priceOverrideMinor !== undefined) { next.price_override_minor = priceOverrideMinor; detail.priceOverrideMinor = priceOverrideMinor; }
        if (billingMode) { next.billing_mode = billingMode; detail.billingMode = billingMode; }
        if (overagePolicy) { next.overage_policy = overagePolicy; detail.overagePolicy = overagePolicy; }
        if (spendingCapMinor !== undefined) { next.spending_cap_minor = spendingCapMinor; detail.spendingCapMinor = spendingCapMinor; }
        if (!Object.keys(next).length) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: '(root)', message: 'provide at least one field to change' }] });
        const row = subs.update(sub.id, { ...next, updated_at: now() });
        service.event(row, 'admin_changed', detail, { actor });
        await services.audit.record({ businessId, actor: { userId: actor.id }, action: 'admin.subscription.changed', targetType: 'subscription', targetId: row.id, metadata: detail });
        await services.audit.record({ actor: { userId: actor.id }, action: 'admin.subscription.changed', targetType: 'business', targetId: businessId, metadata: detail });
        return service.view(businessId);
      });
    },

    /** An invoice was paid or voided: lift the restriction when nothing overdue is left. Runs inside the caller's transaction. */
    async afterInvoicePaid(invoice) {
      const sub = service.row(invoice.business_id);
      if (!sub || !['past_due', 'suspended'].includes(sub.status)) return;
      if (parts.invoices.overdueOf(invoice.business_id).length) return;
      const wasSuspended = sub.status === 'suspended';
      const row = subs.update(sub.id, { status: 'active', past_due_since: null, grace_ends_at: null, restricted_at: null, restricted_reason: null, updated_at: now() });
      service.event(row, 'restored', { from: sub.status });
      if (wasSuspended) await services.notifications.notify({ businessId: sub.business_id, kind: 'billing_restored', severity: 'info', title: 'Live calling is back', body: 'The overdue invoice is settled and the restriction was lifted.', link: '#/billing', roles: ['business_owner', 'business_admin'], sourceType: 'subscription', sourceRef: sub.id });
    },
    async afterWalletChange(businessId) { const sub = service.row(businessId); if (sub) await service.afterInvoicePaid({ business_id: businessId }); },

    ownerEmails,
    money,
  };
  void BILLING_DEFAULTS;
  return service;
}
