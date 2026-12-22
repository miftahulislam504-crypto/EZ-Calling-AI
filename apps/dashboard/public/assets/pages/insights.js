import { h, mount, tabs, banner, button, emptyState, errorState, skeleton } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { money, percent } from '../lib/voice-ui.js';
import { funnelBars, minutesText, rateText, sectionHead, table, td, tile } from '../lib/insights-ui.js';
import { productsView, timeView, segmentsView, retriesView, agentsView } from './insights-cuts.js';
import { adviceView, forecastView } from './insights-advice.js';
import { experimentsView } from './insights-experiments.js';
import { anomaliesView, setupView } from './insights-health.js';

const VIEWS = [
  ['overview', 'Overview'], ['funnel', 'Funnel'], ['products', 'Products'], ['time', 'Contact time'], ['segments', 'Segments'], ['retries', 'Retries'], ['agents', 'Agents'],
  ['roi', 'Return'], ['advice', 'Advice'], ['experiments', 'Experiments'], ['anomalies', 'Anomalies'], ['forecast', 'Forecast'], ['setup', 'Setup'],
];
export const query = (state) => `environment=${state.env}&days=${state.days}`;

/** The Insights part of Analytics: business intelligence (plan 13.2) and optimization (plan 13.3). One tab per question a business owner asks. */
export async function insightsView({ ctx, base, state }, root) {
  state.insight ??= 'overview';
  const body = h('div', { class: 'stack' });
  const items = VIEWS.filter(([id]) => (id === 'agents' ? ctx.can('contactcenter.read') : true)).map(([id, label]) => ({ id, label }));
  const go = (id) => { state.insight = id; mount(root, h('div', { class: 'stack' }, tabs(items, id, go), body)); show(); };
  const env = { ctx, base, state, go };
  const views = { overview, funnel, products: productsView, time: timeView, segments: segmentsView, retries: retriesView, agents: agentsView, roi, advice: adviceView, experiments: experimentsView, anomalies: anomaliesView, forecast: forecastView, setup: setupView };
  async function show() {
    mount(body, h('div', { class: 'card card-pad' }, skeleton(5)));
    try { await (views[state.insight] ?? overview)(env, body); } catch (e) { mount(body, errorState(e, show)); }
  }
  mount(root, h('div', { class: 'stack' }, tabs(items, state.insight, go), body));
  await show();
}

async function overview({ base, state, go }, root) {
  const o = await api.get(`${base}/insights/overview?${query(state)}`);
  const t = o.funnel.totals;
  if (t.calls === 0) { mount(root, h('div', { class: 'card' }, emptyState({ iconName: 'chart', title: 'No calls in this period', text: 'Insights fill in as calls finish. Switch the environment or the period above, or place a test call first.' }))); return; }
  const attention = [];
  if (o.anomalies.open) attention.push(['anomalies', `${o.anomalies.open} unusual reading${o.anomalies.open === 1 ? '' : 's'} to look at`]);
  if (o.experiments.ready) attention.push(['experiments', `${o.experiments.ready} experiment${o.experiments.ready === 1 ? ' has' : 's have'} enough calls for a result`]);
  if (o.forecast.warnings) attention.push(['forecast', `${o.forecast.warnings} forecast warning${o.forecast.warnings === 1 ? '' : 's'} about capacity or budget`]);
  mount(root, h('div', { class: 'stack' },
    h('div', { class: 'grid grid-4' },
      tile('Calls', t.calls, `${t.answered} answered`), tile('Answer rate', percent(t.answerRate.rate), `of ${t.dialled} dialled`), tile('Confirmation rate', percent(t.confirmationRate.rate), `of ${t.answered} answered, ${rateText(t.confirmationRate)}`),
      tile('Return on calling', o.roi.reliable ? `${o.roi.totals.returnMultiple}x` : 'Not shown', o.roi.reliable ? `${money(o.roi.totals.confirmedValueMinor, o.roi.currency ?? 'BDT')} confirmed for ${money(o.roi.totals.costMinor, o.roi.currency ?? 'BDT')}` : o.roi.reasons[0])),
    h('section', { class: 'card card-pad stack' }, sectionHead('Order confirmation funnel', button({ label: 'Open the funnel', kind: 'ghost', size: 'sm', onClick: () => go('funnel') })), funnelBars(o.funnel.stages)),
    h('section', { class: 'card card-pad stack' }, h('h3', null, 'What needs attention'),
      attention.length ? h('div', { class: 'stack-sm' }, ...attention.map(([id, text]) => h('div', { class: 'row-wrap' }, h('span', null, text), button({ label: 'Open', kind: 'ghost', size: 'sm', onClick: () => go(id) })))) : h('p', { class: 'muted' }, 'Nothing needs attention. No unusual readings, no experiment waiting for a decision, no capacity or budget warning.'),
      o.forecast.nextDays.length ? h('p', { class: 'faint' }, `Expected attempts: ${o.forecast.nextDays.map((d) => `${d.date.slice(5)}: ${d.expected}`).join(', ')}.`) : null)));
}

