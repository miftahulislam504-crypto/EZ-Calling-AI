// Public status page: components, open incidents, scheduled maintenance and the last 90 days. Reads /api/v1/public/status, which carries no customer data.
import { h } from './lib/h.js';

const LABEL = { operational: 'Operational', degraded: 'Degraded', partial_outage: 'Partial outage', major_outage: 'Major outage', maintenance: 'Maintenance' };
const CLS = { operational: 'status-ok', maintenance: 'status-plain', degraded: 'status-warn', partial_outage: 'status-warn', major_outage: 'status-bad' };
const root = document.getElementById('board');
const box = document.getElementById('state');
const stamp = document.getElementById('stamp');
const when = (iso) => new Date(iso).toLocaleString();
const incident = (i) => h('article', { class: 'card card-pad stack-sm' }, h('div', { class: 'row-wrap' }, h('strong', null, i.title), h('span', { class: 'badge badge-plain' }, i.status.replace('_', ' '))),
  h('div', { class: 'muted' }, i.kind === 'maintenance' ? `${when(i.scheduledFor)} to ${when(i.scheduledUntil)}` : `Started ${when(i.startedAt)}`),
  ...i.updates.slice().reverse().map((u) => h('p', null, h('strong', null, u.status.replace('_', ' ')), ' ', h('span', { class: 'muted' }, when(u.at)), h('br'), u.message)));

async function check() {
  let s = null;
  try { const r = await fetch('/api/v1/public/status', { cache: 'no-store' }); if (r.ok) s = await r.json(); } catch { s = null; }
  if (!s) { box.className = 'status-hero status-bad'; box.textContent = 'We cannot reach the platform right now'; root.replaceChildren(); stamp.textContent = `Checked ${new Date().toLocaleTimeString()}`; return; }
  box.className = `status-hero ${CLS[s.overall]}`; box.textContent = s.overallText;
  stamp.textContent = `Checked ${new Date().toLocaleTimeString()}`;
  root.replaceChildren(
    h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Components')), h('ul', { class: 'status-list', 'data-testid': 'components' }, ...s.components.map((c) => h('li', { class: 'status-row' }, h('span', null, c.name), h('span', { class: `badge ${c.state === 'operational' ? 'badge-ok' : c.state === 'maintenance' ? 'badge-info' : c.state === 'major_outage' ? 'badge-bad' : 'badge-warn'}` }, LABEL[c.state]))))),
    s.active.length ? h('section', { class: 'stack' }, h('h3', null, 'Open incidents'), ...s.active.map(incident)) : null,
    s.maintenance.length ? h('section', { class: 'stack' }, h('h3', null, 'Scheduled maintenance'), ...s.maintenance.map(incident)) : null,
    h('section', { class: 'stack' }, h('h3', null, 'Past incidents'), ...(s.recent.length ? s.recent.map(incident) : [h('p', { class: 'muted' }, 'No incidents in the last 90 days.')])));
}
check();
setInterval(check, 30_000);
