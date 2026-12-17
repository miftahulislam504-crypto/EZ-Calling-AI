import { h, badge, banner, emptyState, button, busy, field, selectField, openModal, confirmDialog, toast, mount } from '../lib/ui.js';
import { api, ApiError } from '../lib/api.js';
import { navigate } from '../lib/router.js';
import { formatDateTime } from '../lib/format.js';
import { meter, money } from '../lib/voice-ui.js';
import { dataTable, dateOnly, kv, section, statusBadge } from '../lib/saas-ui.js';

const LIMIT_LABEL = { seats: 'Team members and invitations', websites: 'Connected websites', published_workflows: 'Published workflows', agents: 'Agents', concurrent_calls: 'Calls at the same time' };
const FEATURE_LABEL = { ai_agent: 'AI voice assistant', own_provider: 'Your own voice provider account', custom_branding: 'Custom branding', workflow_builder: 'Visual workflow builder', api_access: 'API and webhooks', messaging: 'SMS and WhatsApp', priority_support: 'Priority support' };
const INCLUDED_SHORT = [['call_attempts', 'call attempts'], ['connected_minutes', 'connected minutes'], ['sms_messages', 'SMS'], ['ai_minutes', 'AI minutes']];
const BILLING_MODE = [{ value: 'invoice', label: 'Pay by invoice (you are billed each period)' }, { value: 'wallet', label: 'Prepaid wallet (invoices are paid from your balance)' }];
const OVERAGE = [{ value: 'block', label: 'Stop at the included amount' }, { value: 'allow_with_cap', label: 'Go over, up to a spending cap' }, { value: 'allow', label: 'Go over and bill the extra use' }];

function statusBanner(s) {
  if (s.unlimited) return banner('info', 'This is a private deployment. No plan limits or charges apply.');
  if (s.status === 'trialing') return banner('info', `Free trial: ${s.trialDaysLeft} day${s.trialDaysLeft === 1 ? '' : 's'} left. Choose a plan to keep live calling on after the trial.`);
  if (s.status === 'past_due') return banner('warn', `An invoice is overdue. Live calling stays on until ${dateOnly(s.graceEndsAt)}. Pay it in Invoices to avoid a restriction.`);
  if (s.restricted) return banner('bad', `Live calling and messaging are off (${s.restrictedReason === 'trial_ended' ? 'the free trial ended' : s.restrictedReason === 'payment_overdue' ? 'an invoice is overdue' : 'the subscription ended'}). You can still use the dashboard and the test environment. ${s.status === 'suspended' ? 'Pay the overdue invoice and live calling resumes at once.' : 'Choose a plan to resume.'}`);
  if (s.cancelAtPeriodEnd) return banner('warn', `The subscription ends on ${dateOnly(s.period.end)}. Resume it below to keep it.`);
  if (s.pendingPlan) return banner('info', `You will move to ${s.pendingPlan.name} on ${dateOnly(s.period.end)}.`);
  return null;
}

