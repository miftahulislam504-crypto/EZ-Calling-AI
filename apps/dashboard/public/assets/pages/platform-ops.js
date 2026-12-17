// Platform administration for the SaaS release: verification and caller ID review, the support queue, the status page and outgoing mail.
import { h, badge, banner, button, field, selectField, toast, emptyState, mount } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { STATUS_COMPONENTS, STATUS_IMPACTS, INCIDENT_FLOW, MAINTENANCE_FLOW, SUPPORT_PRIORITIES, SUPPORT_STATUSES } from '/shared/contracts/index.mjs';
import { dataTable, dateOnly, downloadBase64, kv, section, statusBadge } from '../lib/saas-ui.js';
import { formDialog } from './platform-saas.js';
import { formatDateTime, timeAgo, titleCase } from '../lib/format.js';

const textarea = (label, rows = 3) => h('textarea', { class: 'input', rows });

export async function reviewsTab(ctx, body, reload) {
  const [v, c] = await Promise.all([api.get('/admin/verifications'), api.get('/admin/caller-ids')]);

  async function reviewVerification(row) {
    const { verification: r } = await api.get(`/admin/verifications/${row.id}`);
    const note = textarea('Note to the business'); const internal = textarea('Internal note', 2);
    const open = r.status === 'approved' ? ['revoked'] : ['submitted', 'in_review', 'needs_info'].includes(r.status) ? ['in_review', 'needs_info', 'approved', 'rejected'] : [];
    const decision = selectField({ label: 'Decision', name: 'decision', options: open.map((d) => ({ value: d, label: { in_review: 'Start review', needs_info: 'Ask for more information', approved: 'Approve', rejected: 'Reject', revoked: 'Withdraw the approval' }[d] })), value: open[0] });
    const p = r.profile ?? {};
    formDialog({ wide: true, title: `Verification: ${r.businessName}`, description: `Submitted ${dateOnly(r.submittedAt)}`, submitLabel: 'Record decision',
      content: h('div', { class: 'stack' }, h('div', { class: 'row-wrap' }, statusBadge(r.status)),
        kv([['Legal name', p.legalName], ['Business type', titleCase(p.businessType ?? '-')], ['Registration number', p.registrationNumber], ['Tax ID', p.taxId], ['Website', p.websiteUrl], ['Address', [p.addressLine, p.city, p.country].filter(Boolean).join(', ')], ['Contact', `${p.contactName ?? ''} ${p.contactEmail ?? ''} ${p.contactPhone ?? ''}`], ['Expected calls a month', p.expectedMonthlyCalls], ['Use case', p.useCase]]),
        h('h4', null, 'Documents (each download is recorded in the audit log)'), h('div', { class: 'row-wrap' }, ...r.documents.map((d) => button({ label: `${d.filename} (${titleCase(d.kind)})`, size: 'sm', onClick: async () => downloadBase64(await api.get(`/admin/verifications/${r.id}/documents/${d.id}`)) }))),
        r.decisionNote ? banner('info', `Last note: ${r.decisionNote}`) : null,
        open.length ? h('div', { class: 'stack' }, decision.el, h('label', { class: 'field' }, h('span', { class: 'label' }, 'Note the business will see (required to ask for information, reject or withdraw)'), note), h('label', { class: 'field' }, h('span', { class: 'label' }, 'Internal note'), internal)) : h('p', { class: 'muted' }, 'This request is closed.')),
      onSubmit: async () => { if (!open.length) return; await api.post(`/admin/verifications/${r.id}/decision`, { decision: decision.select.value, ...(note.value.trim() ? { note: note.value.trim() } : {}), ...(internal.value.trim() ? { internalNote: internal.value.trim() } : {}) }); toast({ title: 'Decision recorded' }); await reload(); } });
  }
  function decideCaller(row) {
    const options = row.status === 'pending' ? ['approved', 'rejected'] : row.status === 'approved' ? ['revoked'] : [];
    const decision = selectField({ label: 'Decision', name: 'decision', options: options.map((d) => ({ value: d, label: titleCase(d) })), value: options[0] }); const note = textarea('Note', 2);
    formDialog({ title: `Caller ID ${row.callerId}`, description: row.businessName, submitLabel: 'Record decision', content: h('div', { class: 'stack' }, kv([['Purpose', row.purposeNote], ['Evidence', row.evidenceNote]]), options.length ? h('div', { class: 'stack' }, decision.el, h('label', { class: 'field' }, h('span', { class: 'label' }, 'Note (required to reject or revoke)'), note)) : h('p', { class: 'muted' }, 'Nothing to decide.')),
      onSubmit: async () => { if (!options.length) return; await api.post(`/admin/caller-ids/${row.id}/decision`, { decision: decision.select.value, ...(note.value.trim() ? { note: note.value.trim() } : {}) }); toast({ title: 'Decision recorded' }); await reload(); } });
  }
  mount(body, h('div', { class: 'stack' },
    section('Business verification', 'Review the profile and documents, then approve, ask for more or reject.', dataTable({ testid: 'verification-table', rows: v.items, empty: emptyState({ iconName: 'shield', title: 'No verification requests', text: '' }),
      columns: [{ label: 'Workspace', render: (r) => h('strong', null, r.businessName) }, { label: 'Legal name', render: (r) => r.profile?.legalName ?? '-' }, { label: 'Submitted', render: (r) => timeAgo(r.submittedAt) }, { label: 'Documents', num: true, render: (r) => r.documents.length }, { label: 'Status', render: (r) => statusBadge(r.status) }, { label: '', render: (r) => button({ label: 'Review', size: 'sm', kind: ['submitted', 'in_review'].includes(r.status) ? 'primary' : 'default', onClick: () => reviewVerification(r) }) }] })),
    section('Caller IDs', 'A number must be approved before it can be used on live calls.', dataTable({ testid: 'caller-queue-table', rows: c.items, empty: h('p', { class: 'muted' }, 'No caller ID requests.'),
      columns: [{ label: 'Workspace', render: (r) => r.businessName }, { label: 'Number', render: (r) => h('strong', null, r.callerId) }, { label: 'Requested', render: (r) => timeAgo(r.createdAt) }, { label: 'Status', render: (r) => statusBadge(r.status) }, { label: '', render: (r) => button({ label: r.status === 'pending' ? 'Decide' : 'Open', size: 'sm', onClick: () => decideCaller(r) }) }] }))));
}

