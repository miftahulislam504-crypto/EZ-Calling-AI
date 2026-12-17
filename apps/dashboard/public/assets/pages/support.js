import { h, banner, button, busy, field, selectField, openModal, toast, emptyState, mount } from '../lib/ui.js';
import { api, ApiError } from '../lib/api.js';
import { SUPPORT_CATEGORIES, SUPPORT_PRIORITIES } from '/shared/contracts/index.mjs';
import { dataTable, dateOnly, section, statusBadge } from '../lib/saas-ui.js';
import { formatDateTime, timeAgo, titleCase } from '../lib/format.js';

const textarea = (label, name, rows = 5) => { return h('textarea', { class: 'input', rows, name }); };

export async function supportTab(ctx, body) {
  const base = `/businesses/${ctx.active().businessId}/support`;
  const canManage = ctx.can('support.manage');
  const { items } = await api.get(`${base}/requests`);
  const reload = () => supportTab(ctx, body);

  function newRequest() {
    const subject = field({ label: 'Subject', name: 'subject', placeholder: 'What do you need help with?' });
    const category = selectField({ label: 'Topic', name: 'category', options: Object.entries(SUPPORT_CATEGORIES).map(([value, label]) => ({ value, label })), value: 'technical' });
    const priority = selectField({ label: 'How urgent is it?', name: 'priority', options: SUPPORT_PRIORITIES.map((p) => ({ value: p, label: titleCase(p) })), value: 'normal', hint: 'Urgent is for live calling that has stopped. The first reply target follows the priority.' });
    const message = textarea('Message', 'body');
    const err = h('div', { 'aria-live': 'assertive' });
    const submit = button({ label: 'Send request', kind: 'primary', onClick: () => form.requestSubmit() });
    const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
      e.preventDefault(); subject.setError(''); mount(err, '');
      await busy(submit, async () => {
        try { const r = await api.post(`${base}/requests`, { subject: subject.input.value, category: category.select.value, priority: priority.select.value, body: message.value }); dialog.close(); toast({ title: `Request ${r.request.number} sent`, body: 'We will reply here and by email.' }); await reload(); }
        catch (error) { const fe = error instanceof ApiError ? error.fieldErrors() : {}; if (fe.subject) subject.setError(fe.subject); else mount(err, banner('bad', fe.body ?? error.message)); }
      });
    } }, subject.el, h('div', { class: 'grid grid-2' }, category.el, priority.el), h('label', { class: 'field' }, h('span', { class: 'label' }, 'Describe the problem'), message), err);
    const dialog = openModal({ wide: true, title: 'Contact support', description: 'Include what you expected, what happened and, if you can, the call or invoice number.', content: form, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
  }

  async function open(row) {
    const view = await api.get(`${base}/requests/${row.id}`);
    const { request: r } = view;
    const thread = h('div', { class: 'thread' }, ...view.messages.map((m) => h('div', { class: `msg msg-${m.authorKind}` }, h('div', { class: 'msg-head' }, h('strong', null, m.authorKind === 'platform' ? `${m.author} (support)` : m.author), h('span', { class: 'muted' }, formatDateTime(m.createdAt))), h('p', null, m.body))));
    const reply = textarea('Reply', 'reply', 4);
    const send = button({ label: 'Send reply', kind: 'primary', onClick: async () => { if (!reply.value.trim()) return; await busy(send, async () => { try { await api.post(`${base}/requests/${r.id}/messages`, { body: reply.value }); dialog.close(); await open(row); } catch (e) { toast({ title: 'Could not send', body: e.message, kind: 'bad' }); } }); } });
    const resolve = button({ label: 'Mark as resolved', onClick: async () => { try { await api.post(`${base}/requests/${r.id}/resolve`); dialog.close(); await reload(); } catch (e) { toast({ title: 'Could not update', body: e.message, kind: 'bad' }); } } });
    const rate = h('div', { class: 'row-wrap' }, h('span', { class: 'muted' }, 'How was the help?'), ...[1, 2, 3, 4, 5].map((n) => button({ label: String(n), size: 'sm', kind: r.satisfaction === n ? 'primary' : 'default', onClick: async () => { await api.post(`${base}/requests/${r.id}/rating`, { satisfaction: n }); toast({ title: 'Thank you for the feedback' }); dialog.close(); await reload(); } })));
    const isOpen = !['resolved', 'closed'].includes(r.status);
    const dialog = openModal({ wide: true, title: `${r.number}: ${r.subject}`, description: `${r.categoryLabel}, opened ${dateOnly(r.createdAt)}`,
      content: h('div', { class: 'stack' }, h('div', { class: 'row-wrap' }, statusBadge(r.status), statusBadge(r.priority), r.firstResponseOverdue ? statusBadge('failed', 'Reply overdue') : null, !r.firstRespondedAt && isOpen ? h('span', { class: 'muted' }, `First reply expected by ${formatDateTime(r.firstResponseDueAt)}`) : null), thread,
        r.status !== 'closed' && canManage ? h('label', { class: 'field' }, h('span', { class: 'label' }, isOpen ? 'Your reply' : 'Reopen with a reply'), reply) : null, r.status === 'resolved' || r.status === 'closed' ? rate : null),
      actions: [canManage && r.status !== 'closed' ? send : null, canManage && isOpen ? resolve : null, button({ label: 'Close', onClick: () => dialog.close() })].filter(Boolean) });
  }

  mount(body, h('div', { class: 'stack' },
    h('div', { class: 'grid grid-3' },
      h('div', { class: 'card card-pad stack-sm' }, h('strong', null, 'Platform status'), h('p', { class: 'muted' }, 'Check whether there is a known problem before you write.'), h('a', { class: 'btn', href: '/status.html', target: '_blank', rel: 'noopener' }, 'Open the status page')),
      h('div', { class: 'card card-pad stack-sm' }, h('strong', null, 'Developer portal'), h('p', { class: 'muted' }, 'API reference, webhook events, signing and a request console.'), h('a', { class: 'btn', href: '/developers.html', target: '_blank', rel: 'noopener' }, 'Open the developer portal')),
      h('div', { class: 'card card-pad stack-sm' }, h('strong', null, 'Ask the support team'), h('p', { class: 'muted' }, 'We reply by email and in this list.'), canManage ? button({ label: 'Contact support', kind: 'primary', onClick: newRequest }) : h('span', { class: 'muted' }, 'Your role cannot open requests.'))),
    section('Your requests', null, dataTable({ testid: 'support-table', rows: items, empty: emptyState({ iconName: 'inbox', title: 'No support requests', text: 'When you contact support, the conversation appears here.' }),
      columns: [{ label: 'Number', render: (r) => h('strong', null, r.number) }, { label: 'Subject', render: (r) => h('a', { href: '#', onClick: (e) => { e.preventDefault(); open(r); } }, r.subject) }, { label: 'Topic', render: (r) => r.categoryLabel }, { label: 'Priority', render: (r) => statusBadge(r.priority) }, { label: 'Status', render: (r) => statusBadge(r.status) }, { label: 'Last activity', render: (r) => timeAgo(r.lastActivityAt) }] }))));
}
