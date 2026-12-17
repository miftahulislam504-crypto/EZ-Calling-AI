import { h, mount } from './h.js';
import { icon } from './icons.js';
import { api } from './api.js';
import { badge } from './ui.js';
import { navigate } from './router.js';
import { timeAgo } from './format.js';
import { SEVERITY_KIND } from './workflow-ui.js';

/** The bell in the top bar: how many notices are waiting, and the inbox when it is opened. */
export function notificationBell(ctx) {
  const active = ctx.active();
  if (!active.businessId) return h('span');
  const base = `/businesses/${active.businessId}`;
  const count = h('span', { class: 'bell-count', hidden: true, 'aria-hidden': 'true' });
  const btn = h('button', { class: 'btn btn-ghost btn-icon bell', type: 'button', 'aria-label': 'Notifications', 'aria-haspopup': 'true', 'aria-expanded': 'false' }, icon('bell', { size: 18 }), count);
  const panel = h('div', { class: 'notif-panel', role: 'dialog', 'aria-label': 'Notifications', hidden: true });
  const host = h('div', { class: 'menu-host bell-host' }, btn, panel);

  function setCount(n) { count.hidden = n === 0; count.textContent = n > 99 ? '99+' : String(n); btn.setAttribute('aria-label', n ? `Notifications, ${n} unread` : 'Notifications'); }
  async function poll() { try { setCount((await api.get(`${base}/notifications/unread-count`)).unread); } catch { /* the next poll tries again */ } }
  async function open() {
    mount(panel, h('div', { class: 'notif-empty' }, 'Loading...')); panel.hidden = false; btn.setAttribute('aria-expanded', 'true');
    try {
      const r = await api.get(`${base}/notifications?limit=20`); setCount(r.unread);
      const item = (n) => {
        const click = async () => { close(); if (!n.read) { await api.post(`${base}/notifications/read`, { ids: [n.id] }).catch(() => {}); poll(); } if (n.link) navigate(n.link.replace(/^#/, '')); };
        const text = h('span', { class: 'notif-text' }, h('span', { class: 'notif-title' }, n.title), n.body && h('span', { class: 'notif-body' }, n.body), h('span', { class: 'notif-time' }, timeAgo(n.createdAt)));
        const tag = n.severity === 'info' ? null : badge(n.severity === 'critical' ? 'Critical' : 'Warning', SEVERITY_KIND[n.severity]);
        return h('li', null, h('button', { class: `notif-item${n.read ? '' : ' unread'}`, type: 'button', onClick: click }, h('span', { class: `notif-dot ${SEVERITY_KIND[n.severity] ?? 'info'}` }), text, tag));
      };
      const markAll = h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onClick: async () => { await api.post(`${base}/notifications/read`, {}); setCount(0); open(); } }, 'Mark all as read');
      const head = h('div', { class: 'notif-head' }, h('b', null, 'Notifications'), h('div', { class: 'spacer' }), r.unread > 0 ? markAll : null);
      const list = r.items.length === 0 ? h('div', { class: 'notif-empty' }, 'Nothing new. Alerts, incidents and workflow notices appear here.') : h('ul', { class: 'notif-list' }, ...r.items.map(item));
      mount(panel, head, list);
    } catch (e) { mount(panel, h('div', { class: 'notif-empty' }, e.message)); }
  }
  function close() { panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); }
  btn.addEventListener('click', () => (panel.hidden ? open() : close()));
  document.addEventListener('pointerdown', (e) => { if (!panel.hidden && !host.contains(e.target)) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) { close(); btn.focus(); } });
  poll();
  const timer = setInterval(() => { if (!host.isConnected) return clearInterval(timer); if (!document.hidden) poll(); }, 45_000);
  return host;
}
