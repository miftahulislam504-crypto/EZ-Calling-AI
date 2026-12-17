import { h, banner, pageHead, skeleton, errorState, selectField, tabs, mount } from '../lib/ui.js';
import { costsView } from './costs.js';
import { api } from '../lib/api.js';
import { dayBars, meter, money } from '../lib/voice-ui.js';
import { invoicesView, paymentsView, planView } from './billing-tabs.js';

const TABS = ['usage', 'costs', 'plan', 'invoices', 'payments'];

export async function usagePage(ctx, el, initialTab) {
  const active = ctx.active();
  const base = `/businesses/${active.businessId}`;
  const state = { env: 'live', days: '14', tab: TABS.includes(initialTab) ? initialTab : 'usage' };
  const body = h('div', { class: 'stack' });
  const env = selectField({ label: 'Environment', name: 'env', small: true, value: state.env, options: [{ value: 'live', label: 'Live' }, { value: 'test', label: 'Test' }], onChange: (v) => { state.env = v; show(); } }).el;
  const days = selectField({ label: 'Period', name: 'days', small: true, value: state.days, options: [{ value: '7', label: 'Last 7 days' }, { value: '14', label: 'Last 14 days' }, { value: '30', label: 'Last 30 days' }], onChange: (v) => { state.days = v; show(); } }).el;
  const filters = h('div', { class: 'row-wrap' }, env, days);
  const syncFilters = () => { filters.style.display = ['usage', 'costs'].includes(state.tab) ? '' : 'none'; };
  mount(el, h('div', { class: 'stack' }, pageHead({ title: 'Usage and billing', description: 'Your plan, what you have used, invoices and payments. Usage comes from the usage ledger; the test environment is free and never billed.', actions: filters }),
    tabs([{ id: 'usage', label: 'Usage' }, { id: 'costs', label: 'Cost dashboard' }, ...(ctx.can('billing.read') ? [{ id: 'plan', label: 'Plan' }, { id: 'invoices', label: 'Invoices' }, { id: 'payments', label: 'Payments and wallet' }] : [])], state.tab, (id) => { state.tab = id; history.replaceState(null, '', `#/billing/${id}`); show(); }), body));
  syncFilters();

  async function show() {
    syncFilters();
    const saas = { plan: planView, invoices: invoicesView, payments: paymentsView }[state.tab];
    if (saas) { mount(body, h('div', { class: 'card card-pad' }, skeleton(4))); try { await saas(ctx, body); } catch (e) { mount(body, errorState(e, show)); } return; }
    if (state.tab === 'costs') { await costsView({ base, state }, body); return; }
    mount(body, h('div', { class: 'card card-pad' }, skeleton(4)));
    try {
      const u = await api.get(`${base}/usage?environment=${state.env}&days=${state.days}`);
      const tile = (label, value, note) => h('div', { class: 'card tile' }, h('div', { class: 'label' }, label), h('div', { class: 'value num' }, value), note && h('div', { class: 'note' }, note));
      const budget = u.today.dailyBudgetMinor;
      const gauge = budget === null ? h('p', { class: 'muted' }, 'No daily budget is set. Set one in Customers and contact policy to stop calls when the day costs too much.')
        : h('div', { class: 'stack-sm' }, h('div', { class: 'row-wrap' }, h('strong', { class: 'num' }, `${money(u.today.spentMinor)} of ${money(budget)}`), h('span', { class: 'muted' }, 'spent today')), meter(u.today.budgetUsedShare ?? 0, u.today.budgetUsedShare >= 1 ? 'bad' : u.today.budgetUsedShare >= 0.8 ? 'warn' : 'accent', `${Math.round((u.today.budgetUsedShare ?? 0) * 100)} percent of the daily budget used`));
      mount(body,
        h('div', { class: 'grid grid-4' }, tile('Call attempts', u.totals.attempts, `Last ${u.days} days`), tile('Connected minutes', u.totals.connectedMinutes, 'Time customers were on the line'), tile('Estimated cost', money(u.totals.costMinor, u.currency), 'From provider rates'), tile('Spent today', money(u.today.spentMinor, u.currency), budget === null ? 'No daily budget' : `Budget ${money(budget, u.currency)}`)),
        h('section', { class: 'card card-pad stack' }, h('h3', null, 'Daily budget'), gauge),
        h('section', { class: 'card card-pad stack' }, h('h3', null, 'Estimated cost by day'), dayBars(u.byDay.map((d) => ({ label: d.date.slice(5), value: Math.round(d.costMinor) / 100 })), { unit: ` ${u.currency}` })),
        h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Usage ledger by day')), h('div', { class: 'table-wrap' }, h('table', { class: 'table', 'data-testid': 'usage-table' }, h('thead', null, h('tr', null, h('th', null, 'Day'), h('th', null, 'Attempts'), h('th', null, 'Connected minutes'), h('th', null, 'Estimated cost'))),
          h('tbody', null, ...[...u.byDay].reverse().map((d) => h('tr', null, h('td', null, d.date), h('td', { class: 'num' }, d.attempts), h('td', { class: 'num' }, (d.connectedSeconds / 60).toFixed(1)), h('td', { class: 'num' }, money(d.costMinor, u.currency)))))))),
        banner('info', u.note));
    } catch (e) { mount(body, errorState(e, show)); }
  }
  await show();
}