export async function supportAdminTab(ctx, body, reload) {
  const filter = { status: '', overdue: false };
  const draw = async () => {
    const q = new URLSearchParams(); if (filter.status) q.set('status', filter.status); if (filter.overdue) q.set('overdue', 'true');
    const { items } = await api.get(`/admin/support/requests${q.size ? `?${q}` : ''}`);
    const table = dataTable({ testid: 'support-queue', rows: items, empty: emptyState({ iconName: 'inbox', title: 'The queue is empty', text: '' }),
      columns: [{ label: 'Number', render: (r) => h('strong', null, r.number) }, { label: 'Workspace', render: (r) => r.businessName }, { label: 'Subject', render: (r) => h('a', { href: '#', onClick: (e) => { e.preventDefault(); open(r); } }, r.subject) }, { label: 'Priority', render: (r) => statusBadge(r.priority) }, { label: 'Status', render: (r) => h('span', { class: 'row-wrap' }, statusBadge(r.status), r.firstResponseOverdue && badge('Reply overdue', 'bad')) }, { label: 'Assigned', render: (r) => r.assignedName ?? '-' }, { label: 'Last activity', render: (r) => timeAgo(r.lastActivityAt) }] });
    mount(list, table);
  };
  const list = h('div');
  const status = selectField({ label: 'Status', name: 'status', small: true, value: '', options: [{ value: '', label: 'All open' }, ...SUPPORT_STATUSES.map((s) => ({ value: s, label: titleCase(s) }))], onChange: (v) => { filter.status = v; draw(); } });
  const overdue = selectField({ label: 'Reply target', name: 'overdue', small: true, value: '', options: [{ value: '', label: 'All' }, { value: 'overdue', label: 'Overdue only' }], onChange: (v) => { filter.overdue = v === 'overdue'; draw(); } });

  async function open(row) {
    const d = await api.get(`/admin/support/requests/${row.id}`);
    const r = d.request;
    const thread = h('div', { class: 'thread' }, ...d.messages.map((m) => h('div', { class: `msg msg-${m.authorKind} ${m.internal ? 'msg-internal' : ''}` }, h('div', { class: 'msg-head' }, h('strong', null, m.author), m.internal && badge('Internal note', 'warn'), h('span', { class: 'muted' }, formatDateTime(m.createdAt))), h('p', null, m.body))));
    const reply = textarea('Reply', 4); const internal = h('input', { type: 'checkbox' });
    const next = selectField({ label: 'After sending', name: 'next', options: [{ value: 'waiting_on_customer', label: 'Waiting on the customer' }, { value: 'resolved', label: 'Resolved' }, { value: 'waiting_on_platform', label: 'Keep waiting on us' }], value: 'waiting_on_customer' });
    const priority = selectField({ label: 'Priority', name: 'priority', options: SUPPORT_PRIORITIES.map((p) => ({ value: p, label: titleCase(p) })), value: r.priority });
    const me = ctx.state.session.user;
    formDialog({ wide: true, title: `${r.number}: ${r.subject}`, description: `${r.businessName}, ${r.categoryLabel}, first reply due ${formatDateTime(r.firstResponseDueAt)}`, submitLabel: 'Send',
      content: h('div', { class: 'stack' }, h('div', { class: 'row-wrap' }, statusBadge(r.status), statusBadge(r.priority), r.assignedName ? badge(`Assigned to ${r.assignedName}`, 'info') : badge('Unassigned', 'plain'), r.firstResponseOverdue && badge('Reply overdue', 'bad')), thread,
        h('label', { class: 'field' }, h('span', { class: 'label' }, 'Reply or note'), reply), h('label', { class: 'row-wrap' }, internal, 'Internal note (the customer does not see it)'), h('div', { class: 'grid grid-2' }, next.el, priority.el),
        h('div', { class: 'row-wrap' }, button({ label: 'Assign to me', size: 'sm', onClick: async () => { await api.patch(`/admin/support/requests/${r.id}`, { assignedTo: me.id }); toast({ title: 'Assigned to you' }); } }), button({ label: 'Close request', size: 'sm', onClick: async () => { await api.patch(`/admin/support/requests/${r.id}`, { status: 'closed' }); toast({ title: 'Request closed' }); await draw(); } }))),
      onSubmit: async () => { if (priority.select.value !== r.priority) await api.patch(`/admin/support/requests/${r.id}`, { priority: priority.select.value }); if (reply.value.trim()) await api.post(`/admin/support/requests/${r.id}/messages`, { body: reply.value.trim(), internal: internal.checked, ...(internal.checked ? {} : { status: next.select.value }) }); toast({ title: 'Saved' }); await draw(); } });
  }
  mount(body, section('Support requests', 'Overdue first, then by the earliest reply target.', h('div', { class: 'row-wrap' }, status.el, overdue.el), list));
  await draw();
}

