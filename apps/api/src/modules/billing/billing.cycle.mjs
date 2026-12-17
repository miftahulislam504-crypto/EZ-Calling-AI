import { BILLING_DEFAULTS, INTERNAL_PLAN_KEY, TRIAL_PLAN_KEY } from '../../common/platform.mjs';
import { addMonthsIso, effectivePriceMinor } from './billing.util.mjs';

const DAY = 86_400_000;

/**
 * The billing job (every few minutes, and on demand for tests and support): ends trials, renews periods and writes invoices, moves unpaid
 * subscriptions through past due -> suspended -> cancelled, and raises usage, trial and wallet warnings once each.
 * Plan fees are billed in advance for the coming period and overage in arrears for the period that just closed, on one invoice.
 */
export function createCycleService(core, parts) {
  const { db, clock, config, logger, services, metrics } = core;
  const subs = db.table('subscriptions');
  const now = () => clock.now().toISOString();
  const ticks = metrics.counter('billing_job_total', 'Billing job outcomes', ['outcome']);

  const notifyOwners = (businessId, n) => services.notifications.notify({ businessId, roles: ['business_owner', 'business_admin'], sourceType: 'subscription', ...n });
  const mailOwners = async (businessId, kind, subject, body) => { for (const to of parts.subscriptions.ownerEmails(businessId)) await services.mail.send({ to, kind, businessId, subject, body }); };

  async function renew(sub0) {
    let sub = sub0;
    for (let guard = 0; guard < 12 && Date.parse(sub.period_end) <= clock.nowMs() && ['active', 'past_due'].includes(sub.status); guard += 1) {
      const plan = parts.plans.get(sub.plan_id);
      parts.meter.snapshotStorage(sub);
      const summary = parts.meter.summarize(sub.business_id, sub, plan, { live: false });
      const cancelling = sub.cancel_at_period_end;
      let next = plan;
      if (sub.pending_plan_id) {
        const wanted = parts.plans.get(sub.pending_plan_id);
        const misfit = parts.subscriptions.misfits(sub.business_id, wanted);
        if (misfit.length) { parts.subscriptions.event(sub, 'plan_change_blocked', { to: wanted.key, misfits: misfit }); await notifyOwners(sub.business_id, { kind: 'plan_change_blocked', severity: 'warning', title: 'Plan change could not be applied', body: `The ${wanted.name} plan allows less than you use now. You stay on ${plan.name}.`, link: '#/billing/plan', sourceRef: sub.id }); } else next = wanted;
      }
      const items = summary.rows.filter((r) => r.overageMinor > 0).map((r) => ({ kind: 'overage', meter: r.unit, description: `${r.label}: ${r.over} ${r.unitName} over the ${r.included} included`, quantity: r.over, unitMinor: r.rateMinor, amountMinor: r.overageMinor }));
      const newStart = sub.period_end; const newEnd = addMonthsIso(newStart, 1);
      const price = next.id === plan.id ? effectivePriceMinor(sub, plan) : next.price_minor;
      if (!cancelling && price > 0) items.unshift({ kind: 'plan_fee', description: `${next.name} plan, ${newStart.slice(0, 10)} to ${newEnd.slice(0, 10)}`, quantity: 1, unitMinor: price, amountMinor: price });
      const snapshot = { periodSeq: sub.period_seq, planKey: plan.key, planVersion: plan.version, usage: summary.rows.filter((r) => r.used > 0).map((r) => ({ unit: r.unit, used: r.used, included: r.included })), providerCostMinor: parts.meter.providerCostMinor(sub.business_id, sub.period_seq) };
      const oldSeq = sub.period_seq; const oldStart = sub.period_start; const oldEnd = sub.period_end;
      const patch = cancelling
        ? { status: 'cancelled', cancelled_at: now(), restricted_at: now(), restricted_reason: 'cancelled', pending_plan_id: null, cancel_at_period_end: false, updated_at: now() }
        : { plan_id: next.id, pending_plan_id: null, price_override_minor: next.id === plan.id ? sub.price_override_minor : null, period_seq: oldSeq + 1, period_start: newStart, period_end: newEnd, updated_at: now() };
      sub = subs.update(sub.id, patch);
      let invoice = null;
      if (items.length) invoice = await parts.invoices.issue({ businessId: sub.business_id, subscription: sub, kind: 'subscription', periodSeq: oldSeq, periodStart: oldStart, periodEnd: oldEnd, items, usageSnapshot: snapshot });
      if (sub.billing_mode === 'wallet' && invoice) await parts.payments.autoPayFromWallet(sub.business_id);
      parts.subscriptions.event(sub, cancelling ? 'cancelled' : 'renewed', { periodSeq: oldSeq, invoice: invoice?.number ?? null, overageMinor: summary.overageMinor, plan: next.key });
      ticks.inc({ outcome: cancelling ? 'cancelled' : 'renewed' });
      if (cancelling) await mailOwners(sub.business_id, 'workspace_restricted', 'Your subscription has ended', 'Your subscription ended as you asked. Live calling is off. You can choose a plan again at any time.');
    }
    return sub;
  }

  const service = {
    /** Process one workspace. Safe to call at any time and as often as wanted. */
    async tickOne(businessId) {
      await parts.meter.sync(businessId);
      await db.transaction(async () => {
        let sub = parts.subscriptions.row(businessId);
        if (!sub || !services.businesses.get(businessId)) return;
        const settings = parts.settings.get();
        const ms = clock.nowMs();
        const plan = () => parts.plans.get(sub.plan_id);

        // 1. trial
        if (sub.status === 'trialing') {
          const left = Date.parse(sub.trial_ends_at) - ms;
          if (left <= 0) {
            sub = subs.update(sub.id, { status: 'expired', restricted_at: now(), restricted_reason: 'trial_ended', updated_at: now() });
            parts.subscriptions.event(sub, 'trial_expired', {});
            ticks.inc({ outcome: 'trial_expired' });
            await notifyOwners(businessId, { kind: 'trial_expired', severity: 'critical', title: 'Your free trial has ended', body: 'Live calling is off. Choose a plan to continue. Your data is safe.', link: '#/billing/plan', sourceRef: sub.id });
            await mailOwners(businessId, 'workspace_restricted', 'Your free trial has ended', 'Your free trial has ended and live calling is off. Choose a plan in Usage and billing to continue. Your data is kept.');
          } else if (left <= BILLING_DEFAULTS.trialWarningDays * DAY && parts.subscriptions.event(sub, 'trial_ending', { daysLeft: Math.ceil(left / DAY) }, { dedupeKey: `trial_ending:${sub.period_seq}` })) {
            await notifyOwners(businessId, { kind: 'trial_ending', severity: 'warning', title: `Your trial ends in ${Math.ceil(left / DAY)} days`, body: 'Choose a plan to keep live calling on.', link: '#/billing/plan', sourceRef: sub.id });
            await mailOwners(businessId, 'trial_ending', 'Your free trial is ending soon', `Your free trial ends on ${sub.trial_ends_at.slice(0, 10)}. Choose a plan in Usage and billing to keep live calling on.`);
          }
        }

        // 2. renewal
        if (['active', 'past_due'].includes(sub.status) && sub.period_end <= now()) sub = await renew(sub);

        // 3. unpaid invoices
        const overdue = parts.invoices.overdueOf(businessId);
        sub = parts.subscriptions.row(businessId);
        if (overdue.length && sub.status === 'active') {
          sub = subs.update(sub.id, { status: 'past_due', past_due_since: now(), grace_ends_at: new Date(ms + settings.graceDays * DAY).toISOString(), updated_at: now() });
          parts.subscriptions.event(sub, 'past_due', { invoices: overdue.map((i) => i.number), graceEndsAt: sub.grace_ends_at });
          ticks.inc({ outcome: 'past_due' });
          await notifyOwners(businessId, { kind: 'payment_overdue', severity: 'warning', title: 'An invoice is overdue', body: `Pay it by ${sub.grace_ends_at.slice(0, 10)} to keep live calling on.`, link: '#/billing/invoices', sourceRef: sub.id });
          await mailOwners(businessId, 'payment_failed', 'An invoice is overdue', `An invoice for ${services.businesses.get(businessId).name} is overdue. Please pay by ${sub.grace_ends_at.slice(0, 10)} to keep live calling on.`);
        } else if (sub.status === 'past_due' && overdue.length && sub.grace_ends_at && sub.grace_ends_at <= now()) {
          sub = subs.update(sub.id, { status: 'suspended', restricted_at: now(), restricted_reason: 'payment_overdue', updated_at: now() });
          parts.subscriptions.event(sub, 'suspended', { reason: 'payment_overdue' });
          ticks.inc({ outcome: 'suspended' });
          await notifyOwners(businessId, { kind: 'workspace_restricted', severity: 'critical', title: 'Live calling is off', body: 'An invoice stayed unpaid. Pay it and live calling comes back at once.', link: '#/billing/invoices', sourceRef: sub.id });
          await mailOwners(businessId, 'workspace_restricted', 'Live calling is off until the invoice is paid', 'An overdue invoice was not paid in time, so live calls and messages are off. Pay the invoice and everything resumes at once. The dashboard and your data stay available.');
        } else if (['suspended', 'expired'].includes(sub.status) && sub.restricted_at && ms - Date.parse(sub.restricted_at) >= settings.cancelAfterRestrictedDays * DAY) {
          for (const inv of overdue) { subs.update(sub.id, { updated_at: now() }); db.table('invoices').update(inv.id, { status: 'uncollectible', updated_at: now() }); }
          sub = subs.update(sub.id, { status: 'cancelled', cancelled_at: now(), restricted_reason: 'cancelled', updated_at: now() });
          parts.subscriptions.event(sub, 'cancelled', { reason: 'restricted_too_long' });
          ticks.inc({ outcome: 'cancelled' });
        }

        // 4. usage, spending cap and wallet warnings (each once)
        sub = parts.subscriptions.row(businessId);
        if (['trialing', 'active', 'past_due'].includes(sub.status) && plan().key !== INTERNAL_PLAN_KEY) {
          const summary = parts.meter.summarize(businessId, sub, plan());
          for (const r of summary.rows) {
            if (!r.included) continue;
            for (const share of BILLING_DEFAULTS.usageWarningShares) {
              if (r.used < r.included * share) continue;
              const pct = Math.round(share * 100);
              if (!parts.subscriptions.event(sub, 'usage_warning', { unit: r.unit, used: r.used, included: r.included, percent: pct }, { dedupeKey: `usage:${sub.period_seq}:${r.unit}:${pct}` })) continue;
              await notifyOwners(businessId, { kind: 'usage_warning', severity: pct >= 100 ? 'warning' : 'info', title: `${r.label}: ${pct} percent of the plan used`, body: pct >= 100 ? (sub.overage_policy === 'block' || plan().key === TRIAL_PLAN_KEY ? 'The included amount is used up. Live use of this is held until the next period or an upgrade.' : 'The included amount is used up. Further use is charged at the overage rate.') : `${r.used} of ${r.included} ${r.unitName} used.`, link: '#/billing', sourceRef: `${sub.id}:${r.unit}:${pct}` });
              if (pct >= 100) await mailOwners(businessId, 'usage_warning', `${r.label} included in your plan is used up`, `${r.used} of ${r.included} ${r.unitName} used for ${services.businesses.get(businessId).name}.`);
            }
          }
          if (sub.spending_cap_minor !== null && summary.overageMinor >= sub.spending_cap_minor && parts.subscriptions.event(sub, 'spending_cap_reached', { overageMinor: summary.overageMinor }, { dedupeKey: `cap:${sub.period_seq}` })) {
            await notifyOwners(businessId, { kind: 'spending_cap', severity: 'warning', title: 'Spending cap reached', body: 'Live calls and messages that cost extra are held until the next period or until you raise the cap.', link: '#/billing/plan', sourceRef: sub.id });
          }
        }
        if (sub.billing_mode === 'wallet' && sub.wallet_low_threshold_minor > 0 && parts.payments.balance(businessId) < sub.wallet_low_threshold_minor && parts.subscriptions.event(sub, 'wallet_low', { balanceMinor: parts.payments.balance(businessId) }, { dedupeKey: `wallet_low:${now().slice(0, 10)}` })) {
          await notifyOwners(businessId, { kind: 'wallet_low', severity: 'warning', title: 'Wallet balance is low', body: 'Top up so renewals and extra usage can be paid.', link: '#/billing/payments', sourceRef: sub.id });
        }
      });
    },

    async tick() {
      let processed = 0;
      for (const s of subs.find()) {
        try { await service.tickOne(s.business_id); processed += 1; } catch (error) { ticks.inc({ outcome: 'error' }); logger.error('billing job failed for a workspace', { businessId: s.business_id, err: error.message }); }
      }
      await services.mail.purgeOld();
      return processed;
    },

    async start() {
      core.queue.process('billing.tick', async () => { await service.tick(); });
      await core.queue.repeat('billing.tick', config.saas.billingIntervalMs);
    },
  };
  void TRIAL_PLAN_KEY;
  return service;
}
