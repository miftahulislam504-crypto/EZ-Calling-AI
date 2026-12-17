import { h, icon, badge, banner, pageHead } from '../lib/ui.js';
import { ROLE_LABELS, ROLE_PERMISSIONS, BUSINESS_ROLES } from '/shared/contracts/index.mjs';
import { MODULES } from './modules.js';

export function modulePage(ctx, id) {
  const m = MODULES[id];
  const allowed = ctx.can(m.permission) || (id === 'calls' && ctx.can('calls.read.assigned')) || (id === 'agents' && ctx.can('agents.work')) || (id === 'customers' && (ctx.can('customers.read') || ctx.can('customers.read.context')));
  if (!allowed) {
    return h('div', { class: 'card' }, h('div', { class: 'empty' }, h('div', { class: 'empty-mark' }, icon('lock', { size: 26 })), h('h3', null, 'Access restricted'), h('p', null, `Your role does not include access to ${m.title}. Ask a workspace owner or admin if you need it.`)));
  }
  const roles = BUSINESS_ROLES.filter((r) => ROLE_PERMISSIONS[r].includes(m.permission));
  return h('div', { class: 'stack' },
    pageHead({ title: m.title, description: m.summary, actions: badge(`Planned for ${m.phase}`, 'accent') }),
    banner('info', h('strong', null, `${m.title} is part of ${m.phase}. `), 'The foundation it depends on (workspaces, roles, audit log and security) is already in place, so nothing here is shown as sample data.'),
    h('div', { class: 'grid grid-2' }, ...m.items.map(([title, text]) => h('div', { class: 'feature' }, h('div', { class: 'f-icon' }, icon(m.icon, { size: 18 })), h('div', null, h('h4', null, title), h('p', null, text))))),
    h('div', { class: 'card card-pad stack-sm' }, h('h3', null, 'Who will have access'), h('p', { class: 'muted' }, 'Access is enforced by the server, not only by this menu.'), h('div', { class: 'row-wrap' }, ...roles.map((r) => badge(ROLE_LABELS[r], 'plain')))));
}
