import { h, mount, banner, badge, button, busy, confirmDialog, emptyState, field, openModal, selectField, toast } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { money, percent, seconds } from '../lib/voice-ui.js';
import { SEVERITY_KIND, INCIDENT_STATUS_KIND } from '../lib/ops-ui.js';
import { sectionHead, table, td, tile } from '../lib/insights-ui.js';
import { timeAgo } from '../lib/format.js';

const fail = (title) => (e) => toast({ title, body: e.details?.length ? e.details.map((d) => d.message).join(' ') : e.message, kind: 'bad' });
const cap = (s) => `${s[0].toUpperCase()}${s.slice(1)}`;
const FORMAT = {
  provider_failure_rate: percent, submit_refusal_rate: percent, answer_rate: percent, confirmation_rate: percent,
  cost_per_answered_call: (x) => money(x), cost_per_minute: (x) => money(x), spend_in_window: (x) => money(x), average_call_seconds: (x) => seconds(Math.round(x)),
};

/** Unusual call failure, answer, cost and spend readings, compared with the same six hours on each of the last 14 days. */
export async function anomaliesView({ ctx, base, state }, root) {
  const canManage = ctx.can('insights.manage');
  const filter = state.anomalyStatus ?? '';
  const refresh = () => anomaliesView({ ctx, base, state }, root);
  const r = await api.get(`${base}/insights/anomalies?environment=${state.env}${filter ? `&status=${filter}` : ''}`);
  const act = (a, verb, label) => button({ label, size: 'sm', kind: verb === 'resolve' ? 'ghost' : 'default', onClick: async (ev) => { try { await busy(ev.currentTarget, () => api.post(`${base}/insights/anomalies/${a.id}/${verb}`, {})); toast({ title: verb === 'resolve' ? 'Closed' : 'Acknowledged' }); refresh(); } catch (x) { fail('Could not update')(x); } } });
  const pick = selectField({ label: 'Show', name: 'status', small: true, value: filter, options: [{ value: '', label: 'All' }, { value: 'open', label: 'Open' }, { value: 'acknowledged', label: 'Acknowledged' }, { value: 'resolved', label: 'Closed' }], onChange: (v) => { state.anomalyStatus = v; refresh(); } });
  const scan = canManage && button({ label: 'Scan now', kind: 'primary', size: 'sm', onClick: async (ev) => { try { const res = await busy(ev.currentTarget, () => api.post(`${base}/insights/anomalies/scan`, { environment: state.env })); toast({ title: `Scan finished: ${res.opened.length} new, ${res.closed.length} closed` }); refresh(); } catch (x) { fail('Scan failed')(x); } } });
  mount(root, h('div', { class: 'stack' },
    h('div', { class: 'grid grid-3' }, tile('Open', r.counts.open, 'Need a look', r.counts.open ? 'bad' : undefined), tile('Acknowledged', r.counts.acknowledged, 'Someone is looking'), tile('Closed', r.counts.resolved)),
    h('section', { class: 'card card-pad stack' }, sectionHead('Unusual readings', pick.el, scan || null),
      r.items.length === 0 ? emptyState({ iconName: 'check', title: filter ? 'Nothing with this status' : 'Nothing unusual', text: 'Failure, answer, cost and spend readings are checked every ten minutes. Anything well outside the usual range for this time of day appears here and in the notice bell.' })
        : table(['Reading', 'Where', 'Level', 'Status', { label: 'Now', num: true }, { label: 'Usual', num: true }, { label: 'Calls', num: true }, 'Seen', ''],
          r.items.map((a) => { const f = FORMAT[a.metric] ?? String; return h('tr', null, td(a.metricLabel), td(a.scopeLabel), h('td', null, badge(cap(a.severity), SEVERITY_KIND[a.severity])), h('td', null, badge(a.status === 'resolved' ? 'Closed' : cap(a.status), INCIDENT_STATUS_KIND[a.status])), td(f(a.measure.observed), true), td(f(a.measure.expected), true), td(a.sampleSize || '-', true), td(`${timeAgo(a.firstDetectedAt)}${a.detections > 1 ? `, seen ${a.detections} times` : ''}`), h('td', { class: 'cell-actions' }, canManage && a.status === 'open' ? act(a, 'acknowledge', 'Acknowledge') : null, canManage && a.status !== 'resolved' ? act(a, 'resolve', 'Close') : null)); }))),
    banner('info', 'Each reading is compared with the same six hours on each of the last 14 days, so a busy morning is judged against earlier busy mornings. Too few calls or too little history never raises an alarm. A reading closes by itself after two clean scans. Change how sensitive this is in Setup.')));
}