export async function planView(ctx, body) {
  const base = `/businesses/${ctx.active().businessId}/billing`;
  const canManage = ctx.can('billing.manage');
  const [o, catalog] = await Promise.all([api.get(base), api.get(`${base}/plans`)]);
  const s = o.subscription;
  const reload = () => planView(ctx, body);

  const meters = o.usage.rows.filter((r) => r.included !== 0 || r.used > 0).map((r) => h('div', { class: 'usage-row' },
    h('div', { class: 'row-wrap' }, h('strong', null, r.label), h('span', { class: 'spacer' }), h('span', { class: 'num muted' }, `${r.used.toLocaleString('en-US')} of ${r.included === null ? 'unlimited' : r.included.toLocaleString('en-US')} ${r.unitName}`)),
    r.included === null ? null : meter(r.share ?? 0, r.share >= 1 ? 'bad' : r.share >= 0.8 ? 'warn' : 'accent', `${r.label} used`),
    r.over > 0 && h('div', { class: 'muted' }, `${r.over.toLocaleString('en-US')} over the plan: ${money(r.overageMinor)}`)));
  const limits = o.limits.filter((l) => l.limit !== null).map((l) => h('div', { class: 'usage-row' }, h('div', { class: 'row-wrap' }, h('strong', null, LIMIT_LABEL[l.key] ?? l.key), h('span', { class: 'spacer' }), h('span', { class: 'num muted' }, `${l.used} of ${l.limit}`)), meter(l.limit ? Math.min(l.used / l.limit, 1) : 1, l.used >= l.limit ? 'warn' : 'accent', LIMIT_LABEL[l.key])));

  const choose = async (plan) => {
    const current = s.plan.key === plan.key;
    if (current && !s.pendingPlan) return;
    const upgrade = plan.priceMinor > s.priceMinor;
    const ok = await confirmDialog({ title: `Switch to ${plan.name}?`, message: s.unlimited || s.priceMinor === 0 || s.restricted || s.status === 'trialing' ? `${plan.name} starts now at ${money(plan.priceMinor)} a month. An invoice is issued at once.` : upgrade ? `${plan.name} starts now. You are charged for the rest of this period, minus the unused time on your current plan.` : `${plan.name} starts at the end of this period (${dateOnly(s.period.end)}). Nothing changes until then.`, confirmLabel: 'Switch plan' });
    if (!ok) return;
    try { const r = await api.post(`${base}/subscription/plan`, { planKey: plan.key }); toast({ title: r.effective === 'now' ? 'Plan changed' : 'Plan change scheduled', body: r.effective === 'now' ? `You are on ${plan.name}.` : `${plan.name} starts on ${dateOnly(r.at)}.` }); await ctx.refreshPlanStatus?.(); await reload(); }
    catch (e) { toast({ title: 'Could not change the plan', body: e.message, kind: 'bad' }); if (e instanceof ApiError && e.code === 'PAYMENT_REQUIRED') navigate('/billing/payments'); }
  };

  const planCards = catalog.items.map((p) => {
    const isCurrent = p.key === s.plan.key; const isPending = s.pendingPlan?.key === p.key;
    return h('div', { class: `card card-pad stack plan-card ${isCurrent ? 'is-current' : ''}`, 'data-testid': `plan-${p.key}` },
      h('div', { class: 'row-wrap' }, h('h3', null, p.name), isCurrent && badge('Current plan', 'accent'), isPending && badge('Starts next period', 'info')),
      h('div', { class: 'plan-price' }, h('span', { class: 'amount' }, money(p.priceMinor)), h('span', { class: 'muted' }, ' a month')),
      h('p', { class: 'muted' }, p.description),
      h('ul', { class: 'plan-list' }, ...INCLUDED_SHORT.filter(([u]) => p.included[u] > 0).map(([u, l]) => h('li', null, `${p.included[u].toLocaleString('en-US')} ${l}`)),
        h('li', null, `${p.limits.seats} team members, ${p.limits.websites} website${p.limits.websites === 1 ? '' : 's'}`),
        ...Object.entries(p.features).filter(([k, on]) => on && ['ai_agent', 'own_provider', 'custom_branding', 'priority_support'].includes(k)).map(([k]) => h('li', null, FEATURE_LABEL[k]))),
      canManage && !s.unlimited ? button({ label: isCurrent ? (isPending ? 'Stay on this plan' : 'Current plan') : 'Choose plan', kind: isCurrent ? 'default' : 'primary', disabled: isCurrent && !s.pendingPlan, onClick: () => (isCurrent ? api.post(`${base}/subscription/pending-plan/cancel`).then(reload) : choose(p)) }) : null);
  });

  const mode = selectField({ label: 'How you pay', name: 'billingMode', options: BILLING_MODE, value: s.billingMode });
  const policy = selectField({ label: 'When the included usage runs out', name: 'overagePolicy', options: OVERAGE, value: s.overagePolicy, hint: s.plan.key === 'trial' ? 'A trial always stops at the included amount.' : 'Extra use is billed at the overage rate of your plan.' });
  const cap = field({ label: 'Spending cap for extra use (BDT)', name: 'cap', type: 'number', value: s.spendingCapMinor ? String(s.spendingCapMinor / 100) : '', required: false, hint: 'Used with "up to a spending cap". Extra calls are held once the cap is reached.' });
  const low = field({ label: 'Low wallet balance alert (BDT)', name: 'low', type: 'number', value: s.walletLowThresholdMinor ? String(s.walletLowThresholdMinor / 100) : '', required: false });
  if (!canManage || s.plan.key === 'trial' || s.unlimited) { policy.select.disabled = s.plan.key === 'trial' || !canManage || s.unlimited; mode.select.disabled = !canManage || s.unlimited; }
  const save = button({ label: 'Save settings', kind: 'primary', onClick: () => form.requestSubmit(), disabled: !canManage });
  const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
    e.preventDefault();
    await busy(save, async () => {
      try {
        const patch = { billingMode: mode.select.value, overagePolicy: policy.select.value };
        if (cap.input.value !== '') patch.spendingCapMinor = Math.round(Number(cap.input.value) * 100);
        if (low.input.value !== '') patch.walletLowThresholdMinor = Math.round(Number(low.input.value) * 100);
        await api.patch(`${base}/settings`, patch); toast({ title: 'Billing settings saved' }); await reload();
      } catch (err) { cap.setError(''); toast({ title: 'Could not save', body: err.message, kind: 'bad' }); }
    });
  } }, h('div', { class: 'grid grid-2' }, mode.el, policy.el, cap.el, low.el), h('div', null, save));

  const cancelBtn = canManage && !s.unlimited && ['active', 'past_due'].includes(s.status)
    ? button({ label: s.cancelAtPeriodEnd ? 'Resume subscription' : 'Cancel at the end of the period', kind: s.cancelAtPeriodEnd ? 'primary' : 'default', onClick: async () => {
      if (!s.cancelAtPeriodEnd && !(await confirmDialog({ title: 'Cancel the subscription?', message: `You keep everything until ${dateOnly(s.period.end)}. After that live calling and messaging turn off. Your data stays.`, confirmLabel: 'Cancel at period end', danger: true }))) return;
      try { await api.put(`${base}/subscription/cancellation`, { cancel: !s.cancelAtPeriodEnd }); await reload(); } catch (e) { toast({ title: 'Could not update', body: e.message, kind: 'bad' }); }
    } }) : null;

  mount(body, h('div', { class: 'stack' }, statusBanner(s),
    section('Current plan', null, kv([['Plan', h('span', { class: 'row-wrap' }, h('strong', null, s.plan.name), statusBadge(s.status))], ['Price', s.unlimited ? 'No charge' : `${money(s.priceMinor)} a month${s.priceOverridden ? ' (agreed price)' : ''}`], ['Current period', `${dateOnly(s.period.start)} to ${dateOnly(s.period.end)}`], s.trialEndsAt && ['Trial ends', dateOnly(s.trialEndsAt)], ['Billing', s.billingMode === 'wallet' ? `Prepaid wallet (${money(s.walletBalanceMinor)})` : 'Invoice'], ['Amount owed', money(s.outstandingMinor)]]), cancelBtn),
    h('div', { class: 'grid grid-2' },
      section('Usage this period', 'Live use only. The test environment is free and never counted.', ...(meters.length ? meters : [h('p', { class: 'muted' }, 'Nothing used yet.')])),
      section('Plan limits', 'What your plan allows you to set up.', ...(limits.length ? limits : [h('p', { class: 'muted' }, 'This workspace has no limits.')]))),
    s.unlimited ? null : section('Choose a plan', 'Upgrades start now and are prorated. Downgrades start at the end of the period.', h('div', { class: 'grid grid-3 plans' }, ...planCards), o.settings.taxRateBps ? h('p', { class: 'muted' }, `Prices exclude ${o.settings.taxLabel} (${o.settings.taxRateBps / 100}%), which is added to each invoice.`) : null),
    s.unlimited ? null : section('Payment and usage settings', null, form)));
}

