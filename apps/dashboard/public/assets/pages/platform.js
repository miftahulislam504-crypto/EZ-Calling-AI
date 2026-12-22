import { h, icon, badge, banner, pageHead, skeleton, emptyState, errorState, button, busy, field, applyFieldErrors, openModal, confirmDialog, toast, tabs, avatar, mount } from '../lib/ui.js';
import { api, ApiError } from '../lib/api.js';
import { formatDateTime, timeAgo } from '../lib/format.js';
import { subscriptionsTab, plansTab, moneyTab } from './platform-saas.js';
import { reviewsTab, supportAdminTab, statusAdminTab, mailTab } from './platform-ops.js';
import { marketplaceAdminTab } from './platform-market.js';
import { clusterTab } from './platform-cluster.js';

export async function platformPage(ctx, el, tabId) {
  if (ctx.state.session.user.platformRole !== 'super_admin') {
    mount(el, h('div', { class: 'card' }, emptyState({ iconName: 'lock', title: 'Access restricted', text: 'Platform administration is limited to platform administrators.' })));
    return;
  }
  const list = [{ id: 'users', label: 'Users' }, { id: 'workspaces', label: 'Workspaces' }, { id: 'subscriptions', label: 'Subscriptions' }, { id: 'plans', label: 'Plans' }, { id: 'money', label: 'Invoices and payments' }, { id: 'reviews', label: 'Verification' }, { id: 'support', label: 'Support' }, { id: 'status', label: 'Status page' }, { id: 'marketplace', label: 'Marketplace' }, { id: 'mail', label: 'Mail' }, { id: 'audit', label: 'Platform audit' }, { id: 'cluster', label: 'Cluster' }];
  const current = list.find((t) => t.id === tabId)?.id ?? 'users';
  const body = h('div');
  const views = { users: usersTab, workspaces: workspacesTab, subscriptions: subscriptionsTab, plans: plansTab, money: moneyTab, reviews: reviewsTab, support: supportAdminTab, status: statusAdminTab, marketplace: marketplaceAdminTab, cluster: clusterTab, mail: mailTab, audit: auditTab };
  const show = async (id) => { mount(body, h('div', { class: 'card card-pad' }, skeleton(4))); try { await views[id](ctx, body, () => show(id)); } catch (e) { mount(body, errorState(e, () => show(id))); } };
  mount(el, h('div', { class: 'stack' },
    pageHead({ title: 'Platform administration', description: 'Accounts, workspaces, plans and billing, verification, support, the status page, the marketplace review and the health of the running instances. This area does not show workspace data such as members, calls or audit logs.' }),
    tabs(list, current, (id) => { history.replaceState(null, '', `#/platform/${id}`); show(id); }), body));
  show(current);
}

async function usersTab(ctx, body, reload) {
  const { items } = await api.get('/admin/users?limit=100');
  const me = ctx.state.session.user;
  const create = () => {
    const name = field({ label: 'Full name', name: 'name' });
    const email = field({ label: 'Email', name: 'email', type: 'email' });
    const password = field({ label: 'Temporary password', name: 'password', type: 'password', autocomplete: 'new-password', hint: 'At least 12 characters. The person must change it at first sign-in.' });
    const submit = button({ label: 'Create user', kind: 'primary', onClick: () => form.requestSubmit() });
    const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
      e.preventDefault();
      await busy(submit, async () => {
        try { await api.post('/admin/users', { name: name.input.value, email: email.input.value, password: password.input.value }); dialog.close(); toast({ title: 'User created' }); reload(); }
        catch (err) { if (!(err instanceof ApiError) || !applyFieldErrors(err, { name, email, password })) password.setError(err.message); }
      });
    } }, name.el, email.el, password.el);
    const dialog = openModal({ title: 'Create a user', description: 'Creates an account that can then be added to workspaces.', content: form, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
  };
  const toggle = async (u) => {
    const disabling = u.status === 'active';
    if (disabling && !(await confirmDialog({ title: `Disable ${u.name}?`, message: 'They are signed out everywhere and cannot sign in until the account is enabled again.', confirmLabel: 'Disable account', danger: true }))) return;
    try { await api.post(`/admin/users/${u.id}/${disabling ? 'disable' : 'enable'}`); toast({ title: disabling ? 'Account disabled' : 'Account enabled' }); } catch (e) { toast({ title: 'Could not update', body: e.message, kind: 'bad' }); }
    reload();
  };
  mount(body, h('div', { class: 'card' }, h('div', { class: 'toolbar' }, h('strong', null, `${items.length} users`), h('div', { class: 'spacer' }), button({ label: 'Create user', iconName: 'plus', kind: 'primary', size: 'sm', onClick: create })),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ['User', 'Platform role', 'Status', 'Last sign-in', ''].map((c) => h('th', null, c)))),
      h('tbody', null, ...items.map((u) => h('tr', null,
        h('td', null, h('div', { class: 'person' }, avatar(u.name), h('div', { class: 'meta' }, h('div', { class: 'name' }, u.name, u.id === me.id && h('span', { class: 'faint' }, ' (you)')), h('div', { class: 'sub' }, u.email)))),
        h('td', null, u.platformRole ? badge('Platform administrator', 'info') : h('span', { class: 'muted' }, 'None')),
        h('td', null, badge(u.status === 'active' ? 'Active' : 'Disabled', u.status === 'active' ? 'ok' : 'bad'), u.mustChangePassword && ' ', u.mustChangePassword && badge('Password change pending', 'warn')),
        h('td', { class: 'muted' }, timeAgo(u.lastLoginAt)),
        h('td', { class: 'cell-actions' }, u.id !== me.id && button({ label: u.status === 'active' ? 'Disable' : 'Enable', size: 'sm', kind: u.status === 'active' ? 'danger' : 'default', onClick: () => toggle(u) })))))))));
}

