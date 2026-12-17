import { h, banner, button, busy, field, selectField, toast, mount, badge } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { checkbox } from '../lib/integration-ui.js';

/** Settings, Notifications: where copies of important notices are sent. The inbox itself needs no setup. */
export async function notificationSettingsTab(ctx, body) {
  const base = `/businesses/${ctx.active().businessId}`;
  const canManage = ctx.can('settings.manage');
  const { settings } = await api.get(`${base}/notification-settings`);
  const severity = selectField({ label: 'Send a copy when a notice is at least', name: 'minSeverity', value: settings.minSeverityForCopies, options: [{ value: 'info', label: 'Information' }, { value: 'warning', label: 'Warning' }, { value: 'critical', label: 'Critical' }], hint: 'The bell always shows every notice. Copies are only for what cannot wait.' });
  const channels = {};
  const block = (id, label) => {
    const current = settings[id];
    const on = checkbox({ label: `Send copies by ${label}`, name: `${id}-on`, checked: current.enabled });
    const numbers = h('textarea', { class: 'textarea', rows: 3, placeholder: '+8801XXXXXXXXX, one per line', 'aria-label': `${label} numbers` });
    numbers.value = '';
    channels[id] = { on, numbers };
    return h('section', { class: 'card card-pad stack-sm' }, h('h3', null, label), on.el,
      h('div', { class: 'faint' }, current.count > 0 ? `Saved numbers: ${current.numbers.join(', ')}. Leave the box empty to keep them, or enter the full list to replace them.` : 'No numbers saved yet.'),
      numbers, h('div', { class: 'hint' }, 'Up to 5 numbers. They belong to your staff, who chose to receive these messages.'));
  };
  // email copies use addresses, not numbers
  const mailCurrent = settings.email ?? { enabled: false, addresses: [], count: 0 };
  const mailOn = checkbox({ label: 'Send copies by email', name: 'email-on', checked: mailCurrent.enabled });
  const mailBox = h('textarea', { class: 'textarea', rows: 3, placeholder: 'name@yourcompany.com, one per line', 'aria-label': 'Email addresses' });
  const emailSection = h('section', { class: 'card card-pad stack-sm', 'data-testid': 'email-copies' }, h('h3', null, 'Email'), mailOn.el,
    h('div', { class: 'faint' }, mailCurrent.count > 0 ? `Saved addresses: ${mailCurrent.addresses.join(', ')}. Leave the box empty to keep them, or enter the full list to replace them.` : 'No addresses saved yet.'),
    mailBox, h('div', { class: 'hint' }, 'Up to 5 addresses. They belong to your staff, who chose to receive these messages.'),
    settings.liveEmailAvailable ? null : banner('info', 'A live email service is not connected yet, so copies are recorded in the sandbox and not delivered. The bell still shows everything.'));
  const err = h('div', { class: 'error', role: 'alert' });
  mount(body, h('div', { class: 'stack' },
    h('div', { class: 'card card-pad stack-sm' }, h('h3', null, 'Inbox'), h('p', { class: 'muted' }, 'Alerts, incidents and workflow notices land in the bell at the top of every page, for the roles they are meant for. Nothing needs setting up.')),
    settings.liveMessagingAvailable ? null : banner('info', 'A live SMS or WhatsApp provider is not connected yet. Copies work in the test environment through the sandbox. In live they are skipped, and the bell still shows everything.'),
    severity.el, block('sms', 'SMS'), block('whatsapp', 'WhatsApp'), emailSection, err,
    canManage && h('div', null, button({ label: 'Save', kind: 'primary', onClick: (e) => busy(e.currentTarget, async () => {
      err.textContent = '';
      const patch = { minSeverityForCopies: severity.select.value };
      for (const [id, c] of Object.entries(channels)) { const list = c.numbers.value.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean); patch[id] = { enabled: c.on.input.checked, ...(list.length ? { numbers: list } : {}) }; }
      const addresses = mailBox.value.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean); patch.email = { enabled: mailOn.input.checked, ...(addresses.length ? { addresses } : {}) };
      try { await api.patch(`${base}/notification-settings`, patch); toast({ title: 'Notification settings saved' }); await notificationSettingsTab(ctx, body); } catch (e2) { err.textContent = e2.details?.[0] ? `${e2.details[0].path}: ${e2.details[0].message}` : e2.message; }
    }) }))));
  void field; void badge;
}