export async function invoicesView(ctx, body) {
  const base = `/businesses/${ctx.active().businessId}/billing`;
  const canManage = ctx.can('billing.manage');
  const { items } = await api.get(`${base}/invoices`);
  const reload = () => invoicesView(ctx, body);

  async function pay(inv, method) {
    try {
      if (method === 'wallet') { await api.post(`${base}/invoices/${inv.id}/pay`, { method }); toast({ title: 'Invoice paid from the wallet' }); await reload(); return; }
      const r = await api.post(`${base}/invoices/${inv.id}/pay`, { method: 'gateway' });
      navigate(`/pay/sandbox/${r.payment.id}`);
    } catch (e) { toast({ title: 'Could not start the payment', body: e.message, kind: 'bad' }); }
  }
  async function detail(row) {
    const { invoice: inv } = await api.get(`${base}/invoices/${row.id}`);
    const lines = dataTable({ columns: [{ label: 'Description', render: (l) => l.description }, { label: 'Quantity', num: true, render: (l) => l.quantity.toLocaleString('en-US') }, { label: 'Unit price', num: true, render: (l) => money(l.unitMinor) }, { label: 'Amount', num: true, render: (l) => money(l.amountMinor) }], rows: inv.lines });
    const dialog = openModal({ wide: true, title: `Invoice ${inv.number}`, description: `Issued ${dateOnly(inv.issuedAt)}, due ${dateOnly(inv.dueAt)}`,
      content: h('div', { class: 'stack' }, kv([['Status', statusBadge(inv.status)], ['Billed to', inv.billingDetails?.name], inv.billingDetails?.address && ['Address', inv.billingDetails.address], inv.billingDetails?.taxId && ['Tax ID', inv.billingDetails.taxId], ['Period', `${dateOnly(inv.periodStart)} to ${dateOnly(inv.periodEnd)}`]]), lines,
        h('div', { class: 'totals' }, h('div', null, 'Subtotal', h('span', { class: 'num' }, money(inv.subtotalMinor))), inv.taxMinor ? h('div', null, `Tax (${inv.taxRateBps / 100}%)`, h('span', { class: 'num' }, money(inv.taxMinor))) : null, h('div', { class: 'grand' }, 'Total', h('span', { class: 'num' }, money(inv.totalMinor))), inv.paidMinor ? h('div', null, 'Paid', h('span', { class: 'num' }, money(inv.paidMinor))) : null, inv.status === 'open' ? h('div', { class: 'grand' }, 'Amount due', h('span', { class: 'num' }, money(inv.dueMinor))) : null)),
      actions: [button({ label: 'Print', onClick: () => window.print() }), canManage && inv.status === 'open' ? button({ label: 'Pay from wallet', onClick: () => { dialog.close(); pay(inv, 'wallet'); } }) : null, canManage && inv.status === 'open' ? button({ label: 'Pay online', kind: 'primary', onClick: () => { dialog.close(); pay(inv, 'gateway'); } }) : button({ label: 'Close', onClick: () => dialog.close() })].filter(Boolean) });
  }

  mount(body, section('Invoices', 'Every invoice keeps the usage it was built from. Open one to see its lines.', dataTable({ testid: 'invoice-table',
    columns: [{ label: 'Number', render: (i) => h('strong', null, i.number) }, { label: 'Issued', render: (i) => dateOnly(i.issuedAt) }, { label: 'Due', render: (i) => dateOnly(i.dueAt) }, { label: 'Total', num: true, render: (i) => money(i.totalMinor) }, { label: 'Status', render: (i) => h('span', { class: 'row-wrap' }, statusBadge(i.status), i.overdue && badge('Overdue', 'bad')) }, { label: '', render: (i) => button({ label: i.status === 'open' && canManage ? 'Pay' : 'View', size: 'sm', kind: i.status === 'open' && canManage ? 'primary' : 'default', onClick: () => detail(i) }) }],
    rows: items, empty: emptyState({ iconName: 'inbox', title: 'No invoices yet', text: 'Invoices appear when you start a paid plan.' }) })));
}

