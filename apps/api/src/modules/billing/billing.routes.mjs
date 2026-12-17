import { AppError, BILLING_MODES, OVERAGE_POLICIES, v } from '../../common/platform.mjs';

const money = v.integer({ min: 0, max: 100_000_000 });

export function billingRoutes({ services }) {
  const b = () => services.billing;
  const overview = async (businessId) => {
    await b().subscriptions.ensure(businessId);
    await b().meter.sync(businessId);
    const sub = b().subscriptions.row(businessId); const plan = b().plans.get(sub.plan_id);
    const view = b().subscriptions.view(businessId);
    const usage = b().meter.summarize(businessId, sub, plan);
    const counts = b().entitlements.counts(businessId);
    const limits = Object.entries(plan.limits ?? {}).map(([key, limit]) => ({ key, limit, used: counts[key] ?? 0 }));
    return { subscription: view, usage: { periodSeq: usage.periodSeq, rows: usage.rows, overageMinor: usage.overageMinor }, limits, features: plan.features, settings: b().settings.get(), gateways: b().payments.gateways(), enforcing: b().entitlements.enforcing() };
  };

  return [
    { method: 'GET', path: '/businesses/:businessId/billing', summary: 'Plan, usage against the plan, limits, wallet and what is owed', tags: ['Billing'], permission: 'billing.read', async handler({ tenant }) { return { body: await overview(tenant.businessId) }; } },
    { method: 'GET', path: '/businesses/:businessId/billing/plans', summary: 'Plans the workspace can choose', tags: ['Billing'], permission: 'billing.read',
      async handler({ tenant }) { await b().subscriptions.ensure(tenant.businessId); return { body: { items: b().plans.catalog(), current: b().subscriptions.view(tenant.businessId)?.plan ?? null, settings: b().settings.get() } }; } },
    { method: 'POST', path: '/businesses/:businessId/billing/subscription/plan', summary: 'Start or change a plan (upgrades apply now with proration, downgrades at the end of the period)', tags: ['Billing'], permission: 'billing.manage',
      body: v.object({ planKey: v.string({ min: 2, max: 30 }) }),
      async handler({ auth, tenant, body }) { return { body: await b().subscriptions.changePlan({ businessId: tenant.businessId, planKey: body.planKey, actor: auth.user }) }; } },
    { method: 'POST', path: '/businesses/:businessId/billing/subscription/pending-plan/cancel', summary: 'Withdraw a scheduled plan change', tags: ['Billing'], permission: 'billing.manage',
      async handler({ auth, tenant }) { return { body: { subscription: await b().subscriptions.cancelPendingChange({ businessId: tenant.businessId, actor: auth.user }) } }; } },
    { method: 'PUT', path: '/businesses/:businessId/billing/subscription/cancellation', summary: 'Cancel at the end of the period, or withdraw the cancellation', tags: ['Billing'], permission: 'billing.manage',
      body: v.object({ cancel: v.boolean() }),
      async handler({ auth, tenant, body }) { return { body: { subscription: await b().subscriptions.setCancelAtPeriodEnd({ businessId: tenant.businessId, cancel: body.cancel, actor: auth.user }) } }; } },
    { method: 'PATCH', path: '/businesses/:businessId/billing/settings', summary: 'How to pay, what happens when included usage runs out, the spending cap and the low wallet alert', tags: ['Billing'], permission: 'billing.manage',
      body: v.object({ billingMode: v.optional(v.oneOf(BILLING_MODES)), overagePolicy: v.optional(v.oneOf(OVERAGE_POLICIES)), spendingCapMinor: v.optional(money), walletLowThresholdMinor: v.optional(money) }),
      async handler({ auth, tenant, body }) { return { body: { subscription: await b().subscriptions.updateSettings({ businessId: tenant.businessId, patch: body, actor: auth.user }) } }; } },
    { method: 'GET', path: '/businesses/:businessId/billing/usage', summary: 'Billable usage this period and for the periods before', tags: ['Billing'], permission: 'billing.read',
      async handler({ tenant }) {
        const o = await overview(tenant.businessId);
        const sub = b().subscriptions.row(tenant.businessId); const plan = b().plans.get(sub.plan_id);
        const history = [];
        for (let seq = sub.period_seq - 1; seq >= Math.max(sub.period_seq - 6, 1); seq -= 1) { const s = b().meter.summarize(tenant.businessId, sub, plan, { periodSeq: seq, live: false }); history.push({ periodSeq: seq, rows: s.rows.filter((r) => r.used > 0), overageMinor: s.overageMinor }); }
        return { body: { period: o.subscription.period, current: o.usage, history } };
      } },
    { method: 'GET', path: '/businesses/:businessId/billing/history', summary: 'Subscription history: trial, plan changes, renewals, warnings', tags: ['Billing'], permission: 'billing.read',
      async handler({ tenant }) { await b().subscriptions.ensure(tenant.businessId); return { body: { items: b().subscriptions.history(tenant.businessId, 100) } }; } },
    { method: 'GET', path: '/businesses/:businessId/billing/invoices', summary: 'Invoices', tags: ['Billing'], permission: 'billing.read', async handler({ tenant }) { return { body: { items: b().invoices.list(tenant.businessId) } }; } },
    { method: 'GET', path: '/businesses/:businessId/billing/invoices/:invoiceId', summary: 'One invoice with its lines', tags: ['Billing'], permission: 'billing.read', async handler({ tenant, params }) { return { body: { invoice: b().invoices.detail(tenant.businessId, params.invoiceId) } }; } },
    { method: 'POST', path: '/businesses/:businessId/billing/invoices/:invoiceId/pay', summary: 'Pay an invoice from the wallet, or start a gateway checkout', tags: ['Billing'], permission: 'billing.manage',
      body: v.object({ method: v.oneOf(['wallet', 'gateway']) }),
      async handler({ auth, tenant, params, body, req }) {
        if (body.method === 'wallet') return { body: { payment: await b().payments.payInvoiceFromWallet({ businessId: tenant.businessId, invoiceId: params.invoiceId, actor: auth.user }) } };
        return { status: 201, body: await b().payments.startCheckout({ businessId: tenant.businessId, kind: 'invoice', invoiceId: params.invoiceId, idempotencyKey: String(req.headers['idempotency-key'] ?? '').slice(0, 80) || null, actor: auth.user }) };
      } },
    { method: 'GET', path: '/businesses/:businessId/billing/payments', summary: 'Payments', tags: ['Billing'], permission: 'billing.read', async handler({ tenant }) { return { body: { items: b().payments.list(tenant.businessId) } }; } },
    { method: 'POST', path: '/businesses/:businessId/billing/payments/:paymentId/sandbox-complete', summary: 'Finish a sandbox payment as paid or declined (sandbox gateway only, never in staging or production)', tags: ['Billing'], permission: 'billing.manage',
      body: v.object({ outcome: v.oneOf(['succeeded', 'failed']) }),
      async handler({ auth, tenant, params, body }) { return { body: await b().payments.sandboxComplete({ businessId: tenant.businessId, paymentId: params.paymentId, outcome: body.outcome, actor: auth.user }) }; } },
    { method: 'GET', path: '/businesses/:businessId/billing/wallet', summary: 'Prepaid wallet balance and entries', tags: ['Billing'], permission: 'billing.read',
      async handler({ tenant }) { return { body: { balanceMinor: b().payments.balance(tenant.businessId), entries: b().payments.walletEntries(tenant.businessId) } }; } },
    { method: 'POST', path: '/businesses/:businessId/billing/wallet/topup', summary: 'Start a wallet top-up through the payment gateway', tags: ['Billing'], permission: 'billing.manage',
      body: v.object({ amountMinor: v.integer({ min: 1, max: 100_000_000 }) }),
      async handler({ auth, tenant, body, req }) { return { status: 201, body: await b().payments.startCheckout({ businessId: tenant.businessId, kind: 'wallet_topup', amountMinor: body.amountMinor, idempotencyKey: String(req.headers['idempotency-key'] ?? '').slice(0, 80) || null, actor: auth.user }) }; } },
    { method: 'POST', path: '/payment-webhooks/:gateway', summary: 'Callbacks from a payment gateway. Authenticated by the gateway signature', tags: ['Billing'], auth: 'public', rateLimit: 'apikey',
      async handler({ params, req, rawBody }) {
        const headers = Object.fromEntries(Object.entries(req.headers).map(([k, val]) => [k.toLowerCase(), Array.isArray(val) ? val[0] : val]));
        const out = await b().payments.handleCallback({ gateway: params.gateway, headers, rawBody: rawBody ?? '' });
        return { body: { received: true, changed: out.changed } };
      } },
  ];
}

