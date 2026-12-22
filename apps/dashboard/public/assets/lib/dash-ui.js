import { h, svg } from './h.js';
import { api } from './api.js';
import { formatDateTime } from './format.js';

const go = (path, text, cls = 'btn btn-primary') => h('a', { class: cls, href: `#/${path}` }, text);
const pct = (v) => (v === null || v === undefined ? '-' : `${Math.round(v * 1000) / 10}%`);
const clock = (s) => (s ? `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.round(s) % 60).padStart(2, '0')}` : '-');

function plot(series, w, ht, cls) {
  const max = Math.max(1, ...series.flat());
  return svg('svg', { class: cls, viewBox: `0 0 ${w} ${ht}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' },
    ...series.flatMap((values, i) => {
      const pts = values.map((v, x) => `${(x / Math.max(1, values.length - 1)) * w},${ht - 4 - (v / max) * (ht - 8)}`).join(' ');
      return [svg('polygon', { class: `area s${i}`, points: `0,${ht} ${pts} ${w},${ht}` }), svg('polyline', { class: `line s${i}`, points: pts })];
    }));
}

export async function dashboardTop(ctx, { first, voice }) {
  const base = `/businesses/${ctx.active().businessId}`;
  const env = voice?.environment ?? 'test';
  const report = (days) => (ctx.can('analytics.read') ? api.get(`${base}/reports/calls?environment=${env}&days=${days}`).catch(() => null) : null);
  const [week, audit] = await Promise.all([report(7), ctx.can('audit.read') ? api.get(`${base}/audit-logs`).catch(() => null) : null]);
  const days = week?.byDay ?? [];
  const stat = (label, value, tone, key) => h('div', { class: `dash-card stat ${tone}` }, h('span', null, label), h('strong', null, String(value ?? '-')), key && days.length > 1 && plot([days.map((d) => d[key] ?? 0)], 100, 36, 'spark'));

  const chart = h('div', { class: 'dash-chart' });
  const draw = (r) => chart.replaceChildren(...(r?.byDay?.length
    ? [plot([r.byDay.map((d) => d.attempts), r.byDay.map((d) => d.confirmed)], 600, 180, 'trend'), h('div', { class: 'axis' }, h('span', null, r.byDay[0].date), h('span', null, r.byDay.at(-1).date))]
    : [h('p', { class: 'muted' }, 'No call data for this period yet.')]));
  const ranges = [7, 30, 90].map((n) => h('button', { class: 'range', type: 'button', 'aria-pressed': String(n === 7), onClick: async (e) => {
    ranges.forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
    draw(await report(n));
  } }, `${n}D`));
  draw(week);

  return h('div', { class: 'dash' },
    h('section', { class: 'dash-card dash-hero' },
      h('div', null, h('h2', null, `Welcome, ${first}`), h('p', null, 'Automate your calls with AI power'), h('p', { class: 'muted' }, `Smarter conversations. Higher confirmations. Showing ${env} data.`),
        h('div', { class: 'row-wrap' }, go('ai-agent', 'Set up AI agent'), go('workflows', 'Workflows', 'btn'))),
      h('img', { src: '/assets/hero-bot.png', alt: '' })),
    h('div', { class: 'dash-stats' },
      stat('Total calls (7 days)', week?.totals.calls, 'violet', 'attempts'), stat('Confirmed', week?.totals.confirmed, 'green', 'confirmed'),
      stat('Confirmation rate', pct(week?.rates.confirmationRate), 'blue'), stat('Avg call duration', clock(week?.averages.callDurationSeconds), 'orange')),
    h('section', { class: 'dash-card wide' }, h('div', { class: 'row-wrap' }, h('h3', null, 'Call performance overview'), h('div', { class: 'row-wrap' }, ...ranges)), h('p', { class: 'legend' }, h('span', { class: 'k0' }, 'Attempts'), h('span', { class: 'k1' }, 'Confirmed')), chart),
    h('section', { class: 'dash-card live' }, h('h3', null, 'Live calls'), h('div', { class: `ring ${voice?.inProgress ? 'on' : ''}` }, String(voice?.inProgress ?? 0)), h('p', null, voice?.inProgress ? 'On call' : 'No call in progress'), go('live-monitor', 'Open live monitor')),
    h('section', { class: 'dash-card' }, h('h3', null, 'Call flow builder'), h('p', { class: 'muted' }, 'Design your calling flow with the visual builder.'), go('workflows', 'Open builder')),
    h('section', { class: 'dash-card wide' }, h('h3', null, 'Recent activity'), audit?.items?.length
      ? h('ul', { class: 'activity' }, ...audit.items.slice(0, 4).map((a) => h('li', null, h('span', null, String(a.action).replaceAll('.', ' ').replaceAll('_', ' ')), h('time', null, a.createdAt ? formatDateTime(a.createdAt) : ''))))
      : h('p', { class: 'muted' }, 'No activity to show.')));
}