export async function paymentsView(ctx, body) {
  const base = `/businesses/${ctx.active().businessId}/billing`;
  const canManage = ctx.can('billing.manage');
  const [wallet, payments] = await Promise.all([api.get(`${base}/wallet`), api.get(`${base}/payments`)]);
  const reload = () => paymentsView(ctx, body);
  const topup = () => {
    const amount = field({ label: 'Amount (BDT)', name: 'amount', type: 'number', placeholder: '5000', hint: 'The smallest top-up is BDT 500.' });
    const submit = button({ label: 'Continue to payment', kind: 'primary', onClick: () => form.requestSubmit() });
    const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
      e.preventDefault(); amount.setError('');
      await busy(submit, async () => { try { const r = await api.post(`${base}/wallet/topup`, { amountMinor: Math.round(Number(amount.input.value) * 100) }); dialog.close(); navigate(`/pay/sandbox/${r.payment.id}`); } catch (err) { amount.setError(err instanceof ApiError ? (err.fieldErrors().amountMinor ?? err.message) : err.message); } });
    } }, amount.el);
    const dialog = openModal({ title: 'Top up the wallet', description: 'The balance pays invoices and extra use when you pay from the wallet.', content: form, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
  };
  mount(body, h('div', { class: 'stack' },
    h('div', { class: 'grid grid-3' }, h('div', { class: 'card tile' }, h('div', { class: 'label' }, 'Wallet balance'), h('div', { class: 'value num', 'data-testid': 'wallet-balance' }, money(wallet.balanceMinor)), canManage ? button({ label: 'Top up', kind: 'primary', onClick: topup }) : null)),
    section('Wallet history', null, dataTable({ columns: [{ label: 'Date', render: (e) => formatDateTime(e.createdAt) }, { label: 'Type', render: (e) => e.kind.replace('_', ' ') }, { label: 'Note', render: (e) => e.note ?? '-' }, { label: 'Amount', num: true, render: (e) => money(e.amountMinor) }, { label: 'Balance', num: true, render: (e) => money(e.balanceAfterMinor) }], rows: wallet.entries, empty: h('p', { class: 'muted' }, 'No wallet activity yet.') })),
    section('Payments', null, dataTable({ testid: 'payment-table', columns: [{ label: 'Date', render: (p) => formatDateTime(p.createdAt) }, { label: 'For', render: (p) => (p.kind === 'wallet_topup' ? 'Wallet top-up' : 'Invoice') }, { label: 'Method', render: (p) => p.method }, { label: 'Amount', num: true, render: (p) => money(p.amountMinor) }, { label: 'Status', render: (p) => statusBadge(p.status) }, { label: '', render: (p) => (p.status === 'pending' && p.gateway === 'sandbox' ? button({ label: 'Continue', size: 'sm', onClick: () => navigate(`/pay/sandbox/${p.id}`) }) : null) }], rows: payments.items, empty: h('p', { class: 'muted' }, 'No payments yet.') }))));
  void reload;
}

