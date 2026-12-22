import { h, mount, banner } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { dayBars, money, percent, seconds } from '../lib/voice-ui.js';
import { WEEKDAYS, heatmap, noData, rateCell, sectionHead, table, td, tile } from '../lib/insights-ui.js';

const q = (state) => `environment=${state.env}&days=${state.days}`;
const outcomeHead = ['Calls', 'Answered', 'Confirmed', 'Cancellation requests', 'Cost per confirmed'].map((label, i) => ({ label, num: true, i }));
const outcomeCells = (r) => [td(r.calls, true), rateCell(r.answerRate), rateCell(r.confirmationRate), rateCell(r.cancellationRate), td(r.costPerConfirmedMinor === null ? '-' : money(r.costPerConfirmedMinor), true)];

export async function productsView({ base, state }, root) {
  const r = await api.get(`${base}/insights/products?${q(state)}`);
  const groupRows = r.groups.map((g) => h('tr', null, td(g.name), ...outcomeCells(g)));
  if (r.other) groupRows.push(h('tr', null, td(r.other.name), ...outcomeCells(r.other)));
  mount(root, h('div', { class: 'stack' },
    h('section', { class: 'card card-pad stack' }, h('h3', null, 'By product group'),
      r.groups.length ? table(['Group', ...outcomeHead], groupRows) : h('p', { class: 'muted' }, 'No product groups yet. Orders carry items but no category, so you define your own groups in Setup, for example every SKU that starts with SH- is Shirts.')),
    h('section', { class: 'card card-pad stack' }, h('h3', null, 'By product'), table(['Product', ...outcomeHead], r.products.map((p) => h('tr', null, td(p.sku ? `${p.name} (${p.sku})` : p.name), ...outcomeCells(p))), { empty: 'No orders with items in this period.' })),
    banner('info', r.note)));
}

export async function timeView({ base, state }, root) {
  const r = await api.get(`${base}/insights/contact-time?${q(state)}`);
  const total = r.hours.reduce((s, x) => s + x.attempts, 0);
  if (!total) { mount(root, noData('No attempts in this period', 'The heat map fills in as calls are attempted.')); return; }
  mount(root, h('div', { class: 'stack' },
    h('section', { class: 'card card-pad stack' }, sectionHead('Answer rate by weekday and hour'), heatmap(r.heat, r.allowedHours),
      h('div', { class: 'heat-legend' }, h('span', null, 'Answer rate:'), ...[['heat-l2', 'under 45%'], ['heat-l3', '45 to 60%'], ['heat-l4', '60 to 75%'], ['heat-l5', '75% or more'], ['heat-l1', 'fewer than 3 attempts']].map(([c, t]) => h('span', { class: 'row-wrap' }, h('span', { class: `heat-cell ${c}` }), t)), h('span', { class: 'faint' }, 'Faded hours are outside the hours the contact policy allows.'))),
    h('div', { class: 'grid grid-2' },
      h('section', { class: 'card card-pad stack' }, h('h3', null, 'Answer rate by hour'), dayBars(r.hours.map((x) => ({ label: String(x.hour).padStart(2, '0'), value: Math.round((x.answerRate.rate ?? 0) * 100) })), { unit: ' %' })),
      h('section', { class: 'card card-pad stack' }, h('h3', null, 'By weekday'), table(['Day', { label: 'Attempts', num: true }, { label: 'Answered', num: true }], r.byWeekday.filter((d) => d.attempts > 0).map((d) => h('tr', null, td(WEEKDAYS[d.weekday]), td(d.attempts, true), rateCell(d.answerRate))))),
    ),
    r.note ? banner('info', r.note) : null));
}

