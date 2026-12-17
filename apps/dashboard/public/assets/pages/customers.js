import { h, icon, badge, banner, pageHead, skeleton, emptyState, errorState, button, busy, field, selectField, openModal, confirmDialog, toast, tabs, mount } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { formatDateTime, timeAgo, titleCase } from '../lib/format.js';
import { checkbox, kvList, loadMoreRow } from '../lib/integration-ui.js';
import { callStatusBadge, outcomeBadge } from '../lib/voice-ui.js';

const CONSENT_KIND = { granted: 'ok', withdrawn: 'bad', none: 'plain' };
const BASIS_TEXT = { order_relationship: 'The order itself', explicit_checkout: 'Given at checkout', explicit_api: 'Sent by your system', explicit_dashboard: 'Recorded in the dashboard', other: 'Other' };
const REASONS = [['opt_out', 'The customer opted out'], ['do_not_call', 'Do Not Call request'], ['complaint', 'Complaint'], ['manual', 'Other reason'], ['invalid_number', 'Number is invalid']];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const KIND_ICON = { call: 'phone', message: 'inbox', ticket: 'headset', workflow_run: 'flow' };
const KIND_NAME = { call: 'Call', message: 'Message', ticket: 'Ticket', workflow_run: 'Workflow run' };

export async function customersPage(ctx, el, initialTab) {
  const active = ctx.active();
  const base = `/businesses/${active.businessId}`;
  const tz = active.timezone;
  const canReadCustomers = ctx.can('customers.read'); const canManageCustomers = ctx.can('customers.manage');
  const canPolicy = ctx.can('contactpolicy.read'); const canManagePolicy = ctx.can('contactpolicy.manage');
  const available = [canReadCustomers && 'customers', canPolicy && 'optout', canPolicy && 'policy'].filter(Boolean);
  if (available.length === 0) { mount(el, h('div', { class: 'card' }, emptyState({ iconName: 'lock', title: 'Access restricted', text: 'Your role does not include customer records or the contact policy.' }))); return; }
  const state = { tab: available.includes(initialTab) ? initialTab : available[0] };
  const body = h('div'); const tabHolder = h('div');
  const items = [{ id: 'customers', label: 'Customers' }, { id: 'optout', label: 'Opt-out list' }, { id: 'policy', label: 'Contact policy' }].filter((i) => available.includes(i.id));
  const drawTabs = () => mount(tabHolder, tabs(items, state.tab, (id) => { state.tab = id; show(); }));
  drawTabs();
  mount(el, h('div', { class: 'stack' }, pageHead({ title: 'Customers and contact policy', description: 'Who may be called, when, and how often. Consent, opt-outs, quiet hours and limits are checked before every call.' }), tabHolder, body));
  const fail = (title) => (e) => toast({ title, body: e.details?.map((d) => d.message).join(' ') || e.message, kind: 'bad' });
  const renderers = { customers: customersTab, optout: optoutTab, policy: policyTab };
  async function show() { mount(body, h('div', { class: 'card card-pad' }, skeleton(4))); try { await renderers[state.tab](body); } catch (e) { mount(body, errorState(e, show)); } }

  // ---------------------------------------------------------------- customers
  async function customersTab(box) {
    let rows = []; let cursor = null; let search = ''; let stats = null;
    const table = h('div');
    async function load(reset) {
      if (reset) { rows = []; cursor = null; }
      const q = new URLSearchParams({ limit: '25' }); if (search) q.set('search', search); if (cursor) q.set('cursor', cursor);
      const r = await api.get(`${base}/customers?${q}`); rows = rows.concat(r.items); cursor = r.nextCursor; stats = r.stats; draw();
    }
    const consentCell = (c) => h('div', { class: 'stack-sm' }, h('div', { class: 'row-wrap' }, h('span', { class: 'faint' }, 'Service calls'), badge(c.consent.transactional === 'none' ? 'None' : c.consent.transactional === 'granted' ? 'Granted' : 'Withdrawn', CONSENT_KIND[c.consent.transactional])),
      c.consent.promotional !== 'none' && h('div', { class: 'row-wrap' }, h('span', { class: 'faint' }, 'Promotional'), badge(c.consent.promotional === 'granted' ? 'Granted' : 'Withdrawn', CONSENT_KIND[c.consent.promotional])));
    function draw() {
      if (rows.length === 0) { mount(table, emptyState({ iconName: 'contacts', title: 'No customers', text: search ? 'No customer matches this search.' : 'Customers appear here when their first order arrives.' })); return; }
      mount(table, h('div', { class: 'table-wrap' }, h('table', { class: 'table', 'data-testid': 'customers-table' }, h('thead', null, h('tr', null, h('th', null, 'Customer'), h('th', null, 'Consent'), h('th', null, 'Last called'), h('th', null, h('span', { class: 'sr-only' }, 'Actions')))),
        h('tbody', null, ...rows.map((c) => h('tr', null, h('td', null, h('strong', null, c.name), c.suppressed && h('span', null, ' ', badge('Opted out', 'bad')), h('div', { class: 'faint' }, c.phone)), h('td', null, consentCell(c)), h('td', { class: 'muted' }, c.lastContactedAt ? timeAgo(c.lastContactedAt) : 'Never'), h('td', { class: 'cell-actions' }, button({ label: 'Open', size: 'sm', onClick: () => open(c) }))))))), cursor && loadMoreRow(() => load(false).catch(fail('Could not load more'))));
    }
    const input = h('input', { class: 'input', type: 'search', placeholder: 'Search by name or number', 'aria-label': 'Search customers', onInput: (e) => { clearTimeout(input.t); input.t = setTimeout(() => { search = e.target.value.trim(); load(true).catch(fail('Search failed')); }, 300); } });
    mount(box, h('div', { class: 'card' }, h('div', { class: 'toolbar' }, h('div', { class: 'search' }, icon('search', { size: 16 }), input)), table));
    await load(true);
  }

  async function open(c) {
    const d = await api.get(`${base}/customers/${c.id}`).catch((e) => { fail('Could not open the customer')(e); return null; });
    if (!d) return;
    const consentRows = d.consents.map((k) => h('tr', null, h('td', null, k.purpose === 'transactional' ? 'Service calls' : 'Promotional'), h('td', null, badge(k.status === 'granted' ? 'Granted' : 'Withdrawn', CONSENT_KIND[k.status])), h('td', null, BASIS_TEXT[k.basis], k.note && h('div', { class: 'faint' }, k.note)), h('td', { class: 'muted' }, formatDateTime(k.grantedAt ?? k.withdrawnAt ?? k.createdAt, tz))));
    const timeline = d.timeline.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Order'), h('th', null, 'Status'), h('th', null, 'Outcome'), h('th', null, 'Attempts'))), h('tbody', null, ...d.timeline.map((t) => h('tr', null, h('td', null, t.externalOrderId ?? 'Test call'), h('td', null, callStatusBadge(t.status)), h('td', null, outcomeBadge(t.finalOutcome) ?? '-'), h('td', { class: 'num' }, t.attempts)))))) : h('p', { class: 'muted' }, 'No calls yet.');
    // Calls, messages, tickets and workflow runs for this customer in one list, newest first
    const interactions = d.interactions?.length
      ? h('ol', { class: 'timeline', 'aria-label': 'Everything that happened with this customer' }, ...d.interactions.map((e) => h('li', { class: 'tl-item' },
        h('span', { class: 'tl-ic', title: KIND_NAME[e.kind] }, icon(KIND_ICON[e.kind] ?? 'pulse', { size: 13 })),
        h('span', { class: 'tl-time' }, formatDateTime(e.at, tz)),
        h('span', { class: 'tl-text' }, h('b', null, e.title), ' ', h('span', { class: 'faint' }, KIND_NAME[e.kind]), ' ', badge(titleCase(String(e.status).toLowerCase()), 'plain'), e.detail && h('div', { class: 'faint' }, titleCase(String(e.detail)))))))
      : h('p', { class: 'muted' }, 'Nothing has happened with this customer yet.');
    const window = d.customer.preferredWindow;
    const content = h('div', { class: 'stack' }, kvList([['Name', d.customer.name], ['Number', d.customer.phone], ['Language', d.customer.language], ['Opt-out', d.customer.suppressed ? badge('On the opt-out list', 'bad') : 'No'], ['Preferred calling time', window ? `${window.start} to ${window.end}` : 'No preference']]),
      h('h4', null, 'Consent history'), h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Purpose'), h('th', null, 'Status'), h('th', null, 'Basis'), h('th', null, 'When'))), h('tbody', null, ...consentRows))), h('h4', null, 'Timeline'), interactions, h('h4', null, 'Calls'), timeline);
    const actions = [];
    if (canManageCustomers) {
      const granted = d.customer.consent.transactional === 'granted';
      actions.push(button({ label: granted ? 'Withdraw service call consent' : 'Record service call consent', kind: granted ? 'danger' : 'default', onClick: async () => {
        if (!(await confirmDialog({ title: granted ? 'Withdraw consent?' : 'Record consent?', message: granted ? 'The customer will not be called for order confirmation until consent is recorded again. Waiting calls are blocked when they come due.' : 'Record that the customer agreed to receive service calls. Only do this if you have their agreement.', confirmLabel: granted ? 'Withdraw' : 'Record', danger: granted }))) return;
        await api.post(`${base}/customers/${c.id}/consent`, { purpose: 'transactional', granted: !granted }).then(() => { dialog.close(); toast({ title: granted ? 'Consent withdrawn' : 'Consent recorded' }); show(); }).catch(fail('Could not save'));
      } }));
      actions.push(button({ label: 'Set calling time', onClick: () => windowDialog(c, d.customer, dialog) }));
    }
    if (ctx.can('privacy.manage')) {
      actions.push(button({ label: 'Export data', onClick: async () => {
        try {
          const data = await api.get(`${base}/customers/${c.id}/export`);
          const link = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })), download: `customer-${c.id}.json` });
          document.body.append(link); link.click(); link.remove();
          toast({ title: 'Export ready', body: 'The file was saved. This export is recorded in the audit log.', kind: 'ok' });
        } catch (e) { fail('Could not export')(e); }
      } }));
      actions.push(button({ label: 'Erase data', kind: 'danger', onClick: () => eraseDialog(c, dialog) }));
    }
    actions.push(button({ label: 'Close', onClick: () => dialog.close() }));
    const dialog = openModal({ title: d.customer.name, description: 'Opening this record is logged as access to personal data.', content, actions, wide: true });
  }

  function eraseDialog(c, parent) {
    const word = field({ label: 'Type ERASE to confirm', name: 'confirm', placeholder: 'ERASE', autocomplete: 'off' });
    const submit = button({ label: 'Erase personal data', kind: 'danger-solid', onClick: () => form.requestSubmit() });
    const form = h('form', { class: 'stack', novalidate: true }, h('p', null, 'The name and phone number are removed from this customer, their orders and their call records. The call history, usage and audit log stay without personal data. A number on the opt-out list stays on it, so the opt-out keeps being honoured. This cannot be undone.'), word.el);
    const dialog = openModal({ title: `Erase ${c.name}?`, content: form, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (word.input.value.trim() !== 'ERASE') { word.setError('Type the word ERASE exactly.'); return; }
      try { const r = await busy(submit, () => api.post(`${base}/customers/${c.id}/erase`, { confirm: 'ERASE' })); dialog.close(); parent.close(); toast({ title: 'Customer erased', body: `${r.orders} orders and ${r.calls} call records were cleared.`, kind: 'ok' }); show(); } catch (err) { word.setError(err.message); }
    });
  }

  function windowDialog(c, customer, parent) {
    const start = field({ label: 'From', name: 'start', value: customer.preferredWindow?.start ?? '', required: false, placeholder: '09:00' }); const end = field({ label: 'Until', name: 'end', value: customer.preferredWindow?.end ?? '', required: false, placeholder: '21:00' });
    const submit = button({ label: 'Save', kind: 'primary', onClick: () => form.requestSubmit() });
    const form = h('form', { class: 'form-grid', onSubmit: async (e) => { e.preventDefault(); await busy(submit, () => api.patch(`${base}/customers/${c.id}/contact-window`, { start: start.input.value.trim() || undefined, end: end.input.value.trim() || undefined })).then(() => { dialog.close(); parent.close(); toast({ title: 'Calling time saved' }); show(); }).catch((ex) => { const m = ex.fieldErrors?.() ?? {}; start.setError(m.start ?? ''); end.setError(m.end ?? ''); }); } }, start.el, end.el);
    const dialog = openModal({ title: 'Preferred calling time', description: `Local time in ${tz}. Leave both empty to remove the preference.`, content: form, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
  }

  // ---------------------------------------------------------------- opt-out list
  async function optoutTab(box) {
    const [active_, lifted] = await Promise.all([api.get(`${base}/suppression`), api.get(`${base}/suppression?status=lifted`)]);
    const phone = field({ label: 'Phone number', name: 'phone', value: '', placeholder: '+8801XXXXXXXXX' });
    const reason = selectField({ label: 'Reason', name: 'reason', value: 'opt_out', options: REASONS.map(([value, label]) => ({ value, label })) });
    const scope = selectField({ label: 'What it blocks', name: 'scope', value: 'all', options: [{ value: 'all', label: 'Every call, including essential service calls' }, { value: 'non_essential', label: 'All calls except essential service calls' }] });
    const note = field({ label: 'Note (optional)', name: 'note', value: '', required: false });
    const add = button({ label: 'Add to the list', kind: 'primary', onClick: () => form.requestSubmit() });
    const form = h('form', { class: 'form-grid', onSubmit: async (e) => { e.preventDefault(); phone.setError(''); await busy(add, () => api.post(`${base}/suppression`, { phone: phone.input.value.trim(), reason: reason.select.value, scope: scope.select.value, ...(note.input.value.trim() ? { note: note.input.value.trim() } : {}) })).then(() => { toast({ title: 'Added', body: 'Calls waiting for this number were stopped.' }); show(); }).catch((ex) => phone.setError(ex.fieldErrors?.().phone ?? ex.message)); } }, phone.el, reason.el, scope.el, note.el);
    const row = (s, isActive) => h('tr', null, h('td', null, s.phone), h('td', null, REASONS.find(([v]) => v === s.reason)?.[1] ?? s.reason, s.note && h('div', { class: 'faint' }, s.note)), h('td', null, s.scope === 'all' ? 'Every call' : 'Non-essential calls'), h('td', { class: 'muted' }, formatDateTime(isActive ? s.createdAt : s.liftedAt, tz)),
      h('td', { class: 'cell-actions' }, isActive && canManagePolicy && button({ label: 'Remove', size: 'sm', onClick: async () => { if (!(await confirmDialog({ title: 'Remove from the opt-out list?', message: 'Only do this if the customer asked to be called again. Calls are not restarted automatically.', confirmLabel: 'Remove' }))) return; await api.post(`${base}/suppression/${s.id}/lift`, {}).then(() => { toast({ title: 'Removed' }); show(); }).catch(fail('Could not remove')); } })));
    const table = (list, isActive) => list.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Number'), h('th', null, 'Reason'), h('th', null, 'Blocks'), h('th', null, isActive ? 'Added' : 'Removed'), h('th', null, h('span', { class: 'sr-only' }, 'Actions')))), h('tbody', null, ...list.map((s) => row(s, isActive))))) : emptyState({ iconName: 'shield', title: isActive ? 'The list is empty' : 'Nothing removed yet', text: isActive ? 'Numbers that opted out or asked not to be called are listed here and are never called.' : 'Entries you remove from the list are kept here for the record.' });
    mount(box, h('div', { class: 'stack' }, canManagePolicy && h('div', { class: 'card card-pad stack' }, h('h3', null, 'Add a number'), form, h('div', null, add)), h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Blocked numbers')), table(active_.items, true)),
      lifted.items.length > 0 && h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Removed entries')), table(lifted.items, false))));
  }

  // ---------------------------------------------------------------- contact policy
  async function policyTab(box) {
    const { policy, emergencyStop } = await api.get(`${base}/contact-policy`);
    const f = {
      quietStart: field({ label: 'Quiet hours start', name: 'quietStart', value: policy.quietStart, hint: 'No call starts from this local time...' }), quietEnd: field({ label: 'Quiet hours end', name: 'quietEnd', value: policy.quietEnd, hint: '...until this local time. They may cross midnight.' }),
      daily: field({ label: 'Calls per customer per day', name: 'dailyCapPerCustomer', type: 'number', value: String(policy.dailyCapPerCustomer), inputmode: 'numeric' }), weekly: field({ label: 'Calls per customer per week', name: 'weeklyCapPerCustomer', type: 'number', value: String(policy.weeklyCapPerCustomer), inputmode: 'numeric' }),
      gap: field({ label: 'Minimum minutes between calls to one customer', name: 'minGapMinutes', type: 'number', value: String(policy.minGapMinutes), inputmode: 'numeric' }), conc: field({ label: 'Calls at the same time', name: 'maxConcurrentCalls', type: 'number', value: String(policy.maxConcurrentCalls), inputmode: 'numeric' }),
      budget: field({ label: 'Daily call budget (BDT, empty for no limit)', name: 'dailyBudget', type: 'number', value: policy.dailyBudgetMinor === null ? '' : String(policy.dailyBudgetMinor / 100), required: false, inputmode: 'decimal', hint: 'When the estimated cost of the day reaches this, calls wait until the next day.' }),
      wStart: field({ label: 'Working hours start', name: 'workingStart', value: policy.workingStart }), wEnd: field({ label: 'Working hours end', name: 'workingEnd', value: policy.workingEnd }),
      holidays: h('textarea', { class: 'input', name: 'holidays', rows: 3, 'aria-label': 'Holidays', placeholder: '2026-12-16, 2027-02-21' }),
    };
    f.holidays.value = policy.holidays.join(', ');
    const working = checkbox({ label: 'Only call during working hours', name: 'workingHoursEnabled', checked: policy.workingHoursEnabled, hint: 'In addition to quiet hours.' });
    const explicit = checkbox({ label: 'Require explicit consent', name: 'requireExplicitConsent', checked: policy.requireExplicitConsent, hint: 'When on, placing an order is not enough. Your website must send the customer consent with the order, or it must be recorded here.' });
    const dayBoxes = DAYS.map((d, i) => checkbox({ label: d, name: `day${i}`, checked: policy.workingDays.includes(i) }));
    const err = h('div', { class: 'error', role: 'alert' });
    const save = button({ label: 'Save policy', kind: 'primary', onClick: () => form.requestSubmit() });
    const form = h('form', { class: 'stack', onSubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      const holidays = f.holidays.value.split(/[\s,]+/).filter(Boolean);
      const budget = f.budget.input.value.trim();
      const patch = { quietStart: f.quietStart.input.value.trim(), quietEnd: f.quietEnd.input.value.trim(), dailyCapPerCustomer: Number(f.daily.input.value), weeklyCapPerCustomer: Number(f.weekly.input.value), minGapMinutes: Number(f.gap.input.value), maxConcurrentCalls: Number(f.conc.input.value),
        workingHoursEnabled: working.input.checked, workingStart: f.wStart.input.value.trim(), workingEnd: f.wEnd.input.value.trim(), workingDays: dayBoxes.map((d, i) => (d.input.checked ? i : -1)).filter((i) => i >= 0), holidays, requireExplicitConsent: explicit.input.checked,
        ...(budget === '' ? {} : { dailyBudgetMinor: Math.round(Number(budget) * 100) }) };
      await busy(save, () => api.patch(`${base}/contact-policy`, patch)).then(() => { toast({ title: 'Contact policy saved' }); show(); }).catch((ex) => { err.textContent = ex.details?.map((d) => `${d.path}: ${d.message}`).join('. ') || ex.message; });
    } },
      h('div', { class: 'card card-pad stack' }, h('h3', null, 'Quiet hours'), h('p', { class: 'muted' }, `Local time in ${tz}. The default is 23:00 to 07:00 and is awaiting legal confirmation for Bangladesh.`), h('div', { class: 'form-grid' }, f.quietStart.el, f.quietEnd.el)),
      h('div', { class: 'card card-pad stack' }, h('h3', null, 'Working hours and holidays'), working.el, h('div', { class: 'form-grid' }, f.wStart.el, f.wEnd.el), h('div', { class: 'field' }, h('label', null, 'Days'), h('div', { class: 'row-wrap' }, ...dayBoxes.map((d) => d.el))), h('div', { class: 'field' }, h('label', null, 'Holidays (no calls on these dates)'), f.holidays, h('div', { class: 'hint' }, 'Dates as year-month-day, separated by commas.'))),
      h('div', { class: 'card card-pad stack' }, h('h3', null, 'Limits and budget'), h('div', { class: 'form-grid' }, f.daily.el, f.weekly.el, f.gap.el, f.conc.el, f.budget.el)),
      h('div', { class: 'card card-pad stack' }, h('h3', null, 'Consent'), explicit.el), err, h('div', null, canManagePolicy && save));
    if (!canManagePolicy) for (const n of form.querySelectorAll('input, textarea')) n.disabled = true;
    const paused = policy.paused;
    const control = h('div', { class: 'card card-pad stack' }, h('div', { class: 'row-wrap' }, h('h3', null, 'Pause all calls'), paused ? badge('Paused', 'warn') : badge('Running', 'ok')),
      h('p', { class: 'muted' }, paused ? `Every call in this workspace is waiting${policy.pausedReason ? `: ${policy.pausedReason}` : ''}. Waiting calls start again when you resume.` : 'Stops every call in this workspace at once. Waiting calls are kept and start when you resume.'),
      canManagePolicy && h('div', null, paused ? button({ label: 'Resume calls', kind: 'primary', onClick: async (ev) => { await busy(ev.currentTarget, () => api.post(`${base}/contact-policy/resume`, {})).then(() => { toast({ title: 'Calls resumed' }); show(); }).catch(fail('Could not resume')); } })
        : button({ label: 'Pause calls', kind: 'danger', onClick: async (ev) => { if (!(await confirmDialog({ title: 'Pause all calls?', message: 'No call will start in this workspace until you resume.', confirmLabel: 'Pause', danger: true }))) return; await api.post(`${base}/contact-policy/pause`, { reason: 'Paused from the dashboard' }).then(() => { toast({ title: 'Calls paused' }); show(); }).catch(fail('Could not pause')); } })));
    mount(box, h('div', { class: 'stack' }, emergencyStop.enabled && banner('bad', h('strong', null, 'Platform emergency stop is on. '), `No call starts in any workspace${emergencyStop.reason ? `: ${emergencyStop.reason}` : ''}.`), control, form));
  }

  await show();
}