async function funnel({ base, state }, root) {
  const purpose = state.purpose ?? 'order_confirmation';
  const f = await api.get(`${base}/insights/funnel?${query(state)}&purpose=${purpose}`);
  const b = f.branches; const nc = f.notCalled;
  const choose = h('select', { class: 'select select-sm', 'aria-label': 'Kind of calls', onChange: (e) => { state.purpose = e.target.value; funnel({ base, state }, root); } },
    ...[['order_confirmation', 'Order confirmations'], ['workflow_call', 'Workflow calls'], ['all', 'All calls']].map(([v, l]) => h('option', { value: v, selected: v === purpose ? true : undefined }, l)));
  choose.value = purpose;
  mount(root, h('div', { class: 'stack' },
    h('section', { class: 'card card-pad stack' }, sectionHead('From order to confirmation', choose), funnelBars(f.stages),
      h('p', { class: 'faint' }, `Median time to a decision: ${minutesText(f.minutes.medianToDecision)}. Median time to a confirmation: ${minutesText(f.minutes.medianToConfirmation)}.`)),
    h('div', { class: 'grid grid-3' }, tile('Confirmed', b.confirmed, rateText(f.totals.confirmationRate)), tile('Cancellation requested', b.cancellationRequested, rateText(f.totals.cancellationRate)), tile('Customer care', b.agent), tile('Not reached', b.unreached), tile('Stopped or blocked', b.stopped), tile('Still open', b.open)),
    nc ? h('section', { class: 'card card-pad stack' }, h('h3', null, 'Orders that never got a call'), nc.total === 0 ? h('p', { class: 'muted' }, 'Every order in this period has a planned call.')
      : table(['Reason', { label: 'Orders', num: true }], [h('tr', null, td('Phone number not valid'), td(nc.invalidPhone, true)), h('tr', null, td('Cancelled before the call'), td(nc.cancelledBeforeCall, true)), h('tr', null, td('Other (for example waiting for the customer to be eligible)'), td(nc.other, true))])) : null,
    banner('info', 'Each rate shows its interval: with few calls the range is wide, and the numbers should not be read as exact.')));
}

async function roi({ base, state }, root) {
  const r = await api.get(`${base}/insights/roi?${query(state)}`);
  const cur = r.currency ?? 'BDT';
  mount(root, h('div', { class: 'stack' },
    r.reliable ? h('div', { class: 'grid grid-3' }, tile('Confirmed order value', money(r.totals.confirmedValueMinor, cur)), tile('Calling cost', money(r.totals.costMinor, cur), 'From the usage ledger'), tile('Return multiple', `${r.totals.returnMultiple}x`, 'Confirmed value for each unit spent'))
      : banner('warn', h('div', { class: 'stack-sm' }, h('strong', null, 'A return figure is not shown because the revenue data cannot be trusted yet.'), ...r.reasons.map((x) => h('div', null, x)))),
    h('section', { class: 'card card-pad stack' }, h('h3', null, 'By campaign'), table(['Campaign', { label: 'Calls', num: true }, { label: 'Confirmed', num: true }, { label: 'Confirmed value', num: true }, { label: 'Cost', num: true }, { label: 'Cost per confirmed', num: true }, { label: 'Return', num: true }],
      r.rows.map((c) => h('tr', null, td(c.name), td(c.calls, true), td(c.confirmed, true), td(money(c.confirmedValueMinor, cur), true), td(money(c.costMinor, cur), true), td(c.costPerConfirmedMinor === null ? '-' : money(c.costPerConfirmedMinor, cur), true), td(c.returnMultiple === null ? '-' : `${c.returnMultiple}x`, true))))),
    banner('info', r.note)));
}
