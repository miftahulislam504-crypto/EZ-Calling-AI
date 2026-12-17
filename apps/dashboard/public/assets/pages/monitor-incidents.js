import { h, mount, banner, badge, button, busy, emptyState, errorState, field, openModal, selectField, skeleton, toast } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { checkbox } from '../lib/integration-ui.js';
import { formatDateTime, timeAgo, titleCase } from '../lib/format.js';
import { incidentStatusBadge, severityBadge } from '../lib/ops-ui.js';

const SETTING_LABEL = {
  windowMinutes: 'Window (minutes)', minAttempts: 'Minimum attempts', failureShare: 'Failure share (0 to 1)', overdueMinutes: 'Overdue after (minutes)', overdueCalls: 'Calls due at least',
  thresholdMinor: 'Balance threshold (minor units)', multiplier: 'Times the daily average', minimumMinor: 'Minimum spend (minor units)', warnShare: 'Warn at share of budget (0 to 1)',
  failedDeliveries: 'Failed deliveries', maxAttemptsPerHour: 'Attempts per hour', rejectedRequests: 'Rejected requests',
};
const TIMELINE_LABEL = { 'calls.paused': 'Calls paused', 'calls.resumed': 'Calls resumed', 'calls.drained': 'Waiting calls cancelled', 'campaign.paused': 'Campaign paused', 'campaign.activated': 'Campaign resumed', 'provider_account.updated': 'Provider route changed', 'agent.reset': 'Agent reset', 'call.review_resolved': 'Call reviewed', 'routing_policy.updated': 'Transfer routing changed', 'contact_policy.updated': 'Contact policy changed', 'platform.emergency_stop.enabled': 'Global emergency stop turned on', 'platform.emergency_stop.disabled': 'Global emergency stop turned off' };

