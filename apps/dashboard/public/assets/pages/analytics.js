import { h, banner, pageHead, skeleton, emptyState, errorState, selectField, tabs, mount } from '../lib/ui.js';
import { operationsView } from './operations-analytics.js';
import { insightsView } from './insights.js';
import { api } from '../lib/api.js';
import { formatDateTime } from '../lib/format.js';
import { envBadge } from '../lib/integration-ui.js';
import { dayBars, meter, money, percent, seconds } from '../lib/voice-ui.js';

export async function analyticsPage(ctx, el, initialTab) {
  const active = ctx.active();
  const base = `/businesses/${active.businessId}`;
  const state = { env: 'live', days: '7', tab: ['operations', 'insights'].includes(initialTab) ? initialTab : 'calls' };
  const body = h('div', { class: 'stack' });
  const env = selectField({ label: 'Environment', name: 'env', small: true, value: state.env, options: [{ value: 'live', label: 'Live' }, { value: 'test', label: 'Test' }], onChange: (v) => { state.env = v; show(); } }).el;
  const days = selectField({ label: 'Period', name: 'days', small: true, value: state.days, options: [{ value: '1', label: 'Today' }, { value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }], onChange: (v) => { state.days = v; show(); } }).el;
  mount(el, h('div', { class: 'stack' }, pageHead({ title: 'Analytics', description: 'How the confirmation calls perform: who answers, who confirms, what it costs. Test calls and sample orders are not counted.', actions: h('div', { class: 'row-wrap' }, env, days) }), tabs([{ id: 'calls', label: 'Calls' }, { id: 'operations', label: 'Operations' }, { id: 'insights', label: 'Insights' }], state.tab, (id) => { state.tab = id; show(); }), body));

  async function show() {
    if (state.tab === 'operations') { await operationsView({ base, state }, body); return; }
    if (state.tab === 'insights') { await insightsView({ ctx, base, state }, body); return; }
    mount(body, h('div', { class: 'card card-pad' }, skeleton(5)));
    try {
      const r = await api.get(`${base}/reports/calls?environment=${state.env}&days=${state.days}`);
      const tile = (label, value, note) => h('div', { class: 'card tile' }, h('div', { class: 'label' }, label), h('div', { class: 'value num' }, value), note && h('div', { class: 'note' }, note));
      const rate = (label, share, tone) => h('div', { class: 'stack-sm' }, h('div', { class: 'row-wrap' }, h('span', null, label), h('strong', { class: 'num' }, percent(share))), h('div', { class: 'rate-bar' }, meter(share, tone ?? 'accent')));
      if (r.totals.calls === 0) { mount(body, h('div', { class: 'card' }, emptyState({ iconName: 'chart', title: 'No calls in this period', text: state.env === 'live' ? 'Live calls appear here once the live campaign is active and orders arrive. Switch to Test to see sandbox calls.' : 'Activate the test campaign and send a test order, or place a test call from Campaigns.' }))); return; }
      mount(body,
        h('div', { class: 'grid grid-4' }, tile('Calls', r.totals.calls, `${r.totals.finished} finished, ${r.totals.stillOpen} still open`), tile('Attempts', r.totals.attempts, `${r.averages.attemptsPerCall ?? '-'} per call`), tile('Confirmed', r.totals.confirmed, `${percent(r.rates.confirmationRate)} of finished calls`), tile('Average call length', seconds(r.averages.callDurationSeconds), 'Answered calls only')),
        h('div', { class: 'grid grid-2' },
          h('section', { class: 'card card-pad stack' }, h('h3', null, 'What happened to the calls'), rate('Confirmed (key 1)', r.rates.confirmationRate, 'ok'), rate('Cancellation requested (key 3)', r.rates.cancellationRequestRate, 'warn'), rate('Customer care (key 2)', r.rates.agentTransferRate, 'info'),
            h('p', { class: 'muted' }, `Not reached: ${r.totals.unreached}. Answered without a decision: ${r.totals.noResponse}. Needing review: ${r.totals.needsReview}.`)),
          h('section', { class: 'card card-pad stack' }, h('h3', null, 'What the network did'), rate('Answered', r.rates.answerRate, 'ok'), rate('No answer', r.rates.noAnswerRate, 'warn'), rate('Busy', r.rates.busyRate, 'warn'), rate('Failed', r.rates.failureRate, 'bad'))),
        h('div', { class: 'grid grid-2' },
          h('section', { class: 'card card-pad stack' }, h('h3', null, 'Cost'), h('div', { class: 'grid grid-2' }, tile('Total (estimate)', money(r.cost.totalMinor, r.cost.currency)), tile('Per confirmed order', r.cost.perConfirmedOrderMinor === null ? '-' : money(r.cost.perConfirmedOrderMinor, r.cost.currency), `${money(r.cost.perAttemptMinor ?? 0, r.cost.currency)} per attempt`)), h('p', { class: 'faint' }, 'Costs are estimates from the rates on your provider account until provider invoices are reconciled.')),
          h('section', { class: 'card card-pad stack' }, h('h3', null, 'By provider'), r.byProvider.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Account'), h('th', null, 'Attempts'), h('th', null, 'Answered'))), h('tbody', null, ...r.byProvider.map((p) => h('tr', null, h('td', null, p.label), h('td', { class: 'num' }, p.attempts), h('td', { class: 'num' }, `${p.answered} (${percent(p.attempts ? p.answered / p.attempts : null)})`)))))) : h('p', { class: 'muted' }, 'No provider data.'))),
        h('section', { class: 'card card-pad stack' }, h('div', { class: 'row-wrap' }, h('h3', null, 'Attempts and confirmations by day'), envBadge(state.env)), dayBars(r.byDay.map((d) => ({ label: d.date.slice(5), value: d.attempts })), { unit: ' attempts' }),
          h('div', { class: 'chart-legend' }, h('span', null, h('span', { class: 'swatch' }), 'Attempts per day'), h('span', { class: 'faint' }, `Confirmed orders: ${r.byDay.map((d) => d.confirmed).join(', ')}`))),
        banner('info', `From ${formatDateTime(r.from, active.timezone)}. Funnels, best time to call, experiments, anomalies and forecasts are in the Insights tab.`));
    } catch (e) { mount(body, errorState(e, show)); }
  }
  await show();
}
