import { h, badge, button, busy, field, selectField, openModal, confirmDialog, toast, emptyState, mount } from '../lib/ui.js';
import { api, ApiError } from '../lib/api.js';
import { ROLE_LABELS, ROLE_DESCRIPTIONS, isPrivilegedRole } from '/shared/contracts/index.mjs';
import { dataTable, dateOnly, statusBadge } from '../lib/saas-ui.js';
import { timeAgo } from '../lib/format.js';

/** Invite someone by email. The person need not have an account. The link is also shown here once, for sharing another way. */
export function inviteDialog(ctx, assignable, onDone) {
  const base = `/businesses/${ctx.active().businessId}`;
  const email = field({ label: 'Email address', name: 'email', type: 'email', placeholder: 'person@company.com', hint: 'They get a one-time link that works for seven days. They can create an account from it.' });
  const role = selectField({ label: 'Role', name: 'role', options: assignable.map((r) => ({ value: r, label: ROLE_LABELS[r] })), value: assignable.includes('agent') ? 'agent' : assignable[0] });
  const note = h('div', { class: 'hint muted' });
  const refreshNote = () => { note.textContent = ROLE_DESCRIPTIONS[role.select.value] + (isPrivilegedRole(role.select.value) ? ' Two-step verification is required for this role.' : ''); };
  role.select.addEventListener('change', refreshNote); refreshNote();
  const submit = button({ label: 'Send invitation', kind: 'primary', onClick: () => form.requestSubmit() });
  const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
    e.preventDefault(); email.setError('');
    await busy(submit, async () => {
      try {
        const r = await api.post(`${base}/invitations`, { email: email.input.value, role: role.select.value });
        dialog.close(); shareLink(r.inviteUrl, r.invitation.email, 'Invitation sent'); onDone();
      } catch (err) { email.setError(err instanceof ApiError ? (err.fieldErrors().email ?? err.message) : err.message); }
    });
  } }, email.el, role.el, note);
  const dialog = openModal({ title: 'Invite people', description: 'Add someone to this workspace with a role that fits their job.', content: form, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
}

function shareLink(url, to, title) {
  const box = h('input', { class: 'input', readonly: true, value: url, 'aria-label': 'Invitation link', onFocus: (e) => e.target.select() });
  const dialog = openModal({ title, description: `An email with this link was sent to ${to}. You can also share the link yourself. It is shown only now and works once.`, content: h('div', { class: 'stack' }, box),
    actions: [button({ label: 'Copy link', onClick: async () => { try { await navigator.clipboard.writeText(url); toast({ title: 'Link copied' }); } catch { box.select(); } } }), button({ label: 'Done', kind: 'primary', onClick: () => dialog.close() })] });
}

export async function invitationsView(ctx, body, assignable) {
  const base = `/businesses/${ctx.active().businessId}`;
  const canManage = ctx.can('members.manage');
  const { items } = await api.get(`${base}/invitations`);
  const reload = () => invitationsView(ctx, body, assignable);
  const act = async (fn, ok) => { try { const r = await fn(); if (ok) toast({ title: ok }); await reload(); return r; } catch (e) { toast({ title: 'That did not work', body: e.message, kind: 'bad' }); return null; } };
  mount(body, h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('div', null, h('h3', null, 'Invitations'), h('p', null, 'A pending invitation takes one seat of your plan until it is accepted, revoked or expires.')), canManage ? button({ label: 'Invite people', kind: 'primary', onClick: () => inviteDialog(ctx, assignable, reload) }) : null),
    dataTable({ testid: 'invitation-table', rows: items, empty: emptyState({ iconName: 'users', title: 'No invitations yet', text: 'Invite a colleague by email. They do not need an account first.' }),
      columns: [
        { label: 'Email', render: (i) => h('strong', null, i.email) }, { label: 'Role', render: (i) => badge(ROLE_LABELS[i.role], 'plain') },
        { label: 'Status', render: (i) => statusBadge(i.status) }, { label: 'Sent', render: (i) => timeAgo(i.lastSentAt) }, { label: 'Expires', render: (i) => (i.status === 'pending' ? dateOnly(i.expiresAt) : '-') },
        { label: '', render: (i) => (canManage && i.status === 'pending' ? h('div', { class: 'row-wrap' },
          button({ label: 'Resend', size: 'sm', onClick: async () => { const r = await act(() => api.post(`${base}/invitations/${i.id}/resend`), 'Invitation sent again'); if (r) shareLink(r.inviteUrl, i.email, 'New link created'); } }),
          button({ label: 'Revoke', size: 'sm', onClick: async () => { if (await confirmDialog({ title: `Revoke the invitation to ${i.email}?`, message: 'The link stops working at once.', confirmLabel: 'Revoke', danger: true })) await act(() => api.del(`${base}/invitations/${i.id}`), 'Invitation revoked'); } })) : null) },
      ] })));
}
