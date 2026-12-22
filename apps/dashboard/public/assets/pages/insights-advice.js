import { h, mount, banner, badge } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { dayBars, money, percent } from '../lib/voice-ui.js';
import { WEEKDAYS, confidenceBadge, evidenceBadge, hourLabel, sectionHead, table, td, tile } from '../lib/insights-ui.js';

const q = (state) => `environment=${state.env}&days=${state.days}`;
const GAP_KEYS = { no_answer: 'No answer', busy: 'Busy', failed: 'Network failure', invalid_input: 'Invalid key', no_input: 'No key pressed' };
const gapsText = (gaps) => Object.entries(gaps ?? {}).map(([k, v]) => `${GAP_KEYS[k] ?? k}: ${Array.isArray(v) ? v.join(', ') : v} min`).join('; ') || 'defaults';

/** Advice on when to call and how to retry. Built after the contact policy; never applied by itself. */
export async function adviceView({ base, state }, root) {
  let segments = [];
  try { segments = (await api.get(`${base}/workflow-segments`)).items ?? []; } catch { segments = []; }
  const render = async () => {
    const r = await api.get(`${base}/insights/recommendations?${q(state)}${state.segmentId ? `&segmentId=${state.segmentId}` : ''}`);
    const pick = h('select', { class: 'select select-sm', 'aria-label': 'Customer segment', onChange: (e) => { state.segmentId = e.target.value || null; render(); } },
      h('option', { value: '' }, 'All customers'), ...segments.map((s) => h('option', { value: s.id, selected: s.id === state.segmentId ? true : undefined }, s.name)));
    pick.value = state.segmentId ?? '';
    const card = (title, ...rest) => h('section', { class: 'card card-pad advice-card' }, h('div', { class: 'advice-title' }, title), ...rest);
    const top = r.bestTime.windows;
    mount(root, h('div', { class: 'stack' },
      banner('info', h('div', { class: 'stack-sm' }, h('strong', null, 'Advice only. Nothing here changes a setting.'), h('div', null, r.guardrails.statement),
        h('div', { class: 'faint' }, `Quiet hours ${r.guardrails.quietHours}. Working hours ${r.guardrails.workingHours}. At least ${r.guardrails.minGapMinutes} minutes between calls to one customer. At most ${r.guardrails.dailyCapPerCustomer} calls a day and ${r.guardrails.weeklyCapPerCustomer} a week per customer.`))),
      h('div', { class: 'row-wrap' }, h('span', { class: 'muted' }, 'Look at'), pick),
      h('div', { class: 'grid grid-2' },
        card('Best time to reach customers',
          top.length ? h('div', { class: 'stack-sm' }, ...top.map((w) => h('div', { class: 'stack-sm' }, h('div', { class: 'row-wrap' }, h('strong', { class: 'num' }, w.label), evidenceBadge(w.evidence), confidenceBadge(w.confidence)),
            h('div', { class: 'muted' }, `${percent(w.answerRate)} answered against ${percent(r.bestTime.overall.rate)} across allowed hours (${w.upliftPoints > 0 ? '+' : ''}${w.upliftPoints} points), from ${w.attempts} attempts.`))))
            : h('p', { class: 'muted' }, r.bestTime.note),
          r.bestTime.excluded.length ? h('p', { class: 'faint' }, `Left out because the policy forbids them: ${r.bestTime.excluded.map((x) => x.label).join(', ')}.`) : null,
          h('p', { class: 'faint' }, 'Where you can choose when a first call happens, prefer these hours. Customers who asked for their own time are not part of this.')),
        card('Wait before a retry',
          r.retryGap.recommendation ? h('div', { class: 'stack-sm' }, h('div', { class: 'row-wrap' }, h('strong', { class: 'num' }, `About ${r.retryGap.recommendation.gapMinutes} minutes`), evidenceBadge(r.retryGap.recommendation.evidence), confidenceBadge(r.retryGap.recommendation.confidence)),
            h('div', { class: 'muted' }, `Retries after ${r.retryGap.recommendation.bucket.toLowerCase()} were answered ${percent(r.retryGap.recommendation.answerRate)} of the time, against ${percent(r.retryGap.recommendation.overallRate)} for all retries (${r.retryGap.recommendation.attempts} retries).`))
            : h('p', { class: 'muted' }, r.retryGap.reason),
          h('p', { class: 'faint' }, 'Never shorter than the minimum gap of the contact policy.'))),
      h('div', { class: 'grid grid-2' },
        card('How many attempts', h('p', { class: 'muted' }, r.attempts.suggestedMaxAttempts ? `Consider at most ${r.attempts.suggestedMaxAttempts} attempts. ${r.attempts.reason}` : r.attempts.reason)),
        card('Where the settings are now', table(['Campaign', { label: 'Max attempts', num: true }, 'Retry gaps'], r.campaigns.map((c) => h('tr', null, td(c.name), td(c.maxAttempts, true), td(gapsText(c.retryGaps)))), { empty: 'No campaigns in this environment.' }))),
      r.items.filter((i) => i.kind === 'provider_route').length ? card('Provider routes', ...r.items.filter((i) => i.kind === 'provider_route').map((i) => h('p', { class: 'muted' }, i.title))) : null,
      !r.enough ? banner('info', 'Advice grows firmer as more calls are attempted in more different hours. Until then it says so instead of guessing.') : null));
  };
  await render();
}

