// Platform administration for the SaaS release: subscriptions, plans, invoices and payments. Review queues, support and the status page are in platform-ops.js.
import { h, badge, banner, button, busy, field, selectField, openModal, confirmDialog, toast, emptyState, mount } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { BILL_UNITS, FEATURE_KEYS, LIMIT_KEYS, SUBSCRIPTION_STATUSES, BILLING_MODES, OVERAGE_POLICIES } from '/shared/contracts/index.mjs';
import { dataTable, dateOnly, kv, section, statusBadge } from '../lib/saas-ui.js';
import { money } from '../lib/voice-ui.js';
import { formatDateTime, titleCase } from '../lib/format.js';

export function formDialog({ title, description, wide, content, submitLabel = 'Save', danger = false, onSubmit }) {
  const err = h('div', { 'aria-live': 'assertive' });
  const submit = button({ label: submitLabel, kind: danger ? 'danger-solid' : 'primary', onClick: async () => { mount(err, ''); await busy(submit, async () => { try { await onSubmit(); dialog.close(); } catch (e) { mount(err, banner('bad', e.message)); } }); } });
  const dialog = openModal({ title, description, wide, content: h('div', { class: 'stack' }, content, err), actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
  return dialog;
}
const tile = (label, value, note, testid) => h('div', { class: 'card tile' }, h('div', { class: 'label' }, label), h('div', { class: 'value num', ...(testid ? { 'data-testid': testid } : {}) }, value), note && h('div', { class: 'note' }, note));
const textarea = (label, rows = 3) => h('textarea', { class: 'input', rows });
const bdt = (v) => Math.round(Number(v) * 100);

export async function subscriptionsTab(ctx, body, reload) {
  const [o, subs, plans] = await Promise.all([api.get('/admin/billing/overview'), api.get('/admin/billing/subscriptions'), api.get('/admin/billing/plans')]);
  const run = async () => { try { const r = await api.post('/admin/billing/run'); toast({ title: 'Billing job finished', body: `${r.processed} workspaces processed.` }); await reload(); } catch (e) { toast({ title: 'Billing job failed', body: e.message, kind: 'bad' }); } };

  async function manage(row) {
    const d = await api.get(`/admin/billing/subscriptions/${row.businessId}`);
    const s = d.subscription;
    const plan = selectField({ label: 'Plan version', name: 'planId', options: [{ value: '', label: 'Keep the current plan' }, ...plans.items.map((p) => ({ value: p.id, label: `${p.name} v${p.version}${p.status === 'retired' ? ' (retired)' : ''}` }))], value: '' });
    const status = selectField({ label: 'Status', name: 'status', options: [{ value: '', label: 'Keep the current status' }, ...SUBSCRIPTION_STATUSES.map((x) => ({ value: x, label: titleCase(x) }))], value: '' });
    const extend = field({ label: 'Extend the trial by (days)', name: 'extend', type: 'number', required: false });
    const price = field({ label: 'Agreed monthly price (BDT)', name: 'price', type: 'number', required: false, hint: s.priceOverridden ? `Currently ${money(s.priceMinor)}.` : 'Leave empty to use the plan price.' });
    const mode = selectField({ label: 'Billing', name: 'mode', options: [{ value: '', label: 'Keep' }, ...BILLING_MODES.map((x) => ({ value: x, label: titleCase(x) }))], value: '' });
    const policy = selectField({ label: 'Extra usage', name: 'policy', options: [{ value: '', label: 'Keep' }, ...OVERAGE_POLICIES.map((x) => ({ value: x, label: titleCase(x) }))], value: '' });
    const walletAmount = field({ label: 'Wallet adjustment (BDT, negative to debit)', name: 'wallet', type: 'number', required: false });
    const walletNote = field({ label: 'Reason for the adjustment', name: 'walletNote', required: false });
    const dialog = formDialog({ wide: true, title: row.businessName, description: `${s.plan.name} v${s.plan.version}, ${titleCase(s.status)}`, submitLabel: 'Apply changes',
      content: h('div', { class: 'stack' },
        kv([['Period', `${dateOnly(s.period.start)} to ${dateOnly(s.period.end)}`], ['Owed', money(s.outstandingMinor)], ['Wallet', money(s.walletBalanceMinor)], ['Provider cost this period', money(d.usage.providerCostMinor)], ['Verified', row.verified ? 'Yes' : 'No']]),
        h('div', { class: 'grid grid-2' }, plan.el, status.el, extend.el, price.el, mode.el, policy.el, walletAmount.el, walletNote.el),
        h('div', { class: 'row-wrap' }, button({ label: 'Run billing for this workspace', size: 'sm', onClick: async () => { await api.post(`/admin/billing/subscriptions/${row.businessId}/run`); toast({ title: 'Billing job finished' }); dialog.close(); await reload(); } })),
        h('h4', null, 'History'), dataTable({ rows: d.history.slice(0, 12), columns: [{ label: 'When', render: (e) => formatDateTime(e.at) }, { label: 'Event', render: (e) => titleCase(e.kind) }, { label: 'Detail', render: (e) => h('code', null, JSON.stringify(e.detail).slice(0, 90)) }] })),
      onSubmit: async () => {
        const patch = {};
        if (plan.select.value) patch.planId = plan.select.value; if (status.select.value) patch.status = status.select.value; if (extend.input.value) patch.extendTrialDays = Number(extend.input.value);
        if (price.input.value !== '') patch.priceOverrideMinor = bdt(price.input.value); if (mode.select.value) patch.billingMode = mode.select.value; if (policy.select.value) patch.overagePolicy = policy.select.value;
        if (Object.keys(patch).length) await api.patch(`/admin/billing/subscriptions/${row.businessId}`, patch);
        if (walletAmount.input.value) { if (!walletNote.input.value) throw new Error('Give a reason for the wallet adjustment'); await api.post('/admin/billing/wallet/adjust', { businessId: row.businessId, amountMinor: bdt(walletAmount.input.value), note: walletNote.input.value }); }
        if (!Object.keys(patch).length && !walletAmount.input.value) throw new Error('Choose something to change');
        toast({ title: 'Subscription updated' }); await reload();
      } });
  }

  mount(body, h('div', { class: 'stack' },
    h('div', { class: 'grid grid-4' }, tile('Workspaces', o.workspaces, Object.entries(o.byStatus).map(([k, n]) => `${n} ${k.replace('_', ' ')}`).join(', ')), tile('Monthly recurring revenue', money(o.mrrMinor), 'Active paid plans', 'mrr'), tile('Receivables', money(o.receivablesMinor), `${o.openInvoices} open invoices, ${money(o.overdueMinor)} overdue`), tile('Received this month', money(o.receivedThisMonthMinor), `${o.trialsEndingSoon} trials end within 7 days`)),
    o.mode === 'private' ? banner('info', 'This is a private deployment (SAAS_MODE=private). Plans, quotas and verification are not enforced; subscriptions are kept so the data is ready.') : null,
    o.mailAdapter === 'sandbox' ? banner('warn', 'Email is on the sandbox adapter: nothing is sent. Invitations, email confirmation and password reset need a real mail adapter before launch.') : null,
    section('Subscriptions', 'One per workspace. Open one to change its plan, price, status or wallet.', h('div', { class: 'row-wrap' }, button({ label: 'Run billing job now', onClick: run })),
      dataTable({ testid: 'subscription-table', rows: subs.items, empty: emptyState({ iconName: 'building', title: 'No workspaces yet', text: '' }),
        columns: [{ label: 'Workspace', render: (r) => h('strong', null, r.businessName) }, { label: 'Plan', render: (r) => r.planName }, { label: 'Status', render: (r) => statusBadge(r.status) }, { label: 'Verified', render: (r) => (r.verified ? badge('Verified', 'ok') : badge('No', 'plain')) }, { label: 'Price', num: true, render: (r) => money(r.priceMinor) }, { label: 'Period ends', render: (r) => dateOnly(r.status === 'trialing' ? r.trialEndsAt : r.periodEnd) }, { label: 'Owed', num: true, render: (r) => money(r.outstandingMinor) }, { label: '', render: (r) => button({ label: 'Manage', size: 'sm', onClick: () => manage(r) }) }] }))));
}

export async function plansTab(ctx, body, reload) {
  const [{ items }, { settings }] = await Promise.all([api.get('/admin/billing/plans'), api.get('/admin/billing/settings')]);

  function editor(existing) {
    const key = field({ label: 'Plan key', name: 'key', value: existing?.key ?? '', readonly: Boolean(existing), hint: 'Lowercase letters, digits, dash or underscore. Publishing an existing key creates a new version.' });
    const name = field({ label: 'Name', name: 'name', value: existing?.name ?? '' });
    const price = field({ label: 'Monthly price (BDT)', name: 'price', type: 'number', value: existing ? String(existing.priceMinor / 100) : '0' });
    const trial = field({ label: 'Trial days', name: 'trial', type: 'number', value: String(existing?.trialDays ?? 0), required: false });
    const pub = h('input', { type: 'checkbox', checked: existing?.isPublic ?? true });
    const num = (group, id, value) => h('input', { class: 'input', type: 'number', min: '0', value: value ?? '', placeholder: group === 'included' ? 'Unlimited' : '', 'aria-label': `${group} ${id}` });
    const inc = Object.fromEntries(Object.keys(BILL_UNITS).map((u) => [u, num('included', u, existing?.included?.[u])]));
    const ovg = Object.fromEntries(Object.keys(BILL_UNITS).map((u) => [u, num('overage', u, existing?.overageMinor?.[u])]));
    const lim = Object.fromEntries(Object.keys(LIMIT_KEYS).map((k) => [k, num('limit', k, existing?.limits?.[k])]));
    const feat = Object.fromEntries(Object.keys(FEATURE_KEYS).map((k) => [k, h('input', { type: 'checkbox', checked: Boolean(existing?.features?.[k]) })]));
    const grid = (title, rows) => h('div', { class: 'stack-sm' }, h('h4', null, title), ...rows);
    return { key, name, price, trial, pub, inc, ovg, lim, feat, content: h('div', { class: 'stack' }, h('div', { class: 'grid grid-2' }, key.el, name.el, price.el, trial.el), h('label', { class: 'row-wrap' }, pub, 'Shown to customers'),
      grid('Included each month (empty is unlimited)', Object.entries(BILL_UNITS).map(([u, l]) => h('label', { class: 'kv-row' }, h('span', null, `${l.label} (${l.unit})`), inc[u]))),
      grid('Price per unit beyond the included amount (paisa)', Object.entries(BILL_UNITS).map(([u, l]) => h('label', { class: 'kv-row' }, h('span', null, l.label), ovg[u]))),
      grid('Limits (empty is unlimited)', Object.entries(LIMIT_KEYS).map(([k, l]) => h('label', { class: 'kv-row' }, h('span', null, l), lim[k]))),
      grid('Features', Object.entries(FEATURE_KEYS).map(([k, l]) => h('label', { class: 'row-wrap' }, feat[k], l)))) };
  }
  function publish(existing) {
    const e = editor(existing);
    formDialog({ wide: true, title: existing ? `New version of ${existing.name}` : 'Publish a plan', description: existing ? 'Existing subscribers keep the version they chose.' : 'A new plan appears in the catalog at once.', submitLabel: 'Publish',
      content: e.content, onSubmit: async () => {
        const read = (m, nullable) => Object.fromEntries(Object.entries(m).filter(([, i]) => nullable || i.value !== '').map(([k, i]) => [k, i.value === '' ? null : Number(i.value)]));
        await api.post('/admin/billing/plans', { key: e.key.input.value, name: e.name.input.value, priceMinor: bdt(e.price.input.value), trialDays: Number(e.trial.input.value || 0), isPublic: e.pub.checked, included: read(e.inc, true), overageMinor: read(e.ovg, false), limits: read(e.lim, true), features: Object.fromEntries(Object.entries(e.feat).map(([k, i]) => [k, i.checked])) });
        toast({ title: 'Plan published' }); await reload();
      } });
  }
  const tax = field({ label: 'Tax rate (percent)', name: 'tax', type: 'number', value: String(settings.taxRateBps / 100), hint: 'Added to every invoice. Confirm the rate with your accountant.' });
  const label = field({ label: 'Tax name', name: 'label', value: settings.taxLabel });
  const due = field({ label: 'Invoice payment terms (days)', name: 'due', type: 'number', value: String(settings.invoiceDueDays) });
  const grace = field({ label: 'Grace period after an invoice is overdue (days)', name: 'grace', type: 'number', value: String(settings.graceDays), hint: 'Live calling stays on during the grace period.' });
  const cancel = field({ label: 'Cancel a restricted subscription after (days)', name: 'cancel', type: 'number', value: String(settings.cancelAfterRestrictedDays) });
  const saveSettings = button({ label: 'Save billing settings', kind: 'primary', onClick: () => busy(saveSettings, async () => { try { await api.patch('/admin/billing/settings', { taxRateBps: Math.round(Number(tax.input.value) * 100), taxLabel: label.input.value, invoiceDueDays: Number(due.input.value), graceDays: Number(grace.input.value), cancelAfterRestrictedDays: Number(cancel.input.value) }); toast({ title: 'Billing settings saved' }); } catch (e) { toast({ title: 'Could not save', body: e.message, kind: 'bad' }); } }) });
  mount(body, h('div', { class: 'stack' },
    section('Plans', 'Prices are in BDT. A change creates a new version; subscribers keep theirs until you move them.', h('div', { class: 'row-wrap' }, button({ label: 'Publish a plan', kind: 'primary', onClick: () => publish(null) })),
      dataTable({ testid: 'plan-table', rows: items, columns: [{ label: 'Plan', render: (p) => h('strong', null, `${p.name}`) }, { label: 'Key', render: (p) => h('code', null, p.key) }, { label: 'Version', num: true, render: (p) => p.version }, { label: 'Price', num: true, render: (p) => money(p.priceMinor) }, { label: 'Status', render: (p) => statusBadge(p.status === 'active' ? 'active' : 'cancelled', titleCase(p.status)) }, { label: 'Shown', render: (p) => (p.isPublic ? 'Yes' : 'No') }, { label: '', render: (p) => (p.status === 'active' ? h('div', { class: 'row-wrap' }, button({ label: 'New version', size: 'sm', onClick: () => publish(p) }), !['trial', 'internal'].includes(p.key) ? button({ label: 'Retire', size: 'sm', onClick: async () => { if (await confirmDialog({ title: `Retire ${p.name}?`, message: 'It disappears from the catalog. Workspaces already on it keep it.', confirmLabel: 'Retire', danger: true })) { await api.post(`/admin/billing/plans/${p.key}/retire`); await reload(); } } }) : null) : null) }] })),
    section('Tax, payment terms and grace', null, h('div', { class: 'grid grid-2' }, tax.el, label.el, due.el, grace.el, cancel.el), h('div', null, saveSettings))));
}

export async function moneyTab(ctx, body, reload) {
  const [inv, pay, subs] = await Promise.all([api.get('/admin/billing/invoices'), api.get('/admin/billing/payments'), api.get('/admin/billing/subscriptions')]);
  const biz = (id = 'business') => selectField({ label: 'Workspace', name: id, options: subs.items.map((s) => ({ value: s.businessId, label: s.businessName })), value: subs.items[0]?.businessId });

  function manual() {
    const b = biz(); const desc = field({ label: 'Description', name: 'desc', placeholder: 'Set-up and training' }); const amount = field({ label: 'Amount (BDT, negative for a credit)', name: 'amount', type: 'number' }); const notes = field({ label: 'Note on the invoice', name: 'notes', required: false });
    formDialog({ title: 'Issue a manual invoice', description: 'For work the plans do not cover. It is due under the normal payment terms.', submitLabel: 'Issue invoice', content: h('div', { class: 'stack' }, b.el, desc.el, amount.el, notes.el), onSubmit: async () => { await api.post('/admin/billing/invoices', { businessId: b.select.value, items: [{ description: desc.input.value, amountMinor: bdt(amount.input.value) }], ...(notes.input.value ? { notes: notes.input.value } : {}) }); toast({ title: 'Invoice issued' }); await reload(); } });
  }
  function record() {
    const b = biz(); const kind = selectField({ label: 'Payment for', name: 'kind', options: [{ value: 'invoice', label: 'An invoice' }, { value: 'wallet_topup', label: 'Wallet top-up' }], value: 'invoice' });
    const invoice = selectField({ label: 'Invoice', name: 'invoice', options: [{ value: '', label: 'Choose a workspace first' }], value: '' });
    const amount = field({ label: 'Amount received (BDT)', name: 'amount', type: 'number' }); const ref = field({ label: 'Reference', name: 'ref', hint: 'The bank or mobile wallet transaction ID. Each reference is recorded once.' }); const note = field({ label: 'Note', name: 'note', required: false });
    const refresh = () => { const open = inv.items.filter((i) => i.businessId === b.select.value && i.status === 'open'); invoice.select.replaceChildren(...(open.length ? open.map((i) => h('option', { value: i.id }, `${i.number}, ${money(i.dueMinor)} due`)) : [h('option', { value: '' }, 'No open invoice')])); invoice.el.hidden = kind.select.value !== 'invoice'; const first = open[0]; if (first && kind.select.value === 'invoice') amount.input.value = String(first.dueMinor / 100); };
    b.select.addEventListener('change', refresh); kind.select.addEventListener('change', refresh); invoice.select.addEventListener('change', () => { const i = inv.items.find((x) => x.id === invoice.select.value); if (i) amount.input.value = String(i.dueMinor / 100); }); refresh();
    formDialog({ title: 'Record a payment', description: 'Use this for money received by bank transfer or mobile wallet.', submitLabel: 'Record payment', content: h('div', { class: 'stack' }, b.el, kind.el, invoice.el, amount.el, ref.el, note.el), onSubmit: async () => { await api.post('/admin/billing/payments', { businessId: b.select.value, kind: kind.select.value, ...(kind.select.value === 'invoice' ? { invoiceId: invoice.select.value } : {}), amountMinor: bdt(amount.input.value), reference: ref.input.value, ...(note.input.value ? { note: note.input.value } : {}) }); toast({ title: 'Payment recorded' }); await reload(); } });
  }
  const act = (i, what) => formDialog({ danger: true, title: what === 'void' ? `Void ${i.number}?` : `Write off ${i.number}?`, description: what === 'void' ? 'The invoice is cancelled. This only works while nothing is paid on it.' : `The ${money(i.dueMinor)} still due is written off as uncollectible.`, submitLabel: what === 'void' ? 'Void invoice' : 'Write off', content: what === 'void' ? (() => { const r = field({ label: 'Reason', name: 'reason' }); act.reason = r; return r.el; })() : h('span'),
    onSubmit: async () => { if (what === 'void') await api.post(`/admin/billing/invoices/${i.id}/void`, { reason: act.reason.input.value }); else await api.post(`/admin/billing/invoices/${i.id}/write-off`); toast({ title: what === 'void' ? 'Invoice voided' : 'Invoice written off' }); await reload(); } });

  mount(body, h('div', { class: 'stack' },
    section('Invoices', null, h('div', { class: 'row-wrap' }, button({ label: 'Issue a manual invoice', onClick: manual })),
      dataTable({ testid: 'admin-invoice-table', rows: inv.items, empty: h('p', { class: 'muted' }, 'No invoices yet.'), columns: [{ label: 'Number', render: (i) => h('strong', null, i.number) }, { label: 'Workspace', render: (i) => i.businessName }, { label: 'Issued', render: (i) => dateOnly(i.issuedAt) }, { label: 'Total', num: true, render: (i) => money(i.totalMinor) }, { label: 'Due', num: true, render: (i) => money(i.dueMinor) }, { label: 'Status', render: (i) => h('span', { class: 'row-wrap' }, statusBadge(i.status), i.overdue && badge('Overdue', 'bad')) }, { label: '', render: (i) => (i.status === 'open' ? h('div', { class: 'row-wrap' }, button({ label: 'Void', size: 'sm', onClick: () => act(i, 'void') }), button({ label: 'Write off', size: 'sm', onClick: () => act(i, 'writeoff') })) : null) }] })),
    section('Payments', null, h('div', { class: 'row-wrap' }, button({ label: 'Record a payment', kind: 'primary', onClick: record })),
      dataTable({ testid: 'admin-payment-table', rows: pay.items, empty: h('p', { class: 'muted' }, 'No payments yet.'), columns: [{ label: 'When', render: (p) => formatDateTime(p.createdAt) }, { label: 'Workspace', render: (p) => p.businessName }, { label: 'For', render: (p) => (p.kind === 'wallet_topup' ? 'Wallet top-up' : 'Invoice') }, { label: 'Method', render: (p) => p.method }, { label: 'Reference', render: (p) => p.reference ?? '-' }, { label: 'Amount', num: true, render: (p) => money(p.amountMinor) }, { label: 'Status', render: (p) => statusBadge(p.status) }] }))));
}