/** Incidents: what the alert rules found and what people opened by hand, with a timeline. */
export async function incidentsTab({ ctx, base, tz, control, fail }, root) {
  const filter = { status: 'active' };
  const list = h('div');
  const statusSel = selectField({ label: 'Show', name: 'status', small: true, value: filter.status, options: [{ value: 'active', label: 'Open and acknowledged' }, { value: 'resolved', label: 'Resolved' }, { value: '', label: 'All' }], onChange: (v) => { filter.status = v; load(); } }).el;
  const timeline = h('div');
  mount(root, h('div', { class: 'stack' },
    h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Incidents'), h('div', { class: 'row-wrap' }, statusSel, control && button({ label: 'Open an incident', iconName: 'plus', size: 'sm', onClick: openManual }))), list),
    h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Timeline'), h('span', { class: 'faint' }, 'Incident changes and the actions people took to stop or restart things.')), timeline)));

  async function load() {
    mount(list, h('div', { class: 'card-pad' }, skeleton(3)));
    try {
      const q = new URLSearchParams({ limit: '50' }); if (filter.status) q.set('status', filter.status);
      const r = await api.get(`${base}/incidents?${q}`);
      mount(list, r.items.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Incident'), h('th', null, 'Severity'), h('th', null, 'Status'), h('th', null, 'Opened'), h('th', null, ''))),
        h('tbody', null, ...r.items.map((i) => h('tr', null, h('td', null, h('div', { class: 'name' }, i.title), h('div', { class: 'faint' }, i.source === 'manual' ? 'Opened by a person' : titleCase(i.ruleId ?? ''))), h('td', null, severityBadge(i.severity)), h('td', null, incidentStatusBadge(i.status), i.resolution === 'auto' && h('div', { class: 'faint' }, 'Resolved by itself')), h('td', { class: 'faint' }, timeAgo(i.openedAt)), h('td', { class: 'cell-actions' }, button({ label: 'Open', size: 'sm', onClick: () => detail(i.id) })))))))
        : emptyState({ iconName: 'check', title: filter.status === 'active' ? 'No open incidents' : 'No incidents', text: 'The alert rules check the workspace every minute. When something is wrong an incident opens here, and it closes by itself when the problem is gone.' }));
    } catch (e) { mount(list, errorState(e, load)); }
    try {
      const t = await api.get(`${base}/incidents/timeline?limit=30`);
      mount(timeline, t.items.length ? h('div', { class: 'card-pad' }, h('ul', { class: 'timeline' }, ...t.items.map((e) => h('li', null, h('div', { class: 't-title' }, e.kind === 'incident' ? `${titleCase(e.type)}: ${e.title}` : (TIMELINE_LABEL[e.type] ?? titleCase(e.type))), h('div', { class: 't-sub' }, `${formatDateTime(e.at, tz)}${e.message ? `, ${e.message}` : ''}`))))) : h('div', { class: 'card-pad faint' }, 'Nothing has happened yet.'));
    } catch { mount(timeline, h('div', { class: 'card-pad faint' }, 'The timeline could not be loaded.')); }
  }

  function openManual() {
    const title = field({ label: 'What is happening?', name: 'title', maxlength: 120, placeholder: 'For example: courier delays in Chattogram' });
    const severity = selectField({ label: 'Severity', name: 'severity', value: 'warning', options: [{ value: 'info', label: 'Information' }, { value: 'warning', label: 'Warning' }, { value: 'critical', label: 'Critical' }] });
    const summary = field({ label: 'Details (optional)', name: 'summary', required: false, maxlength: 500 });
    const submit = button({ label: 'Open incident', kind: 'primary', onClick: () => form.requestSubmit() });
    const form = h('form', { class: 'stack', novalidate: true }, title.el, severity.el, summary.el);
    const dialog = openModal({ title: 'Open an incident', description: 'Record something that affects calls but is not caught by an alert rule, so the team has one place to follow it.', content: form, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
    form.addEventListener('submit', async (e) => { e.preventDefault(); try { await busy(submit, () => api.post(`${base}/incidents`, { title: title.input.value, severity: severity.select.value, summary: summary.input.value.trim() || undefined })); dialog.close(); toast({ title: 'Incident opened', kind: 'ok' }); load(); } catch (err) { title.setError(err.message); } });
  }

  async function detail(id) {
    const d = await api.get(`${base}/incidents/${id}`).catch((e) => { fail('Could not open the incident')(e); return null; });
    if (!d) return;
    const i = d.incident;
    const note = field({ label: 'Add a note', name: 'note', required: false, maxlength: 500, placeholder: 'What you know or did' });
    const act = (path, body, title) => (e) => busy(e.currentTarget, () => api.post(`${base}/incidents/${id}/${path}`, body).then(() => { dialog.close(); toast({ title, kind: 'ok' }); load(); }).catch(fail('Could not update the incident')));
    const noteBtn = button({ label: 'Save note', size: 'sm', onClick: (e) => { if (!note.input.value.trim()) return; busy(e.currentTarget, () => api.post(`${base}/incidents/${id}/notes`, { message: note.input.value }).then(() => { dialog.close(); detail(id); }).catch(fail('Could not save the note'))); } });
    const content = h('div', { class: 'stack' },
      h('div', { class: 'row-wrap' }, severityBadge(i.severity), incidentStatusBadge(i.status), i.source === 'manual' ? badge('Opened by a person', 'plain') : badge('Found by an alert rule', 'info')),
      i.summary && h('p', null, i.summary),
      h('ul', { class: 'timeline' }, ...d.events.map((e) => h('li', null, h('div', { class: 't-title' }, titleCase(e.type), e.byUser ? '' : ' (automatic)'), h('div', { class: 't-sub' }, `${formatDateTime(e.occurredAt, tz)}${e.message ? `, ${e.message}` : ''}`)))),
      control && i.status !== 'resolved' && h('div', { class: 'row-wrap' }, note.el, noteBtn));
    const actions = [button({ label: 'Close', onClick: () => dialog.close() }),
      control && i.status === 'open' && button({ label: 'Acknowledge', onClick: act('acknowledge', {}, 'Incident acknowledged') }),
      control && i.status !== 'resolved' && button({ label: 'Resolve', kind: 'primary', onClick: act('resolve', {}, 'Incident resolved') }),
      control && i.status === 'resolved' && button({ label: 'Reopen', onClick: act('reopen', undefined, 'Incident reopened') })].filter(Boolean);
    const dialog = openModal({ title: i.title, description: `Opened ${formatDateTime(i.openedAt, tz)}`, content, actions, wide: true });
  }
  await load();
}

/** Alert rules: what is watched, with the thresholds in force. */
export async function rulesTab({ base, control, fail, show }, root) {
  const r = await api.get(`${base}/alerts/rules`);
  const row = (rule) => h('tr', null,
    h('td', null, h('div', { class: 'name' }, rule.label), h('div', { class: 'faint' }, rule.description)),
    h('td', null, severityBadge(rule.severity)),
    h('td', null, !rule.evaluated ? badge('Watched elsewhere', 'plain') : rule.settings.enabled ? badge('On', 'ok') : badge('Off', 'warn')),
    h('td', { class: 'faint' }, rule.evaluated ? Object.entries(rule.settings).filter(([k]) => k !== 'enabled').map(([k, v]) => `${SETTING_LABEL[k] ?? k}: ${v}`).join(', ') || 'No thresholds' : ''),
    control && h('td', { class: 'cell-actions' }, rule.evaluated && button({ label: 'Change', size: 'sm', onClick: () => edit(rule) })));
  function edit(rule) {
    const enabled = checkbox({ label: 'Watch this', name: 'enabled', checked: rule.settings.enabled, hint: 'Turning a rule off closes its open incidents.' });
    const fields = Object.entries(rule.settings).filter(([k]) => k !== 'enabled').map(([k, v]) => ({ k, f: field({ label: SETTING_LABEL[k] ?? k, name: k, type: 'number', value: v, hint: `Default ${rule.defaults[k]}` }) }));
    const submit = button({ label: 'Save', kind: 'primary', onClick: () => form.requestSubmit() });
    const form = h('form', { class: 'stack', novalidate: true }, enabled.el, ...fields.map((x) => x.f.el));
    const dialog = openModal({ title: rule.label, description: rule.description, content: form, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const patch = { enabled: enabled.input.checked }; for (const { k, f } of fields) patch[k] = Number(f.input.value);
      try { await busy(submit, () => api.patch(`${base}/alerts/rules`, { rules: { [rule.id]: patch } })); dialog.close(); toast({ title: 'Alert rule saved', kind: 'ok' }); show(); } catch (err) { fail('Could not save')(err); }
    });
  }
  mount(root, h('div', { class: 'stack' },
    h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Alert rules'), h('span', { class: 'faint' }, 'Checked every minute')), h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Rule'), h('th', null, 'Severity'), h('th', null, 'State'), h('th', null, 'Thresholds'), control && h('th', null, ''))), h('tbody', null, ...r.rules.map(row))))),
    banner('info', 'Alerts appear in the dashboard and in the platform metrics. Email, SMS and chat notifications need a messaging channel, which arrives with the workflow actions in Phase 5.')));
}