const STATUS_KIND = { ok: 'ok', tight: 'warn', over: 'bad', unknown: 'plain', at_risk: 'warn' };
const STATUS_LABEL = { ok: 'Fine', tight: 'Tight', over: 'Over the limit', unknown: 'Unknown', at_risk: 'At risk' };

/** Volume, line capacity and spend for the next days. A planning aid with a band, not a promise. */
export async function forecastView({ base, state }, root) {
  const f = await api.get(`${base}/insights/forecast?environment=${state.env}`);
  if (f.history.totalAttempts === 0) { mount(root, h('div', { class: 'card card-pad stack' }, h('h3', null, 'Not enough history to forecast'), h('p', { class: 'muted' }, 'The forecast needs a few weeks of attempts. Until then every day is shown as zero and no warning can be raised.'))); return; }
  const a = f.assumptions; const cur = 'BDT';
  mount(root, h('div', { class: 'stack' },
    f.warnings.length ? h('section', { class: 'card card-pad stack' }, h('h3', null, 'Warnings'), ...f.warnings.map((w) => h('div', { class: 'row-wrap' }, badge(w.severity === 'warning' ? 'Warning' : 'Possible', w.severity === 'warning' ? 'warn' : 'plain'), h('span', null, w.message)))) : banner('ok', 'No capacity or budget problem is expected in the next seven days.'),
    h('div', { class: 'grid grid-4' }, tile('Forecast confidence', `${f.confidence[0].toUpperCase()}${f.confidence.slice(1)}`, `${f.history.days} days of history`), tile('Recent trend', f.trend === null ? '-' : `${f.trend > 1 ? '+' : ''}${Math.round((f.trend - 1) * 100)}%`, 'Last 7 days against the 7 before'), tile('Line limit', a.concurrencyLimit ?? 'None set', 'Calls at the same time'), tile('Daily budget', a.dailyBudgetMinor ? money(a.dailyBudgetMinor, cur) : 'None set')),
    h('section', { class: 'card card-pad stack' }, sectionHead('Expected attempts per day'), dayBars(f.days.map((d) => ({ label: d.date.slice(5), value: d.expected })), { unit: ' attempts' }),
      table(['Day', { label: 'Expected', num: true }, { label: 'Likely range', num: true }, { label: 'Already booked', num: true }, { label: 'Peak hour', num: true }, { label: 'Lines needed', num: true }, 'Lines', { label: 'Expected spend', num: true }, 'Budget'],
        f.days.map((d) => h('tr', null, td(`${WEEKDAYS[d.weekday]} ${d.date.slice(5)}`), td(d.expected, true), td(`${d.low} to ${d.high}`, true), td(d.scheduled, true), td(d.capacity.peakHour === null ? '-' : hourLabel(d.capacity.peakHour), true), td(d.capacity.linesNeeded, true), h('td', null, badge(STATUS_LABEL[d.capacity.status], STATUS_KIND[d.capacity.status])), td(d.spendMinor === null ? '-' : money(d.spendMinor, cur), true), h('td', null, badge(STATUS_LABEL[d.budgetStatus] ?? d.budgetStatus, STATUS_KIND[d.budgetStatus] ?? 'plain')))))),
    h('section', { class: 'card card-pad stack' }, h('h3', null, 'How this is estimated'),
      h('p', { class: 'muted' }, `${f.note} A line is held for about ${a.lineSeconds} seconds per attempt (${a.lineSecondsSource}). Lines needed is the number that is enough in 19 of 20 busy moments at the peak hour.`),
      a.ratePerMinuteLimit ? h('p', { class: 'faint' }, `Provider limit: ${a.ratePerMinuteLimit} calls a minute.`) : null)));
}