/** Sensitivity, minimum data, and the product groups used to cut results by category. */
export async function setupView({ ctx, base, state }, root) {
  const canManage = ctx.can('insights.manage');
  const refresh = () => setupView({ ctx, base, state }, root);
  const [s, g] = await Promise.all([api.get(`${base}/insights/settings`), api.get(`${base}/insights/product-groups`)]);
  const cfg = s.settings;
  const sens = selectField({ label: 'Anomaly sensitivity', name: 'sensitivity', value: cfg.sensitivity, hint: 'High notices smaller changes and may raise more notices.', options: s.levels.map((l) => ({ value: l, label: { low: 'Low: only large changes', normal: 'Normal', high: 'High: smaller changes too' }[l] })) });
  const scanOn = h('input', { type: 'checkbox', id: 'scan-on', checked: cfg.anomalyScanEnabled ? true : undefined }); const notifyOn = h('input', { type: 'checkbox', id: 'notify-on', checked: cfg.notifyOnAnomaly ? true : undefined });
  const minTime = field({ label: 'Attempts an hour needs before it is judged', name: 'minTime', type: 'number', value: String(cfg.minSampleBestTime), inputmode: 'numeric', hint: 'Between 10 and 500. A higher number gives firmer advice and takes longer to appear.' });
  const minRetry = field({ label: 'Retries a wait needs before it is compared', name: 'minRetry', type: 'number', value: String(cfg.minSampleRetryGap), inputmode: 'numeric', hint: 'Between 5 and 200.' });
  const save = async (ev) => { try { await busy(ev.currentTarget, () => api.put(`${base}/insights/settings`, { sensitivity: sens.select.value, anomalyScanEnabled: scanOn.checked, notifyOnAnomaly: notifyOn.checked, minSampleBestTime: Number(minTime.input.value), minSampleRetryGap: Number(minRetry.input.value) })); toast({ title: 'Settings saved' }); refresh(); } catch (x) { fail('Could not save')(x); } };

  const ruleText = (r) => `${r.field === 'sku' ? 'SKU' : 'Name'} ${{ starts_with: 'starts with', contains: 'contains', equals: 'is' }[r.op]} "${r.value}"`;
  function editor(group) {
    const name = field({ label: 'Group name', name: 'gname', value: group?.name ?? '', maxlength: 80, placeholder: 'Shirts' });
    const list = h('div', { class: 'stack-sm' }); const rows = [];
    const addRow = (rule = { field: 'sku', op: 'starts_with', value: '' }) => {
      const f = selectField({ label: 'Field', name: 'rf', small: true, value: rule.field, options: g.fields.map((x) => ({ value: x, label: x === 'sku' ? 'SKU' : 'Name' })) });
      const o = selectField({ label: 'Match', name: 'ro', small: true, value: rule.op, options: g.ops.map((x) => ({ value: x, label: { starts_with: 'starts with', contains: 'contains', equals: 'is exactly' }[x] })) });
      const v = h('input', { class: 'input', 'aria-label': 'Value', maxlength: '80', value: rule.value, placeholder: 'SH-' });
      const row = h('div', { class: 'row-wrap' }, f.el, o.el, v, button({ label: 'Remove', kind: 'ghost', size: 'sm', onClick: () => { rows.splice(rows.indexOf(item), 1); row.remove(); } }));
      const item = { f, o, v }; rows.push(item); list.append(row);
    };
    (group?.rules ?? [{ field: 'sku', op: 'starts_with', value: '' }]).forEach(addRow);
    const dlg = openModal({ title: group ? 'Edit product group' : 'New product group', description: 'An order belongs to the group when any item matches any rule. Case does not matter.', wide: true,
      content: h('div', { class: 'stack' }, name.el, list, button({ label: 'Add a rule', size: 'sm', onClick: () => { if (rows.length < g.limits.maxRules) addRow(); } })),
      actions: [button({ label: 'Cancel', onClick: () => dlg.close() }), button({ label: 'Save', kind: 'primary', onClick: async (ev) => {
        const body = { name: name.input.value.trim(), rules: rows.map((x) => ({ field: x.f.select.value, op: x.o.select.value, value: x.v.value.trim() })).filter((r) => r.value) };
        try { await busy(ev.currentTarget, () => (group ? api.patch(`${base}/insights/product-groups/${group.id}`, body) : api.post(`${base}/insights/product-groups`, body))); dlg.close(); toast({ title: 'Product group saved' }); refresh(); } catch (x) { fail('Could not save')(x); } } })] });
  }
  mount(root, h('div', { class: 'stack' },
    h('section', { class: 'card card-pad stack' }, h('h3', null, 'Insight settings'),
      h('div', { class: 'grid grid-3' }, sens.el, minTime.el, minRetry.el),
      h('label', { class: 'row-wrap', for: 'scan-on' }, scanOn, h('span', null, 'Check for unusual readings every ten minutes')),
      h('label', { class: 'row-wrap', for: 'notify-on' }, notifyOn, h('span', null, 'Send a notice to owners, admins and supervisors when something unusual starts')),
      canManage ? h('div', { class: 'row-wrap' }, button({ label: 'Save settings', kind: 'primary', onClick: save })) : h('p', { class: 'faint' }, 'You can view these settings. Changing them needs the insights permission.')),
    h('section', { class: 'card card-pad stack' }, sectionHead('Product groups', canManage && g.items.length < g.limits.maxGroups ? button({ label: 'New group', kind: 'primary', size: 'sm', iconName: 'plus', onClick: () => editor(null) }) : null),
      h('p', { class: 'muted' }, 'Orders carry items but no category, so you decide what counts as a group, for example every SKU that starts with SH- is Shirts. Groups are used by the Products view.'),
      g.items.length ? table(['Group', 'Rules', ''], g.items.map((x) => h('tr', null, td(x.name), td(x.rules.map(ruleText).join('; ')), h('td', { class: 'cell-actions' }, canManage && button({ label: 'Edit', size: 'sm', onClick: () => editor(x) }), canManage && button({ label: 'Remove', size: 'sm', kind: 'ghost', onClick: async () => { if (!(await confirmDialog({ title: `Remove "${x.name}"?`, message: 'Past calls are not changed. The group simply stops appearing in the Products view.', confirmLabel: 'Remove', danger: true }))) return; try { await api.del(`${base}/insights/product-groups/${x.id}`); refresh(); } catch (e) { fail('Could not remove')(e); } } }))))) : h('p', { class: 'muted' }, 'No groups yet.'))));
}