export function billingAdminRoutes({ services, clock }) {
  const b = () => services.billing;
  const target = (id) => { const biz = services.businesses.get(id); if (!biz) throw new AppError('NOT_FOUND', 'Workspace not found'); return biz; };
  const subRow = (s) => { const biz = services.businesses.get(s.business_id); const view = b().subscriptions.view(s.business_id); return { businessId: s.business_id, businessName: biz?.name ?? null, businessStatus: biz?.status ?? null, status: view.status, planKey: view.plan.key, planName: view.plan.name, planVersion: view.plan.version, priceMinor: view.priceMinor, billingMode: view.billingMode, periodEnd: view.period.end, trialEndsAt: view.trialEndsAt, outstandingMinor: view.outstandingMinor, walletBalanceMinor: view.walletBalanceMinor, restricted: view.restricted, verified: services.onboarding.isVerified(s.business_id) }; };
  const P = 'platform.billing.read'; const M = 'platform.billing.manage';
  return [
    { method: 'GET', path: '/admin/billing/overview', summary: 'Revenue, subscriptions, receivables and trials across the platform', tags: ['Platform administration'], platformPermission: P,
      async handler() {
        const subs = b().subscriptions.all();
        const byStatus = {}; let mrr = 0; let trialsEnding = 0;
        for (const s of subs) {
          byStatus[s.status] = (byStatus[s.status] ?? 0) + 1;
          const plan = b().plans.get(s.plan_id);
          if (s.status === 'active' && plan.key !== 'internal') mrr += s.price_override_minor ?? plan.price_minor;
          if (s.status === 'trialing' && Date.parse(s.trial_ends_at) - clock.nowMs() < 7 * 86_400_000) trialsEnding += 1;
        }
        const open = b().invoices.listAll({ status: 'open' });
        const month = clock.now().toISOString().slice(0, 7);
        const paid = b().payments.listAll({ status: 'succeeded' }).filter((p) => p.settledAt?.startsWith(month)).reduce((s, p) => s + p.amountMinor, 0);
        return { body: { workspaces: subs.length, byStatus, mrrMinor: mrr, openInvoices: open.length, receivablesMinor: open.reduce((s, i) => s + i.dueMinor, 0), overdueMinor: open.filter((i) => i.overdue).reduce((s, i) => s + i.dueMinor, 0), trialsEndingSoon: trialsEnding, receivedThisMonthMinor: paid, mailAdapter: services.mail.activeAdapter().name, paymentGateways: b().payments.gateways(), mode: services.billing.mode() } };
      } },
    { method: 'GET', path: '/admin/billing/plans', summary: 'Every plan version', tags: ['Platform administration'], platformPermission: P, async handler() { return { body: { items: b().plans.listAllVersions() } }; } },
    { method: 'POST', path: '/admin/billing/plans', summary: 'Publish a plan: a new key becomes version 1, an existing key gets a new version', tags: ['Platform administration'], platformPermission: M,
      body: v.object({ key: v.string({ min: 2, max: 30 }), name: v.optional(v.string({ min: 2, max: 60 })), description: v.optional(v.string({ max: 300 })), priceMinor: v.optional(money), trialDays: v.optional(v.integer({ min: 0, max: 90 })), isPublic: v.optional(v.boolean()), sortOrder: v.optional(v.integer({ min: 0, max: 999 })), included: v.optional(v.jsonObject()), overageMinor: v.optional(v.jsonObject()), limits: v.optional(v.jsonObject()), features: v.optional(v.jsonObject()) }),
      async handler({ auth, body }) { return { status: 201, body: { plan: await b().plans.publish(body, auth.user) } }; } },
    { method: 'POST', path: '/admin/billing/plans/:key/retire', summary: 'Take a plan out of the catalog (workspaces on it keep it)', tags: ['Platform administration'], platformPermission: M, async handler({ auth, params }) { return { body: await b().plans.retire(params.key, auth.user) }; } },
    { method: 'GET', path: '/admin/billing/subscriptions', summary: 'Every workspace subscription', tags: ['Platform administration'], platformPermission: P,
      query: v.object({ status: v.optional(v.string({ max: 20 })) }),
      async handler({ query }) { return { body: { items: b().subscriptions.all().filter((s) => !query.status || s.status === query.status).map(subRow).sort((a, c) => (a.businessName ?? '').localeCompare(c.businessName ?? '')) } }; } },
    { method: 'GET', path: '/admin/billing/subscriptions/:targetBusinessId', summary: 'One subscription with its history', tags: ['Platform administration'], platformPermission: P,
      async handler({ params }) { target(params.targetBusinessId); await b().subscriptions.ensure(params.targetBusinessId); const sub = b().subscriptions.row(params.targetBusinessId); const plan = b().plans.get(sub.plan_id); await b().meter.sync(params.targetBusinessId); const u = b().meter.summarize(params.targetBusinessId, sub, plan); return { body: { subscription: b().subscriptions.view(params.targetBusinessId), history: b().subscriptions.history(params.targetBusinessId, 100), usage: { rows: u.rows, overageMinor: u.overageMinor, providerCostMinor: b().meter.providerCostMinor(params.targetBusinessId, sub.period_seq) }, invoices: b().invoices.list(params.targetBusinessId), wallet: { balanceMinor: b().payments.balance(params.targetBusinessId), entries: b().payments.walletEntries(params.targetBusinessId, 30) } } }; } },
    { method: 'PATCH', path: '/admin/billing/subscriptions/:targetBusinessId', summary: 'Assign a plan version, extend a trial, set a negotiated price or change the status', tags: ['Platform administration'], platformPermission: M,
      body: v.object({ planId: v.optional(v.uuid()), status: v.optional(v.string({ max: 20 })), extendTrialDays: v.optional(v.integer({ min: 1, max: 90 })), priceOverrideMinor: v.optional(money), billingMode: v.optional(v.oneOf(BILLING_MODES)), overagePolicy: v.optional(v.oneOf(OVERAGE_POLICIES)), spendingCapMinor: v.optional(money) }),
      async handler({ auth, params, body }) { target(params.targetBusinessId); return { body: { subscription: await b().subscriptions.adminAssign({ businessId: params.targetBusinessId, ...body, actor: auth.user }) } }; } },
    { method: 'POST', path: '/admin/billing/subscriptions/:targetBusinessId/run', summary: 'Run the billing job for one workspace now', tags: ['Platform administration'], platformPermission: M,
      async handler({ params }) { target(params.targetBusinessId); await b().subscriptions.ensure(params.targetBusinessId); await b().cycle.tickOne(params.targetBusinessId); return { body: { subscription: b().subscriptions.view(params.targetBusinessId) } }; } },
    { method: 'POST', path: '/admin/billing/run', summary: 'Run the billing job for every workspace now', tags: ['Platform administration'], platformPermission: M, async handler() { return { body: { processed: await b().cycle.tick() } }; } },
    { method: 'GET', path: '/admin/billing/invoices', summary: 'Invoices across workspaces', tags: ['Platform administration'], platformPermission: P,
      query: v.object({ status: v.optional(v.oneOf(['open', 'paid', 'void', 'uncollectible'])) }),
      async handler({ query }) { return { body: { items: b().invoices.listAll({ status: query.status }).slice(0, 300) } }; } },
    { method: 'POST', path: '/admin/billing/invoices', summary: 'Issue a manual invoice or credit (set-up fee, premium integration)', tags: ['Platform administration'], platformPermission: M,
      body: v.object({ businessId: v.uuid(), items: v.array(v.object({ description: v.string({ min: 2, max: 200 }), amountMinor: v.integer({ min: -100_000_000, max: 100_000_000 }), quantity: v.optional(v.integer({ min: 1, max: 1000 })) }), { min: 1, max: 20 }), notes: v.optional(v.string({ max: 300 })), dueDays: v.optional(v.integer({ min: 0, max: 90 })) }),
      async handler({ auth, body }) { target(body.businessId); return { status: 201, body: { invoice: await b().invoices.issueManual({ ...body, actor: auth.user }) } }; } },
    { method: 'POST', path: '/admin/billing/invoices/:invoiceId/void', summary: 'Void an open invoice that has no payment', tags: ['Platform administration'], platformPermission: M,
      body: v.object({ reason: v.string({ min: 3, max: 200 }) }),
      async handler({ auth, params, body }) { const inv = b().invoices.getById(params.invoiceId); if (!inv) throw new AppError('NOT_FOUND', 'Invoice not found'); return { body: { invoice: await b().invoices.void(inv.business_id, inv.id, body.reason, auth.user) } }; } },
    { method: 'POST', path: '/admin/billing/invoices/:invoiceId/write-off', summary: 'Write off an open invoice as uncollectible', tags: ['Platform administration'], platformPermission: M,
      async handler({ auth, params }) { const inv = b().invoices.getById(params.invoiceId); if (!inv) throw new AppError('NOT_FOUND', 'Invoice not found'); return { body: { invoice: await b().invoices.markUncollectible(inv.business_id, inv.id, auth.user) } }; } },
    { method: 'GET', path: '/admin/billing/payments', summary: 'Payments across workspaces', tags: ['Platform administration'], platformPermission: P,
      query: v.object({ status: v.optional(v.oneOf(['pending', 'succeeded', 'failed', 'cancelled', 'refunded'])) }),
      async handler({ query }) { return { body: { items: b().payments.listAll({ status: query.status }) } }; } },
    { method: 'POST', path: '/admin/billing/payments', summary: 'Record a payment received outside the gateway (bank transfer, mobile wallet)', tags: ['Platform administration'], platformPermission: M,
      body: v.object({ businessId: v.uuid(), kind: v.oneOf(['invoice', 'wallet_topup']), invoiceId: v.optional(v.uuid()), amountMinor: v.integer({ min: 1, max: 100_000_000 }), reference: v.string({ min: 3, max: 80 }), note: v.optional(v.string({ max: 200 })) }),
      async handler({ auth, body }) { target(body.businessId); if (body.kind === 'invoice' && !body.invoiceId) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'invoiceId', message: 'is required to pay an invoice' }] }); return { status: 201, body: { payment: await b().payments.recordManual({ ...body, actor: auth.user }) } }; } },
    { method: 'POST', path: '/admin/billing/wallet/adjust', summary: 'Credit or debit a wallet with a reason', tags: ['Platform administration'], platformPermission: M,
      body: v.object({ businessId: v.uuid(), amountMinor: v.integer({ min: -100_000_000, max: 100_000_000 }), note: v.string({ min: 3, max: 200 }) }),
      async handler({ auth, body }) { target(body.businessId); if (body.amountMinor === 0) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'amountMinor', message: 'must not be zero' }] }); return { body: await b().payments.adjustWallet({ ...body, actor: auth.user }) }; } },
    { method: 'GET', path: '/admin/billing/settings', summary: 'Tax, payment terms and grace period', tags: ['Platform administration'], platformPermission: P, async handler() { return { body: { settings: b().settings.get() } }; } },
    { method: 'PATCH', path: '/admin/billing/settings', summary: 'Change tax, payment terms and grace period', tags: ['Platform administration'], platformPermission: M,
      body: v.object({ taxRateBps: v.optional(v.integer({ min: 0, max: 5000 })), taxLabel: v.optional(v.string({ min: 1, max: 20 })), invoiceDueDays: v.optional(v.integer({ min: 0, max: 90 })), graceDays: v.optional(v.integer({ min: 0, max: 90 })), cancelAfterRestrictedDays: v.optional(v.integer({ min: 7, max: 730 })) }),
      async handler({ auth, body }) { return { body: { settings: await b().settings.update(body, auth.user) } }; } },
    { method: 'GET', path: '/admin/billing/reconciliation', summary: 'Provider cost the usage ledger recorded in a period, to compare with the provider invoice', tags: ['Platform administration'], platformPermission: P,
      query: v.object({ from: v.datetime(), to: v.datetime(), providerInvoicedMinor: v.optional(money) }),
      async handler({ query }) { return { body: b().meter.reconcile({ from: query.from, to: query.to, providerInvoicedMinor: query.providerInvoicedMinor ?? null }) }; } },
  ];
}
