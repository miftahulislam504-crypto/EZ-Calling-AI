import { h, mount, banner, emptyState, errorState, skeleton } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { dayBars, percent, seconds } from '../lib/voice-ui.js';

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Operations analytics: when calls work best, which attempt converts, how long a decision takes, how the team handles transfers. */
export async function operationsView({ base, state }, root) {
  mount(root, h('div', { class: 'card card-pad' }, skeleton(5)));
  try {
    const r = await api.get(`${base}/reports/operations?environment=${state.env}&days=${state.days === '1' ? '1' : state.days}`);
    const tile = (label, value, note) => h('div', { class: 'card tile' }, h('div', { class: 'label' }, label), h('div', { class: 'value num' }, value), note && h('div', { class: 'note' }, note));
    const table = (head, rows) => h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ...head.map((x) => h('th', null, x)))), h('tbody', null, ...rows)));
    const total = r.byHour.reduce((s, x) => s + x.attempts, 0);
    if (total === 0) { mount(root, h('div', { class: 'card' }, emptyState({ iconName: 'chart', title: 'No attempts in this period', text: 'The hour, attempt and campaign views fill in as calls finish.' }))); return; }
    const best = r.byHour.filter((x) => x.attempts >= 3 && x.confirmationRate !== null).sort((a, b) => b.confirmationRate - a.confirmationRate)[0];
    const w = r.workflow; const t = r.transfers;
    mount(root, h('div', { class: 'stack' },
      h('div', { class: 'grid grid-4' }, tile('Decided', w.decided, `of ${w.finished} finished calls`), tile('Attempts per order', w.averageAttemptsPerOrder ?? '-', 'Average, finished calls'), tile('Median time to a decision', w.medianMinutesToDecision === null ? '-' : `${w.medianMinutesToDecision} min`, 'From the order to the customer decision'), tile('Best hour to call', best ? `${String(best.hour).padStart(2, '0')}:00` : '-', best ? `${percent(best.confirmationRate)} confirmed of answered` : 'Needs more calls')),
      h('div', { class: 'grid grid-2' },
        h('section', { class: 'card card-pad stack' }, h('h3', null, 'Attempts by hour'), dayBars(r.byHour.map((x) => ({ label: String(x.hour).padStart(2, '0'), value: x.attempts })), { unit: ' attempts' }), h('p', { class: 'faint' }, 'Local time of the business. Calls outside the allowed hours do not appear.')),
        h('section', { class: 'card card-pad stack' }, h('h3', null, 'Answer rate by hour'), dayBars(r.byHour.map((x) => ({ label: String(x.hour).padStart(2, '0'), value: Math.round((x.answerRate ?? 0) * 100) })), { unit: ' %' }))),
      h('div', { class: 'grid grid-2' },
        h('section', { class: 'card card-pad stack' }, h('h3', null, 'By weekday'), table(['Day', 'Attempts', 'Answered', 'Confirmed'], r.byWeekday.filter((x) => x.attempts > 0).map((x) => h('tr', null, h('td', null, WEEKDAY[x.weekday]), h('td', { class: 'num' }, x.attempts), h('td', { class: 'num' }, `${x.answered} (${percent(x.answerRate)})`), h('td', { class: 'num' }, `${x.confirmed} (${percent(x.confirmationRate)})`))))),
        h('section', { class: 'card card-pad stack' }, h('h3', null, 'Does retrying help?'), table(['Attempt', 'Attempts', 'Answered', 'Confirmed'], r.byAttemptNo.map((x) => h('tr', null, h('td', null, `Attempt ${x.attemptNo}`), h('td', { class: 'num' }, x.attempts), h('td', { class: 'num' }, `${x.answered} (${percent(x.answerRate)})`), h('td', { class: 'num' }, `${x.confirmed} (${percent(x.confirmationRate)})`)))))),
      h('section', { class: 'card card-pad stack' }, h('h3', null, 'By campaign'), table(['Campaign', 'Calls', 'Confirmed', 'Cancellation requests', 'To customer care', 'Not reached'], r.byCampaign.map((c) => h('tr', null, h('td', null, c.name), h('td', { class: 'num' }, c.calls), h('td', { class: 'num' }, `${c.confirmed} (${percent(c.confirmationRate)})`), h('td', { class: 'num' }, c.cancellationRequested), h('td', { class: 'num' }, c.agentTransferred), h('td', { class: 'num' }, c.unreached))))),
      h('section', { class: 'card card-pad stack' }, h('h3', null, 'Customer care transfers'),
        t.totals.offered === 0 ? h('p', { class: 'muted' }, 'No transfers in this period.') : h('div', { class: 'stack' }, h('div', { class: 'grid grid-4' }, tile('Offered', t.totals.offered), tile('Taken', t.totals.connected, `${percent(t.totals.offered ? t.totals.connected / t.totals.offered : null)} of offered`), tile('Average ring time', seconds(t.totals.averageRingSeconds)), tile('Average talk time', seconds(t.totals.averageTalkSeconds))),
          table(['Agent or number', 'Offered', 'Taken', 'Missed', 'Avg ring', 'Avg talk'], t.byAgent.map((a) => h('tr', null, h('td', null, a.name), h('td', { class: 'num' }, a.offered), h('td', { class: 'num' }, a.connected), h('td', { class: 'num' }, a.missed), h('td', { class: 'num' }, seconds(a.averageRingSeconds)), h('td', { class: 'num' }, seconds(a.averageTalkSeconds))))))),
      banner('info', 'Cuts by product, category and customer segment arrive with the workflow builder in Phase 5; forecasting and best-time recommendations arrive with the optimisation phase.')));
  } catch (e) { mount(root, errorState(e, () => operationsView({ base, state }, root))); }
}
