import { h, icon, badge, banner, pageHead, skeleton, emptyState, errorState, button, busy, field, selectField, applyFieldErrors, openModal, confirmDialog, toast, tabs, avatar, mount, clear } from '../lib/ui.js';
import { api, ApiError } from '../lib/api.js';
import { ROLE_LABELS, ROLE_DESCRIPTIONS, BUSINESS_ROLES, ROLES, canManageRole, isPrivilegedRole } from '/shared/contracts/index.mjs';
import { timeAgo, titleCase } from '../lib/format.js';
import { inviteDialog, invitationsView } from './team-invitations.js';

const roleKind = (r) => (r === 'business_owner' ? 'accent' : r === 'business_admin' ? 'info' : 'plain');

export async function teamPage(ctx, el) {
  const active = ctx.active();
  const me = ctx.state.session.user;
  const wrap = h('div', { class: 'stack' });
  const body = h('div');
  const addBtn = ctx.can('members.manage') && h('div', { class: 'row-wrap' }, button({ label: 'Add member', onClick: () => addMember() }), button({ label: 'Invite people', iconName: 'plus', kind: 'primary', onClick: () => inviteDialog(ctx, assignable, () => (tab === 'invitations' ? showInvitations() : null)) }));
  let tab = 'members';
  mount(el, wrap);
  mount(wrap, pageHead({ title: 'Team and Roles', description: 'Who can do what in this workspace. Permissions are enforced by the server on every request.', actions: addBtn || null }),
    tabs([{ id: 'members', label: 'Members' }, ...(ctx.can('members.read') ? [{ id: 'invitations', label: 'Invitations' }] : []), { id: 'roles', label: 'Roles and permissions' }], 'members', (id) => { tab = id; return id === 'members' ? showMembers() : id === 'invitations' ? showInvitations() : showRoles(); }), body);

  let members = []; let assignable = []; let roleCatalog = null;
  let query = ''; let roleFilter = '';

  async function load() {
    mount(body, h('div', { class: 'card card-pad' }, skeleton(4)));
    try {
      const r = await api.get(`/businesses/${active.businessId}/members`);
      members = r.items; assignable = r.assignableRoles;
    } catch (e) { mount(body, errorState(e, load)); return false; }
    return true;
  }

  async function showMembers() {
    if (await load()) renderMembers();
  }

  async function showInvitations() {
    if (!assignable.length) await load();
    mount(body, h('div', { class: 'card card-pad' }, skeleton(3)));
    try { await invitationsView(ctx, body, assignable); } catch (e) { mount(body, errorState(e, showInvitations)); }
  }

  function renderMembers() {
    const table = h('div', { class: 'table-wrap' });
    const draw = () => {
      const rows = members.filter((m) => (!roleFilter || m.role === roleFilter) && (!query || `${m.name} ${m.email}`.toLowerCase().includes(query.toLowerCase())));
      if (!rows.length) { mount(table, emptyState({ iconName: 'users', title: 'No members match', text: 'Try a different search or role filter.' })); return; }
      mount(table, h('table', { class: 'table' },
        h('thead', null, h('tr', null, h('th', null, 'Member'), h('th', null, 'Role'), h('th', null, 'Last sign-in'), h('th', null, h('span', { class: 'sr-only' }, 'Actions')))),
        h('tbody', null, ...rows.map((m) => {
          const isMe = m.userId === me.id;
          const manageable = ctx.can('members.manage') && !isMe && canManageRole(active.role, m.role);
          const roleCell = manageable
            ? selectField({ label: `Role for ${m.name}`, name: 'role', small: true, value: m.role, options: [...new Set([m.role, ...assignable])].map((r) => ({ value: r, label: ROLE_LABELS[r] })), onChange: (value) => changeRole(m, value) }).el
            : badge(ROLE_LABELS[m.role], roleKind(m.role));
          return h('tr', null,
            h('td', null, h('div', { class: 'person' }, avatar(m.name), h('div', { class: 'meta' }, h('div', { class: 'name' }, m.name, isMe && h('span', { class: 'faint' }, ' (you)')), h('div', { class: 'sub' }, m.email)))),
            h('td', null, roleCell),
            h('td', { class: 'muted' }, timeAgo(m.lastLoginAt)),
            h('td', { class: 'cell-actions' }, manageable && button({ iconName: 'trash', kind: 'ghost', size: 'sm', onClick: () => removeMember(m) })));
        }))));
      table.querySelectorAll('.cell-actions button').forEach((b) => { b.classList.add('btn-icon'); b.setAttribute('aria-label', 'Remove member'); });
    };
    const search = h('input', { class: 'input', type: 'search', placeholder: 'Search by name or email', 'aria-label': 'Search members', onInput: (e) => { query = e.target.value; draw(); } });
    const filter = selectField({ label: 'Filter by role', name: 'roleFilter', small: true, value: '', options: [{ value: '', label: 'All roles' }, ...BUSINESS_ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))], onChange: (v) => { roleFilter = v; draw(); } }).el;
    mount(body, h('div', { class: 'card' }, h('div', { class: 'toolbar' }, h('div', { class: 'search' }, icon('search', { size: 16 }), search), filter, h('div', { class: 'spacer' }), h('span', { class: 'muted' }, `${members.length} ${members.length === 1 ? 'member' : 'members'}`)), table));
    draw();
  }

  async function changeRole(m, role) {
    try {
      await api.patch(`/businesses/${active.businessId}/members/${m.id}`, { role });
      toast({ title: 'Role updated', body: `${m.name} is now ${ROLE_LABELS[role]}.` });
      if (isPrivilegedRole(role)) toast({ title: 'Two-step verification required', body: `${m.name} must enable it before using ${ROLE_LABELS[role]} features.`, kind: 'info' });
    } catch (e) { toast({ title: 'Could not change role', body: e.message, kind: 'bad' }); }
    await showMembers();
  }

  async function removeMember(m) {
    if (!(await confirmDialog({ title: `Remove ${m.name}?`, message: 'They lose access to this workspace immediately. Their account is not deleted.', confirmLabel: 'Remove member', danger: true }))) return;
    try { await api.del(`/businesses/${active.businessId}/members/${m.id}`); toast({ title: 'Member removed' }); } catch (e) { toast({ title: 'Could not remove member', body: e.message, kind: 'bad' }); }
    await showMembers();
  }

  function addMember() {
    const email = field({ label: 'Email of an existing account', name: 'email', type: 'email', placeholder: 'person@company.com', hint: 'The person must already have an account. To bring in someone new, use Invite people.' });
    const role = selectField({ label: 'Role', name: 'role', options: assignable.map((r) => ({ value: r, label: ROLE_LABELS[r] })), value: assignable.includes('agent') ? 'agent' : assignable[0] });
    const note = h('div', { class: 'hint muted' });
    const refreshNote = () => { note.textContent = ROLE_DESCRIPTIONS[role.select.value] + (isPrivilegedRole(role.select.value) ? ' Two-step verification is required for this role.' : ''); };
    role.select.addEventListener('change', refreshNote); refreshNote();
    const submit = button({ label: 'Add member', kind: 'primary', onClick: () => form.requestSubmit() });
    const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
      e.preventDefault(); email.setError('');
      await busy(submit, async () => {
        try {
          await api.post(`/businesses/${active.businessId}/members`, { email: email.input.value, role: role.select.value });
          dialog.close(); toast({ title: 'Member added' }); await showMembers();
        } catch (err) { if (!(err instanceof ApiError) || !applyFieldErrors(err, { email })) email.setError(err.message); }
      });
    } }, email.el, role.el, note);
    const dialog = openModal({ title: 'Add a member', description: 'Give someone access to this workspace.', content: form, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
  }

  async function showRoles() {
    mount(body, h('div', { class: 'card card-pad' }, skeleton(4)));
    try { roleCatalog ??= (await api.get('/roles')).items; } catch (e) { mount(body, errorState(e, showRoles)); return; }
    const businessRoles = roleCatalog.filter((r) => r.scope === 'business');
    const areas = [...new Set(businessRoles.flatMap((r) => r.permissions).map((p) => p.split('.')[0]))];
    const perms = [...new Set(businessRoles.flatMap((r) => r.permissions))].sort();
    const short = (r) => r.label.replace('Business ', '').replace(' Manager', ' Mgr');
    const cards = h('div', { class: 'grid grid-4' }, ...roleCatalog.map((r) => h('div', { class: 'card card-pad stack-sm' }, h('div', { class: 'stack-sm' }, h('strong', null, r.label), h('div', { class: 'row-wrap' }, r.role === ROLES.PLATFORM_SUPER_ADMIN && badge('Platform', 'info'), isPrivilegedRole(r.role) && badge('2-step required', 'warn'))), h('p', { class: 'muted' }, r.description), h('span', { class: 'faint' }, `${r.permissions.length} permissions`))));
    const rows = areas.flatMap((area) => [
      h('tr', { class: 'group' }, h('td', { colspan: businessRoles.length + 1 }, titleCase(area))),
      ...perms.filter((p) => p.startsWith(`${area}.`)).map((p) => h('tr', null, h('td', null, h('code', null, p)), ...businessRoles.map((r) => h('td', { class: r.permissions.includes(p) ? 'yes' : 'no' }, r.permissions.includes(p) ? icon('check', { size: 16 }) : '-')))),
    ]);
    mount(body, h('div', { class: 'stack' }, cards, h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('div', null, h('h3', null, 'Permission matrix'), h('p', null, 'What each workspace role can do. Platform administration is separate and never grants access to workspace data.'))),
      h('div', { class: 'table-wrap' }, h('table', { class: 'table matrix' }, h('thead', null, h('tr', null, h('th', null, 'Permission'), ...businessRoles.map((r) => h('th', null, short(r))))), h('tbody', null, ...rows))))));
  }

  showMembers();
}
