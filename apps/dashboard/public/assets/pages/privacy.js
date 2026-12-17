import { h, mount, banner, badge, button, busy, emptyState, field, skeleton, toast } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { checkbox } from '../lib/integration-ui.js';
import { formatDateTime, titleCase } from '../lib/format.js';

/** Settings, Data and privacy: retention periods, what a purge would redact, and the log of export and erasure requests. */
export async function privacyTab(ctx, body) {
  const active = ctx.active();
  const base = `/businesses/${active.businessId}`;
  const tz = active.timezone;
  const manage = ctx.can('privacy.manage');
  async function load() {
    mount(body, h('div', { class: 'card card-pad' }, skeleton(4)));
    const { policy: p, preview } = await api.get(`${base}/privacy/retention`);
    const requests = manage ? await api.get(`${base}/privacy/requests`).catch(() => ({ items: [] })) : { items: [] };
    const enabled = checkbox({ label: 'Redact old personal data automatically', name: 'enabled', checked: p.enabled, hint: 'Off by default. Redacting cannot be undone, and the legal retention periods for your business are not confirmed in this system. Turn it on once you have checked them.' });
    const days = { events: field({ label: 'Order and event payloads (days)', name: 'events', type: 'number', value: p.eventPayloadDays, hint: 'The raw data your website sent and the webhook bodies we sent back.' }), orders: field({ label: 'Customer name and number on finished orders (days)', name: 'orders', type: 'number', value: p.orderPersonalDataDays, hint: 'Also removes the number from the call record. Orders still waiting for a decision are never touched.' }), customers: field({ label: 'Inactive customer profiles (days)', name: 'customers', type: 'number', value: p.customerInactiveDays, hint: 'Customers with no call for this long are anonymised.' }) };
    const errorBox = h('div', { class: 'error', role: 'alert' });
    const save = button({ label: 'Save policy', kind: 'primary', type: 'submit', disabled: !manage });
    const form = h('form', { class: 'stack', novalidate: true }, enabled.el, h('div', { class: 'form-grid' }, days.events.el, days.orders.el, days.customers.el), errorBox, manage && h('div', null, save));
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); errorBox.textContent = '';
      try { await busy(save, () => api.patch(`${base}/privacy/retention`, { enabled: enabled.input.checked, eventPayloadDays: Number(days.events.input.value), orderPersonalDataDays: Number(days.orders.input.value), customerInactiveDays: Number(days.customers.input.value) })); toast({ title: 'Retention policy saved', kind: 'ok' }); load(); } catch (err) { errorBox.textContent = err.message; }
    });
    const runBtn = button({ label: 'Redact now', kind: 'danger', onClick: (e) => busy(e.currentTarget, async () => { try { const r = await api.post(`${base}/privacy/retention/run`); toast({ title: 'Redaction finished', body: `${r.summary.orders} orders, ${r.summary.customers} customers, ${r.summary.eventPayloads + r.summary.webhookPayloads} payloads.`, kind: 'ok' }); load(); } catch (err) { toast({ title: 'Could not redact', body: err.message, kind: 'bad' }); } }) });
    const count = (label, value) => h('div', { class: 'kv-line' }, h('span', null, label), h('strong', { class: 'num' }, value));
    mount(body, h('div', { class: 'stack' },
      h('div', { class: 'grid grid-2' },
        h('section', { class: 'card card-pad stack' }, h('h3', null, 'Retention policy'), form),
        h('section', { class: 'card card-pad stack' }, h('h3', null, 'What would be redacted now'), count('Event payloads', preview.eventPayloads), count('Webhook payloads', preview.webhookPayloads), count('Orders (name and number)', preview.orderPersonalData), count('Inactive customers', preview.inactiveCustomers),
          p.lastRunAt ? h('p', { class: 'faint' }, `Last run ${formatDateTime(p.lastRunAt, tz)}: ${p.lastRunSummary.orders} orders, ${p.lastRunSummary.customers} customers.`) : h('p', { class: 'faint' }, 'It has not run yet.'),
          manage && h('div', null, runBtn, !p.enabled && h('span', { class: 'faint' }, ' Turn the policy on first.')))),
      banner('info', 'Redaction removes personal data and keeps the records: call history, usage and the audit log stay, so reports and billing still add up. A number on the opt-out list is never removed, because the opt-out must keep being honoured. To export or erase one customer, open them in Customers.'),
      manage && h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Export and erasure requests')),
        requests.items.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'When'), h('th', null, 'Request'), h('th', null, 'Result'))), h('tbody', null, ...requests.items.map((r) => h('tr', null, h('td', { class: 'faint' }, formatDateTime(r.createdAt, tz)), h('td', null, badge(titleCase(r.kind), r.kind === 'erasure' ? 'bad' : 'info')), h('td', { class: 'faint' }, Object.entries(r.summary).filter(([, v]) => typeof v === 'number').map(([k, v]) => `${titleCase(k)}: ${v}`).join(', ') || 'Completed')))))) : emptyState({ iconName: 'shield', title: 'No requests yet', text: 'When you export or erase a customer, a record without any personal data is kept here.' }))));
  }
  await load();
}
