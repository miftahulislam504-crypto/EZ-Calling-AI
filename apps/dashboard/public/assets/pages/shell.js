import { h, icon, button, dropdown, avatar, mount, clear } from '../lib/ui.js';
import { logoMark } from '../lib/icons.js';
import { api } from '../lib/api.js';
import { PRODUCT_NAME, PRODUCT_TAGLINE } from '../lib/brand.js';
import { navigate } from '../lib/router.js';
import { NAVIGATION, ROLE_LABELS } from '/shared/contracts/index.mjs';
import { MODULES } from './modules.js';
import { notificationBell } from '../lib/notifications-ui.js';

const NAV_ICONS = { overview: 'grid', 'live-monitor': 'pulse', calls: 'phone', 'orders-events': 'inbox', workflows: 'flow', campaigns: 'layers', 'voice-studio': 'mic', agents: 'headset', integrations: 'plug', customers: 'contacts', analytics: 'chart', billing: 'card', team: 'users', settings: 'sliders' };
// Areas that are live (even if more arrives in later phases) carry no "coming soon" tag.
const LIVE_AREAS = new Set(['calls', 'campaigns', 'voice-studio', 'customers', 'analytics', 'billing']);
const PHASE_SHORT = (id) => (MODULES[id] && !LIVE_AREAS.has(id) ? MODULES[id].phase.replace('Phase ', 'P').replace(' to ', '-').replace(' and ', '+') : null);

export function createShell(ctx) {
  const s = ctx.state.session;
  const active = ctx.active();
  const content = h('main', { class: 'content', id: 'main', tabindex: '-1' });
  const crumb = h('div', { class: 'crumb' });
  const statusDot = h('span', { class: 'dot' });
  const statusLabel = h('span', { class: 'label' }, 'Checking status');
  const status = h('span', { class: 'status-pill', role: 'status' }, statusDot, statusLabel);

  const visible = NAVIGATION.filter((n) => n.anyOf.length === 0 || ctx.canAny(n.anyOf));
  const groups = [...new Set(visible.map((n) => n.group))];
  const links = new Map();
  const nav = h('nav', { class: 'nav', 'aria-label': 'Main' }, ...groups.map((g) => h('div', { class: 'nav-group' }, h('div', { class: 'nav-title' }, g),
    ...visible.filter((n) => n.group === g).map((n) => {
      const a = h('a', { class: 'nav-link', href: `#/${n.id === 'overview' ? '' : n.id}`, onClick: (e) => { closeNav(); if (e.detail) sidebar.classList.add('rail-shut'); } }, icon(NAV_ICONS[n.id], { size: 18 }), h('span', null, n.label), PHASE_SHORT(n.id) && h('span', { class: 'soon' }, PHASE_SHORT(n.id)));
      links.set(n.id, a); return a;
    }))));

  const wsBtn = h('button', { class: 'ws-btn', type: 'button', 'aria-label': 'Switch workspace' }, h('span', { class: 'ws-mark' }, active.businessName[0].toUpperCase()), h('span', { class: 'grow' }, h('div', { class: 'ws-name' }, active.businessName), h('div', { class: 'ws-role' }, ROLE_LABELS[active.role])), icon('chevron', { size: 16 }));
  const wsWrap = h('div', { class: 'ws-switch' }, wsBtn);
  dropdown(wsBtn, () => [{ label: 'Workspaces' }, ...s.memberships.map((m) => ({ text: m.businessName, hint: ROLE_LABELS[m.role], current: m.businessId === active.businessId, icon: 'building', onSelect: async () => {
    if (m.businessId === active.businessId) return;
    ctx.state.session = await api.post('/session/switch-business', { businessId: m.businessId }); navigate('/'); ctx.rerender();
  } }))]);

  const userBtn = h('button', { class: 'btn btn-ghost btn-icon', type: 'button', 'aria-label': 'Account menu' }, avatar(s.user.name, true));
  const userMenuHost = h('div', { class: 'menu-host' }, userBtn);
  dropdown(userBtn, () => [
    { label: s.user.email },
    { text: 'Profile and security', icon: 'shield', onSelect: () => navigate('/settings/security') },
    s.user.platformRole === 'super_admin' && { text: 'Platform administration', icon: 'globe', onSelect: () => navigate('/platform/users') },
    { separator: true },
    { text: 'Sign out', icon: 'logout', onSelect: () => ctx.signOut() },
  ].filter(Boolean), { align: 'right' });

  const themeBtn = h('button', { class: 'btn btn-ghost btn-icon', type: 'button', 'aria-label': 'Toggle dark mode', onClick: () => ctx.toggleTheme() }, icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon', { size: 18 }));
  const menuBtn = h('button', { class: 'btn btn-ghost btn-icon menu-btn', type: 'button', 'aria-label': 'Open menu', onClick: () => document.body.classList.toggle('nav-open') }, icon('menu', { size: 20 }));
  const closeNav = () => document.body.classList.remove('nav-open');

  const sidebar = h('aside', { class: 'sidebar', onPointerleave: () => sidebar.classList.remove('rail-shut') },
    h('div', { class: 'brand' }, h('span', { class: 'logo' }, logoMark(22)), h('div', null, PRODUCT_NAME, h('small', null, PRODUCT_TAGLINE))),
    wsWrap, nav,
    h('div', { class: 'side-foot' }, h('div', { class: 'user-card' }, avatar(s.user.name), h('div', null, h('div', { class: 'u-name' }, s.user.name), h('div', { class: 'u-mail' }, s.user.email)))));

  const el = h('div', { class: 'shell' }, sidebar, h('div', { class: 'scrim', onClick: closeNav }),
    h('div', { class: 'main-col' }, h('header', { class: 'topbar' }, menuBtn, crumb, h('div', { class: 'spacer' }), status, notificationBell(ctx), themeBtn, userMenuHost), content));

  async function refreshStatus() {
    try {
      const r = await api.get('/system/status');
      statusDot.className = `dot dot-${r.status === 'ok' ? 'ok' : r.status === 'degraded' ? 'warn' : 'bad'}`;
      statusLabel.textContent = r.status === 'ok' ? 'All systems operational' : r.status === 'degraded' ? 'Degraded' : 'Disruption';
    } catch { statusDot.className = 'dot'; statusLabel.textContent = 'Status unknown'; }
  }
  refreshStatus();
  const timer = setInterval(() => { if (!el.isConnected) return clearInterval(timer); refreshStatus(); }, 60_000);

  return {
    el, content,
    setActive(id, title) {
      for (const [k, a] of links) { if (k === id) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
      mount(crumb, `${active.businessName} / `, h('b', null, title));
      document.title = `${title} - ${PRODUCT_NAME}`;
      closeNav();
    },
  };
}