export async function statusAdminTab(ctx, body, reload) {
  const { items } = await api.get('/admin/status/incidents');
  function post() {
    const title = field({ label: 'Title', name: 'title', placeholder: 'Calls are delayed' });
    const kind = selectField({ label: 'Type', name: 'kind', options: [{ value: 'incident', label: 'Incident' }, { value: 'maintenance', label: 'Scheduled maintenance' }], value: 'incident' });
    const impact = selectField({ label: 'Impact', name: 'impact', options: STATUS_IMPACTS.filter((i) => i !== 'none').map((i) => ({ value: i, label: titleCase(i) })), value: 'minor' });
    const comps = Object.fromEntries(Object.entries(STATUS_COMPONENTS).map(([k]) => [k, h('input', { type: 'checkbox' })]));
    const message = textarea('Message', 3);
    const from = h('input', { class: 'input', type: 'datetime-local', 'aria-label': 'Maintenance starts' }); const until = h('input', { class: 'input', type: 'datetime-local', 'aria-label': 'Maintenance ends' });
    const windowBox = h('div', { class: 'grid grid-2', hidden: true }, h('label', { class: 'field' }, h('span', { class: 'label' }, 'Starts'), from), h('label', { class: 'field' }, h('span', { class: 'label' }, 'Ends'), until));
    kind.select.addEventListener('change', () => { windowBox.hidden = kind.select.value !== 'maintenance'; impact.el.hidden = kind.select.value === 'maintenance'; });
    formDialog({ wide: true, title: 'Post to the status page', description: 'The text is public. Do not name customers.', submitLabel: 'Post',
      content: h('div', { class: 'stack' }, title.el, h('div', { class: 'grid grid-2' }, kind.el, impact.el), h('div', { class: 'stack-sm' }, h('span', { class: 'label' }, 'Affected components'), ...Object.entries(STATUS_COMPONENTS).map(([k, l]) => h('label', { class: 'row-wrap' }, comps[k], l))), windowBox, h('label', { class: 'field' }, h('span', { class: 'label' }, 'What we know'), message)),
      onSubmit: async () => { const components = Object.entries(comps).filter(([, i]) => i.checked).map(([k]) => k); const input = { title: title.input.value, kind: kind.select.value, components, message: message.value.trim() }; if (input.kind === 'incident') input.impact = impact.select.value; else { input.scheduledFor = new Date(from.value).toISOString(); input.scheduledUntil = new Date(until.value).toISOString(); } await api.post('/admin/status/incidents', input); toast({ title: 'Posted' }); await reload(); } });
  }
  function update(i) {
    const flow = i.kind === 'maintenance' ? MAINTENANCE_FLOW : INCIDENT_FLOW; const from = Math.max(flow.indexOf(i.status), 0);
    const status = selectField({ label: 'New status', name: 'status', options: flow.slice(from).map((s) => ({ value: s, label: titleCase(s) })), value: flow[Math.min(from + 1, flow.length - 1)] }); const message = textarea('Update', 3);
    formDialog({ title: `Update: ${i.title}`, submitLabel: 'Post update', content: h('div', { class: 'stack' }, status.el, h('label', { class: 'field' }, h('span', { class: 'label' }, 'Message'), message)), onSubmit: async () => { await api.post(`/admin/status/incidents/${i.id}/updates`, { status: status.select.value, message: message.value.trim() }); toast({ title: 'Update posted' }); await reload(); } });
  }
  mount(body, section('Status page', 'What customers see at /status.html. Component states follow open incidents.', h('div', { class: 'row-wrap' }, button({ label: 'Post an incident or maintenance', kind: 'primary', onClick: post }), h('a', { class: 'btn', href: '/status.html', target: '_blank', rel: 'noopener' }, 'Open the public page')),
    dataTable({ testid: 'incident-table', rows: items, empty: emptyState({ iconName: 'pulse', title: 'Nothing posted', text: 'Everything is operational.' }), columns: [{ label: 'Title', render: (i) => h('strong', null, i.title) }, { label: 'Type', render: (i) => titleCase(i.kind) }, { label: 'Impact', render: (i) => (i.kind === 'incident' ? statusBadge(i.impact === 'critical' ? 'major_outage' : i.impact === 'major' ? 'partial_outage' : 'degraded', titleCase(i.impact)) : '-') }, { label: 'Components', render: (i) => i.components.map((c) => STATUS_COMPONENTS[c] ?? c).join(', ') }, { label: 'Status', render: (i) => statusBadge(i.status) }, { label: 'Started', render: (i) => formatDateTime(i.startedAt) }, { label: '', render: (i) => (!['resolved', 'completed'].includes(i.status) ? button({ label: 'Update', size: 'sm', onClick: () => update(i) }) : null) }] })));
}

