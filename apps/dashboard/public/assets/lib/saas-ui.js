// Small helpers shared by the Phase 7 pages: status badges, tables, key-value lists, file reading and downloads.
import { h, badge, emptyState, mount } from './ui.js';
import { titleCase } from './format.js';

const KIND = {
  trialing: 'info', active: 'ok', past_due: 'warn', suspended: 'bad', cancelled: 'plain', expired: 'bad',
  open: 'warn', paid: 'ok', void: 'plain', uncollectible: 'bad', pending: 'warn', succeeded: 'ok', failed: 'bad', refunded: 'plain',
  submitted: 'info', in_review: 'info', needs_info: 'warn', approved: 'ok', rejected: 'bad', revoked: 'bad', not_submitted: 'plain', not_required: 'plain',
  waiting_on_platform: 'info', waiting_on_customer: 'warn', resolved: 'ok', closed: 'plain',
  low: 'plain', normal: 'plain', high: 'warn', urgent: 'bad',
  operational: 'ok', degraded: 'warn', partial_outage: 'warn', major_outage: 'bad', maintenance: 'info',
  investigating: 'bad', identified: 'warn', monitoring: 'info', scheduled: 'info', in_progress: 'info', completed: 'ok',
  sent: 'ok', queued: 'info', suppressed: 'plain', accepted: 'ok', expired_invite: 'plain',
};
export const statusBadge = (status, label) => badge(label ?? titleCase(String(status ?? '-')), KIND[status] ?? 'plain');
export const dateOnly = (iso) => (iso ? String(iso).slice(0, 10) : '-');

/** columns: [{ label, render(row), num?, cls? }] */
export function dataTable({ columns, rows, empty, testid }) {
  if (!rows.length) return empty ?? emptyState({ iconName: 'inbox', title: 'Nothing here yet', text: '' });
  return h('div', { class: 'table-wrap' }, h('table', { class: 'table', ...(testid ? { 'data-testid': testid } : {}) },
    h('thead', null, h('tr', null, ...columns.map((c) => h('th', { class: c.num ? 'num' : '' }, c.label)))),
    h('tbody', null, ...rows.map((r) => h('tr', null, ...columns.map((c) => h('td', { class: `${c.num ? 'num' : ''} ${c.cls ?? ''}`.trim() }, c.render(r))))))));
}

export function kv(pairs) {
  return h('dl', { class: 'kv' }, ...pairs.filter(Boolean).flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v ?? '-')]));
}

export const fileToBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
  reader.onerror = () => reject(new Error('The file could not be read'));
  reader.readAsDataURL(file);
});

export function downloadBase64({ filename, contentType, dataBase64 }) {
  const bytes = Uint8Array.from(atob(dataBase64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: contentType }));
  const a = h('a', { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export const section = (title, description, ...content) => h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('div', null, h('h3', null, title), description && h('p', null, description))), h('div', { class: 'card-pad stack' }, ...content));
export const loadingCard = (el) => mount(el, h('div', { class: 'card card-pad' }, h('div', { class: 'skeleton' })));