/** The pretend gateway page of the sandbox: nothing is charged. */
export async function sandboxPayPage(ctx, el, paymentId) {
  const base = `/businesses/${ctx.active().businessId}/billing`;
  const { items } = await api.get(`${base}/payments`);
  const p = items.find((x) => x.id === paymentId);
  if (!p) { mount(el, h('div', { class: 'card' }, emptyState({ iconName: 'search', title: 'Payment not found', text: 'It may belong to another workspace.', action: h('a', { class: 'btn', href: '#/billing/payments' }, 'Back to payments') }))); return; }
  const finish = async (outcome) => {
    try { await api.post(`${base}/payments/${p.id}/sandbox-complete`, { outcome }); toast({ title: outcome === 'succeeded' ? 'Payment received' : 'Payment declined', kind: outcome === 'succeeded' ? 'ok' : 'info' }); await ctx.refreshPlanStatus?.(); navigate(`/billing/${p.kind === 'invoice' ? 'invoices' : 'payments'}`); }
    catch (e) { toast({ title: 'Could not finish', body: e.message, kind: 'bad' }); }
  };
  mount(el, h('div', { class: 'stack narrow' },
    banner('warn', 'Sandbox payment page. No money moves. A live payment gateway replaces this page when one is connected.'),
    h('div', { class: 'card card-pad stack' }, h('h2', null, 'Complete the payment'), kv([['For', p.kind === 'wallet_topup' ? 'Wallet top-up' : 'Invoice'], ['Amount', h('strong', null, money(p.amountMinor))], ['Status', statusBadge(p.status)]]),
      p.status === 'pending' ? h('div', { class: 'row-wrap' }, button({ label: 'Pay now (sandbox)', kind: 'primary', onClick: () => finish('succeeded') }), button({ label: 'Decline', onClick: () => finish('failed') })) : h('p', { class: 'muted' }, 'This payment is already settled.'))));
}