export async function mailTab(ctx, body) {
  const [out, box] = await Promise.all([api.get('/admin/mail'), api.get('/admin/mail/sandbox').catch(() => null)]);
  mount(body, h('div', { class: 'stack' },
    out.adapter === 'sandbox' ? banner('warn', 'The sandbox mail adapter keeps messages in memory and sends nothing. Connect a real mail adapter before launch.') : banner('info', `Mail adapter: ${out.adapter}.`),
    section('Outgoing mail', 'A preview of each message. Links are removed; one-time links are never stored.', dataTable({ testid: 'mail-table', rows: out.items, empty: h('p', { class: 'muted' }, 'No mail yet.'), columns: [{ label: 'When', render: (m) => formatDateTime(m.createdAt) }, { label: 'To', render: (m) => m.to }, { label: 'Type', render: (m) => titleCase(m.kind) }, { label: 'Subject', render: (m) => m.subject }, { label: 'Status', render: (m) => statusBadge(m.status) }] })),
    box ? section('Sandbox inbox', 'What the sandbox adapter received, including links. Available outside staging and production only.', ...(box.items.length ? box.items.slice(0, 15).map((m) => h('details', { class: 'mail-item' }, h('summary', null, `${m.subject} to ${m.to}`), h('pre', null, m.body))) : [h('p', { class: 'muted' }, 'Nothing received.')])) : null));
}