export async function segmentsView({ base, state }, root) {
  const r = await api.get(`${base}/insights/segments?${q(state)}`);
  const rows = [h('tr', { class: 'row-strong' }, td('Everyone'), ...outcomeCells(r.overall)), ...r.segments.map((s) => h('tr', null, td(s.name), ...outcomeCells(s)))];
  mount(root, h('div', { class: 'stack' },
    h('section', { class: 'card card-pad stack' }, h('h3', null, 'Customer segments'), table(['Segment', ...outcomeHead], rows),
      r.segments.length ? null : h('p', { class: 'muted' }, 'No saved segments yet. Create segments in Workflows, Segments and they appear here with their results.')),
    banner('info', r.note)));
}

export async function retriesView({ base, state }, root) {
  const r = await api.get(`${base}/insights/retries?${q(state)}`);
  const y = r.yield; const g = r.gaps;
  if (!r.byAttempt.length) { mount(root, noData('No attempts in this period', 'Retry results appear once calls have been attempted.')); return; }
  mount(root, h('div', { class: 'stack' },
    h('section', { class: 'card card-pad stack' }, h('h3', null, 'What each attempt adds'),
      table(['Attempt', { label: 'Attempts', num: true }, { label: 'Answered', num: true }, { label: 'New decisions', num: true }, { label: 'Share of all decisions', num: true }, { label: 'Cost per decision', num: true }],
        y.rows.map((row, i) => h('tr', null, td(`Attempt ${row.attemptNo}`), td(row.attempts, true), rateCell(r.byAttempt[i].answerRate), td(row.newDecisions, true), td(percent(row.shareOfDecisions), true), td(row.costPerDecisionMinor === null ? '-' : money(row.costPerDecisionMinor), true)))),
      h('p', { class: 'muted' }, y.suggestedMaxAttempts ? `Advice: attempts beyond number ${y.suggestedMaxAttempts} add little. ${y.reason}` : y.reason)),
    h('section', { class: 'card card-pad stack' }, h('h3', null, 'Does the wait before a retry matter?'),
      table(['Wait since the last attempt', { label: 'Retries', num: true }, { label: 'Answered', num: true }, { label: 'Decided', num: true }], g.buckets.filter((b) => b.attempts > 0).map((b) => h('tr', null, td(b.label), td(b.attempts, true), td(b.answerRate === null ? '-' : `${percent(b.answerRate)} (low end ${percent(b.answerLow)})`, true), td(percent(b.decisionRate), true))), { empty: 'No retries yet.' }),
      h('p', { class: 'muted' }, g.recommendation ? `Retries after ${g.recommendation.bucket.toLowerCase()} were answered most often.` : g.reason)),
    banner('info', 'Only waits that your settings have actually produced can be compared. To learn about a different wait, change the retry gaps of a campaign for a while.')));
}

export async function agentsView({ base, state }, root) {
  const r = await api.get(`${base}/insights/agents?${q(state)}`);
  mount(root, h('div', { class: 'stack' },
    h('div', { class: 'grid grid-4' }, tile('Transfers offered', r.totals.offered), tile('Taken', r.totals.connected, `${r.totals.missed} missed`), tile('Closed with an outcome', r.totals.closed, `${r.totals.noOutcome} without an outcome`, r.totals.noOutcome ? 'warn' : undefined), tile('Resolved share', percent(r.totals.resolvedShare.rate), `of ${r.totals.closed} closed`)),
    h('section', { class: 'card card-pad stack' }, h('h3', null, 'By agent or number'),
      table(['Agent or number', { label: 'Offered', num: true }, { label: 'Taken', num: true }, { label: 'Missed', num: true }, { label: 'Average talk', num: true }, { label: 'Closed', num: true }, { label: 'Resolved', num: true }, { label: 'Follow-up', num: true }, { label: 'Escalated', num: true }, { label: 'No outcome', num: true }],
        r.agents.map((a) => h('tr', null, td(a.name), td(a.offered, true), td(a.connected, true), td(a.missed, true), td(seconds(a.averageTalkSeconds), true), td(a.closed, true), rateCell(a.resolvedShare), td(percent(a.followUpShare), true), td(percent(a.escalatedShare), true), td(a.noOutcome, true))), { empty: 'No transfers in this period.' })),
    banner('info', r.note)));
}
