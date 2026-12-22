import { h, badge } from './ui.js';
import { percent } from './voice-ui.js';

// Small building blocks shared by the Insights views. Every rate is shown with how many calls stand behind it, because a percentage on ten calls is not a percentage on a thousand.

export const tile = (label, value, note, tone) => h('div', { class: `card tile${tone ? ` tile-${tone}` : ''}` }, h('div', { class: 'label' }, label), h('div', { class: 'value num' }, value), note && h('div', { class: 'note' }, note));

export const table = (head, rows, { empty = 'Nothing to show for this period.' } = {}) => (rows.length
  ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ...head.map((x) => h('th', { class: x.num ? 'num' : undefined }, x.label ?? x)))), h('tbody', null, ...rows)))
  : h('p', { class: 'muted' }, empty));

export const td = (value, num = false) => h('td', { class: num ? 'num' : undefined }, value ?? '-');

/** A share with its interval and sample: "62.5% (51 to 71, n 120)". Accepts { rate, low, high, n } from the API. */
export const rateText = (r) => (!r || r.rate === null || r.rate === undefined ? '-' : `${percent(r.rate)}${r.low !== null && r.low !== undefined ? ` (${percent(r.low)} to ${percent(r.high)})` : ''}`);
export const rateCell = (r) => h('td', { class: 'num' }, h('div', null, r?.rate === null || r?.rate === undefined ? '-' : percent(r.rate)), r && r.n !== undefined && h('div', { class: 'faint' }, `${r.successes ?? ''}${r.successes !== undefined ? ' of ' : ''}${r.n}`));

export const CONFIDENCE_KIND = { low: 'warn', medium: 'info', high: 'ok' };
export const confidenceBadge = (level) => (level ? badge(`${level[0].toUpperCase()}${level.slice(1)} confidence`, CONFIDENCE_KIND[level] ?? 'plain') : null);
export const evidenceBadge = (evidence) => (evidence === 'strong' ? badge('Strong evidence', 'ok') : evidence === 'weak' ? badge('Weak evidence', 'plain') : null);

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const hourLabel = (hour) => `${String(hour).padStart(2, '0')}:00`;
export const minutesText = (m) => (m === null || m === undefined ? '-' : m < 90 ? `${m} min` : m < 2880 ? `${Math.round(m / 6) / 10} h` : `${Math.round(m / 144) / 10} days`);

/** One bar per stage of the funnel: label, count, share of the first stage, and the step-to-step share. */
export function funnelBars(stages) {
  const first = stages[0]?.count || 1;
  return h('div', { class: 'funnel' }, ...stages.map((s, i) => h('div', { class: 'funnel-row' },
    h('div', { class: 'funnel-label' }, s.label),
    h('div', { class: 'funnel-track', role: 'img', 'aria-label': `${s.label}: ${s.count}` }, h('div', { class: `funnel-fill funnel-w${Math.min(Math.round((s.count / first) * 20), 20)}` })),
    h('div', { class: 'funnel-count num' }, s.count),
    h('div', { class: 'funnel-step faint' }, i === 0 || s.shareOfPrevious === null ? '' : `${percent(s.shareOfPrevious)} of the step before`))));
}

/** Weekday by hour. Cell tone follows the answer rate; hours the policy forbids are dimmed. Every cell says its numbers in a title. */
export function heatmap(cells, allowedHours) {
  const byKey = new Map(cells.map((c) => [`${c.weekday}:${c.hour}`, c]));
  const level = (c) => (!c ? 0 : c.attempts < 3 || c.answerRate === null ? 1 : c.answerRate >= 0.75 ? 5 : c.answerRate >= 0.6 ? 4 : c.answerRate >= 0.45 ? 3 : 2);
  const head = h('div', { class: 'heat-row heat-head' }, h('div', { class: 'heat-label' }), ...Array.from({ length: 24 }, (_, hour) => h('div', { class: `heat-hour${allowedHours.includes(hour) ? '' : ' heat-off'}` }, hour % 3 === 0 ? String(hour).padStart(2, '0') : '')));
  const rows = WEEKDAYS.map((name, weekday) => h('div', { class: 'heat-row' }, h('div', { class: 'heat-label' }, name), ...Array.from({ length: 24 }, (_, hour) => {
    const c = byKey.get(`${weekday}:${hour}`);
    return h('div', { class: `heat-cell heat-l${level(c)}${allowedHours.includes(hour) ? '' : ' heat-off'}`, title: c ? `${name} ${hourLabel(hour)}: ${c.attempts} attempts, ${c.answered} answered (${percent(c.answerRate)})` : `${name} ${hourLabel(hour)}: no attempts` });
  })));
  return h('div', { class: 'heat', role: 'img', 'aria-label': 'Answer rate by weekday and hour' }, head, ...rows);
}

export const sectionHead = (title, ...extra) => h('div', { class: 'row-wrap' }, h('h3', null, title), ...extra);
export const noData = (title, text) => h('div', { class: 'card card-pad stack' }, h('h3', null, title), h('p', { class: 'muted' }, text));