async function workspacesTab(ctx, body, reload) {
  const { items } = await api.get('/admin/businesses');
  if (!items.length) { mount(body, h('div', { class: 'card' }, emptyState({ iconName: 'building', title: 'No workspaces yet', text: 'Workspaces appear here once they are created.' }))); return; }
  const act = async (b) => {
    const suspend = b.status === 'active';
    if (suspend && !(await confirmDialog({ title: `Suspend ${b.name}?`, message: 'Members cannot use the workspace until it is reactivated. No data is deleted.', confirmLabel: 'Suspend workspace', danger: true }))) return;
    try { await api.post(`/admin/businesses/${b.id}/${suspend ? 'suspend' : 'reactivate'}`); toast({ title: suspend ? 'Workspace suspended' : 'Workspace reactivated' }); } catch (e) { toast({ title: 'Could not update', body: e.message, kind: 'bad' }); }
    reload();
  };
  mount(body, h('div', { class: 'card table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ['Workspace', 'Timezone', 'Members', 'Status', 'Created', ''].map((c) => h('th', null, c)))),
    h('tbody', null, ...items.map((b) => h('tr', null, h('td', null, h('strong', null, b.name), h('div', { class: 'sub muted mono' }, b.slug)), h('td', { class: 'muted' }, b.timezone), h('td', { class: 'num' }, b.memberCount),
      h('td', null, badge(b.status === 'active' ? 'Active' : 'Suspended', b.status === 'active' ? 'ok' : 'bad')), h('td', { class: 'muted' }, formatDateTime(b.createdAt)),
      h('td', { class: 'cell-actions' }, button({ label: b.status === 'active' ? 'Suspend' : 'Reactivate', size: 'sm', kind: b.status === 'active' ? 'danger' : 'default', onClick: () => act(b) }))))))));
}

async function auditTab(ctx, body) {
  const r = await api.get('/admin/audit-logs?limit=100');
  mount(body, h('div', { class: 'stack' },
    r.integrity.valid ? banner('ok', h('strong', null, 'Platform audit chain verified. '), `${r.integrity.checked} entries, none altered.`) : banner('bad', h('strong', null, 'Integrity problem. '), `Chain breaks at entry ${r.integrity.firstBrokenSeq}.`),
    h('div', { class: 'card table-wrap' }, r.items.length ? h('table', { class: 'table' }, h('thead', null, h('tr', null, ['When', 'Action', 'Result', 'Source'].map((c) => h('th', null, c)))),
      h('tbody', null, ...r.items.map((e) => h('tr', null, h('td', { class: 'muted num' }, formatDateTime(e.occurredAt)), h('td', null, h('code', null, e.action)), h('td', null, badge(e.outcome, e.outcome === 'success' ? 'ok' : e.outcome === 'denied' ? 'warn' : 'bad')), h('td', { class: 'mono muted' }, e.ip ?? '-'))))) : emptyState({ iconName: 'clock', title: 'No entries yet' }))));
}
