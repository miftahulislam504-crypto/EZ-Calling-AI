import { h, mount, banner, emptyState, errorState, skeleton } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { dayBars, meter, money, percent } from '../lib/voice-ui.js';

/** The cost dashboard: where the money goes, from the usage ledger. */
export async function costsView({ base, state }, root) {
  mount(root, h('div', { class: 'card card-pad' }, skeleton(5)));
  try {
    const r = await api.get(`${base}/usage/costs?environment=${state.env}&days=${state.days}`);
    const tile = (label, value, note) => h('div', { class: 'card tile' }, h('div', { class: 'label' }, label), h('div', { class: 'value num' }, value), note && h('div', { class: 'note' }, note));
    const m = (v) => (v === null || v === undefined ? '-' : money(v, r.currency));
    const b = r.budget;
    if (r.totals.attempts === 0) { mount(root, h('div', { class: 'card' }, emptyState({ iconName: 'chart', title: 'No costs in this period', text: 'Costs appear once calls are placed. Set the rates on your provider account so the estimates mean something.' }))); return; }
    const table = (head, rows) => h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ...head.map((x) => h('th', null, x)))), h('tbody', null, ...rows)));
    const gauge = b.dailyBudgetMinor === null ? h('p', { class: 'muted' }, 'No daily budget is set. Set one in Customers and contact policy and calls stop for the day when it is used up.')
      : h('div', { class: 'stack-sm' }, h('div', { class: 'row-wrap' }, h('strong', { class: 'num' }, `${m(b.spentTodayMinor)} of ${m(b.dailyBudgetMinor)}`), h('span', { class: 'muted' }, `${m(b.remainingMinor)} left today`)), meter(b.usedShare ?? 0, b.usedShare >= 1 ? 'bad' : b.usedShare >= 0.8 ? 'warn' : 'accent', 'Share of the daily budget used'));
    const worst = r.spendIncidents[0];
    mount(root, h('div', { class: 'stack' },
      worst && banner(worst.severity === 'critical' ? 'bad' : 'warn', h('strong', null, `${worst.title}. `), worst.summary),
      h('div', { class: 'grid grid-4' }, tile('Total (estimate)', m(r.totals.costMinor), `${r.totals.attempts} attempts, ${r.totals.connectedMinutes} connected minutes`), tile('Per answered call', m(r.totals.costPerAnsweredCallMinor)), tile('Per confirmed order', m(r.totals.costPerConfirmedOrderMinor), 'Includes retries'), tile('Per connected minute', m(r.totals.costPerConnectedMinuteMinor))),
      h('div', { class: 'grid grid-2' },
        h('section', { class: 'card card-pad stack' }, h('h3', null, 'Budget'), gauge, h('div', { class: 'grid grid-2' }, tile('This month so far', m(b.monthToDateMinor)), tile('Average spend day', m(b.averagePerSpendDayMinor)))),
        h('section', { class: 'card card-pad stack' }, h('h3', null, 'Today by hour'), dayBars(r.todayByHour.map((x) => ({ label: String(x.hour).padStart(2, '0'), value: Math.round(x.costMinor) / 100 })), { unit: ` ${r.currency}` }))),
      h('section', { class: 'card card-pad stack' }, h('h3', null, 'Cost by day'), dayBars(r.byDay.map((d) => ({ label: d.date.slice(5), value: Math.round(d.costMinor) / 100 })), { unit: ` ${r.currency}` })),
      h('div', { class: 'grid grid-2' },
        h('section', { class: 'card card-pad stack' }, h('h3', null, 'By provider'), table(['Account', 'Attempts', 'Per attempt', 'Per minute', 'Cost'], r.byProvider.map((p) => h('tr', null, h('td', null, p.label), h('td', { class: 'num' }, p.attempts), h('td', { class: 'num' }, m(p.costPerAttemptMinor)), h('td', { class: 'num' }, m(p.costPerMinuteMinor)), h('td', { class: 'num' }, m(p.costMinor)))))),
        h('section', { class: 'card card-pad stack' }, h('h3', null, 'By campaign'), table(['Campaign', 'Calls', 'Confirmed', 'Per confirmed', 'Cost'], r.byCampaign.map((c) => h('tr', null, h('td', null, c.name), h('td', { class: 'num' }, c.calls), h('td', { class: 'num' }, `${c.confirmed} (${percent(c.calls ? c.confirmed / c.calls : null)})`), h('td', { class: 'num' }, m(c.costPerConfirmedOrderMinor)), h('td', { class: 'num' }, m(c.costMinor))))))),
      h('section', { class: 'card card-pad stack' }, h('h3', null, 'Most expensive calls'), table(['Order', 'Attempts', 'Connected', 'Cost'], r.topCalls.map((c) => h('tr', null, h('td', null, c.externalOrderId ?? 'Test call'), h('td', { class: 'num' }, c.attempts), h('td', { class: 'num' }, `${Math.round(c.seconds / 6) / 10} min`), h('td', { class: 'num' }, m(c.costMinor)))))),
      banner('info', r.note)));
  } catch (e) { mount(root, errorState(e, () => costsView({ base, state }, root))); }
}
