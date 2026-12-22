import { h, icon, badge, banner, pageHead, skeleton, emptyState, errorState, button, busy, field, selectField, openModal, confirmDialog, toast, tabs, mount } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { navigate } from '../lib/router.js';
import { formatDateTime, timeAgo, titleCase } from '../lib/format.js';
import { envBadge, kvList } from '../lib/integration-ui.js';
import { bangla, dayBars, meter, money, percent } from '../lib/voice-ui.js';
import { minutesLabel, outcomeBadge, outcomeLabel, ruleEditor, runBadge, wfBadge, SEVERITY_KIND } from '../lib/workflow-ui.js';
import { workflowBuilderPage } from './workflow-builder.js';
import { marketplaceView } from './marketplace.js';

const TABS = [['workflows', 'Workflows'], ['runs', 'Runs'], ['segments', 'Segments'], ['messages', 'Messages'], ['tickets', 'Tickets'], ['analytics', 'Analytics'], ['marketplace', 'Marketplace']];

/** Workflows: the list, the runs, customer segments, message templates, tickets and analytics. The builder lives on its own route. */
export async function workflowsPage(ctx, el, tab, id) {
  if (tab === 'edit' && id) return workflowBuilderPage(ctx, el, id);
  if (tab === 'run' && id) return runDetailPage(ctx, el, id);
  const active = ctx.active(); const base = `/businesses/${active.businessId}`; const tz = active.timezone;
  const canManage = ctx.can('workflows.manage'); const canPublish = ctx.can('workflows.publish');
  const state = { tab: TABS.some(([t]) => t === tab) ? tab : 'workflows', env: '' };
  const body = h('div', { class: 'stack' });
  const visibleTabs = TABS.filter(([t]) => (t === 'tickets' ? ctx.can('calls.read') : t === 'analytics' ? ctx.can('analytics.read') : true)).map(([t, label]) => ({ id: t, label }));
  const bar = tabs(visibleTabs, state.tab, (t) => { state.tab = t; history.replaceState(null, '', `#/workflows${t === 'workflows' ? '' : `/${t}`}`); show(); });
  mount(el, h('div', { class: 'stack' }, pageHead({ title: 'Workflows', description: 'Describe what should happen when something occurs in your business: wait, check a condition, call the customer in Bangla, listen for a key, transfer to an agent, update an order, open a ticket. Test everything in the sandbox first.', actions: canManage ? button({ label: 'New workflow', iconName: 'plus', kind: 'primary', onClick: () => newWorkflow() }) : null }), bar, body));
  const fail = (title) => (e) => toast({ title, body: e.message, kind: 'bad' });
  const view = { workflows: workflowsList, runs: runsList, segments: segmentsView, messages: messagesView, tickets: ticketsView, analytics: analyticsView, marketplace: () => marketplaceView({ ctx, base, tz, state }, body) };
  async function show() { mount(body, h('div', { class: 'card card-pad' }, skeleton(4))); try { await view[state.tab](); } catch (e) { mount(body, errorState(e, show)); } }
  const envSelect = (onChange) => selectField({ label: 'Environment', name: 'env', small: true, value: state.env, options: [{ value: '', label: 'Test and live' }, { value: 'test', label: 'Test' }, { value: 'live', label: 'Live' }], onChange: (v) => { state.env = v; onChange(); } }).el;

  // ---- workflows
  async function workflowsList() {
    const r = await api.get(`${base}/workflows${state.env ? `?environment=${state.env}` : ''}`);
    const rows = r.items;
    const head = h('div', { class: 'row-wrap' }, envSelect(workflowsList), h('div', { class: 'spacer' }), h('span', { class: 'faint' }, `${rows.length} workflow${rows.length === 1 ? '' : 's'}`));
    if (rows.length === 0) { mount(body, head, h('div', { class: 'card' }, emptyState({ iconName: 'flow', title: 'No workflows yet', text: 'Start from a template for a common use case such as order confirmation, payment reminders or appointment reminders, or build your own on the canvas.', action: canManage ? button({ label: 'Create a workflow', kind: 'primary', onClick: () => newWorkflow() }) : null }))); return; }
    mount(body, head, h('div', { class: 'wf-grid' }, ...rows.map((w) => h('section', { class: 'card wf-card', 'data-testid': `workflow-${w.name}` },
      h('div', { class: 'card-body stack-sm' },
        h('div', { class: 'row-wrap' }, h('a', { class: 'wf-name', href: `#/workflows/edit/${w.id}` }, w.name), envBadge(w.environment), wfBadge(w.status), w.publishedVersion ? badge(`v${w.publishedVersion}`, 'accent') : badge('Not published', 'plain'), w.hasUnpublishedChanges && w.publishedVersion > 0 && badge('Unpublished changes', 'warn')),
        h('p', { class: 'muted' }, w.description ?? ''),
        kvList([['Starts', w.trigger], ['Boxes', String(w.nodeCount)], ['Runs in progress', String(w.activeRuns)], w.nextRunAt ? ['Next scheduled run', formatDateTime(w.nextRunAt, tz)] : null, ['Last changed', timeAgo(w.updatedAt)]].filter(Boolean)),
        h('div', { class: 'row-wrap wf-actions' }, h('a', { class: 'btn btn-sm', href: `#/workflows/edit/${w.id}` }, canManage ? 'Open builder' : 'View'), canPublish && w.activeVersionId && w.status === 'active' && button({ label: 'Pause', size: 'sm', onClick: () => setStatus(w, 'pause') }), canPublish && w.activeVersionId && ['paused', 'draft'].includes(w.status) && button({ label: 'Activate', size: 'sm', kind: 'primary', onClick: () => setStatus(w, 'activate') }), canManage && w.status === 'active' && button({ label: 'Run for an order or contact', size: 'sm', onClick: () => startManual(w) }))))), ));
  }
  async function setStatus(w, action) {
    if (action === 'activate' && w.environment === 'live' && !(await confirmDialog({ title: 'Switch on a live workflow?', message: 'Real customers will be contacted when its trigger fires. Consent, quiet hours and contact limits still apply.', confirmLabel: 'Activate' }))) return;
    await api.post(`${base}/workflows/${w.id}/${action}`).then(() => { toast({ title: action === 'activate' ? 'Workflow is active' : 'Workflow paused' }); show(); }).catch(fail('Could not change the workflow'));
  }

  async function newWorkflow() {
    const templates = (await api.get(`${base}/workflow-templates`).catch(fail('Could not load templates')))?.items; if (!templates) return;
    const name = field({ label: 'Name', name: 'name', value: '', placeholder: 'For example: Order confirmation' });
    const envSel = selectField({ label: 'Environment', name: 'environment', value: 'test', options: [{ value: 'test', label: 'Test (sandbox, safe to try)' }, { value: 'live', label: 'Live (real customers)' }], hint: 'Build and test in the test environment, then promote the result to live.' });
    let chosen = null; const cards = new Map();
    const pick = (key) => { chosen = key; for (const [k, c] of cards) c.classList.toggle('selected', k === key); const t = templates.find((x) => x.key === key); if (!name.input.value || templates.some((x) => x.name === name.input.value)) name.input.value = t ? t.name : ''; };
    const card = (key, title, text, meta) => { const c = h('button', { class: 'tpl-card', type: 'button', onClick: () => pick(key) }, h('div', { class: 'tpl-title' }, title), h('div', { class: 'tpl-text' }, text), meta && h('div', { class: 'tpl-meta' }, meta)); cards.set(key, c); return c; };
    const dlg = openModal({ title: 'New workflow', description: 'Start from a template or from a blank canvas. A template is only a starting point: you can change every box.', wide: true,
      content: h('div', { class: 'stack' }, h('div', { class: 'grid grid-2' }, name.el, envSel.el),
        h('div', { class: 'tpl-grid' }, card(null, 'Blank workflow', 'Start with only a trigger and build your own path.', null), ...templates.map((t) => card(t.key, t.name, t.description, h('span', { class: 'row-wrap' }, badge(t.trigger, 'plain'), badge(`${t.nodeCount} boxes`, 'plain'), t.purpose === 'promotional' && badge('Promotional', 'warn'))))),
        h('div', { class: 'error', role: 'alert', id: 'new-wf-err' })),
      actions: [button({ label: 'Cancel', onClick: () => dlg.close() }), button({ label: 'Create', kind: 'primary', onClick: (e) => busy(e.currentTarget, async () => { try { const r = await api.post(`${base}/workflows`, { name: name.input.value.trim(), environment: envSel.select.value, ...(chosen ? { templateKey: chosen } : {}) }); dlg.close(); navigate(`/workflows/edit/${r.workflow.id}`); } catch (err) { const e2 = document.getElementById('new-wf-err'); if (e2) e2.textContent = err.details?.[0]?.message ? `${err.message}: ${err.details[0].message}` : err.message; } }) })] });
    pick(null);
  }

  // ---- runs
  async function runsList() {
    const wfs = (await api.get(`${base}/workflows`)).items;
    const filter = { workflowId: '', status: '' };
    const draw = async () => {
      const q = new URLSearchParams({ limit: '50', ...(state.env ? { environment: state.env } : {}), ...(filter.workflowId ? { workflowId: filter.workflowId } : {}), ...(filter.status ? { status: filter.status } : {}) });
      const r = await api.get(`${base}/workflow-runs?${q}`);
      mount(table, r.items.length === 0 ? h('div', { class: 'card' }, emptyState({ iconName: 'pulse', title: 'No runs yet', text: 'A run starts when a workflow\'s trigger fires. Send a test event to a test workflow, or start one by hand.' })) : h('div', { class: 'card table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ...['Started', 'Workflow', 'Status', 'Outcome', 'Steps', ''].map((t) => h('th', null, t)))),
        h('tbody', null, ...r.items.map((x) => h('tr', { class: 'clickable', onClick: () => navigate(`/workflows/run/${x.id}`) }, h('td', null, formatDateTime(x.startedAt, tz)), h('td', null, x.workflowName, ' ', h('span', { class: 'faint' }, `v${x.version}`), ' ', envBadge(x.environment)), h('td', null, runBadge(x.status), x.status === 'WAITING' && x.waitUntil && h('div', { class: 'faint' }, `until ${formatDateTime(x.waitUntil, tz)}`)), h('td', null, x.outcome ? outcomeBadge(x.outcome) : h('span', { class: 'faint' }, '-')), h('td', { class: 'num' }, x.stepCount), h('td', { class: 'right' }, icon('chevron', { size: 14 }))))))));
    };
    const table = h('div');
    mount(body, h('div', { class: 'row-wrap' }, envSelect(draw), selectField({ label: 'Workflow', name: 'wf', small: true, value: '', options: [{ value: '', label: 'All workflows' }, ...wfs.map((w) => ({ value: w.id, label: w.name }))], onChange: (v) => { filter.workflowId = v; draw(); } }).el, selectField({ label: 'Status', name: 'st', small: true, value: '', options: [{ value: '', label: 'Any status' }, ...['RUNNING', 'WAITING', 'COMPLETED', 'FAILED', 'CANCELLED'].map((s) => ({ value: s, label: titleCase(s.toLowerCase()) }))], onChange: (v) => { filter.status = v; draw(); } }).el, h('div', { class: 'spacer' }), canManage && button({ label: 'Run for an order or contact', iconName: 'play', onClick: () => startManual(null) })), table);
    await draw();
  }

  async function startManual(preset) {
    const wfs = (await api.get(`${base}/workflows?status=active`)).items;
    if (wfs.length === 0) { toast({ title: 'No active workflow', body: 'Activate a workflow first.', kind: 'info' }); return; }
    const wfSel = selectField({ label: 'Workflow', name: 'wf', value: preset?.id ?? wfs[0].id, options: wfs.map((w) => ({ value: w.id, label: `${w.name} (${w.environment})` })) });
    const mode = selectField({ label: 'Run it for', name: 'mode', value: 'order', options: [{ value: 'order', label: 'An order' }, { value: 'contact', label: 'A contact' }] });
    const orderNo = field({ label: 'Order number', name: 'order', placeholder: 'ORD-10001', hint: 'The number your website uses. It must exist in the same environment as the workflow.' });
    const cName = field({ label: 'Name', name: 'cname', placeholder: 'Customer name' }); const cPhone = field({ label: 'Phone number', name: 'cphone', placeholder: '+8801XXXXXXXXX' });
    const orderBox = h('div', { class: 'stack-sm' }, orderNo.el); const contactBox = h('div', { class: 'stack-sm' }, cName.el, cPhone.el); contactBox.hidden = true;
    mode.select.addEventListener('change', () => { orderBox.hidden = mode.select.value !== 'order'; contactBox.hidden = mode.select.value === 'order'; });
    const err = h('div', { class: 'error', role: 'alert' });
    const dlg = openModal({ title: 'Run a workflow by hand', description: 'The workflow\'s own rules still apply: consent, quiet hours, contact limits and the checks at each step.', content: h('div', { class: 'stack' }, wfSel.el, mode.el, orderBox, contactBox, err),
      actions: [button({ label: 'Cancel', onClick: () => dlg.close() }), button({ label: 'Start the run', kind: 'primary', onClick: (e) => busy(e.currentTarget, async () => {
        err.textContent = '';
        try {
          const w = wfs.find((x) => x.id === wfSel.select.value); let payload;
          if (mode.select.value === 'order') {
            const found = await api.get(`${base}/orders?environment=${w.environment}&search=${encodeURIComponent(orderNo.input.value.trim())}&limit=5`);
            const order = found.items.find((o) => o.externalOrderId === orderNo.input.value.trim());
            if (!order) { err.textContent = `No order ${orderNo.input.value.trim()} in the ${w.environment} environment.`; return; }
            payload = { orderId: order.id };
          } else payload = { contact: { name: cName.input.value.trim(), phone: cPhone.input.value.trim() } };
          const r = await api.post(`${base}/workflows/${w.id}/runs`, payload); dlg.close(); toast({ title: 'Run started' }); navigate(`/workflows/run/${r.run.id}`);
        } catch (e2) { err.textContent = e2.message; }
      }) })] });
  }

  // ---- segments
  async function segmentsView() {
    const catalog = await api.get(`${base}/workflow-catalog`);
    const r = await api.get(`${base}/workflow-segments`);
    const fields = catalog.conditionFields.filter((f) => catalog.segmentFields.includes(f.id));
    const edit = (seg) => {
      const name = field({ label: 'Name', name: 'sname', value: seg?.name ?? '' }); const desc = field({ label: 'Description', name: 'sdesc', value: seg?.description ?? '', required: false });
      let rule = seg?.rule ?? { all: [{ field: 'customer.language', op: 'eq', value: 'bn' }] };
      const preview = h('div', { class: 'faint' }); const err = h('div', { class: 'error', role: 'alert' });
      const editor = ruleEditor({ rule, catalog, fields, onChange: (r2) => { rule = r2; } });
      const dlg = openModal({ title: seg ? 'Edit segment' : 'New segment', description: 'A segment is a saved group of customers, found by what is known about them. Use it in a condition or to choose who a schedule runs for.', wide: true, content: h('div', { class: 'stack' }, name.el, desc.el, h('div', { class: 'field' }, h('label', null, 'Customers who match'), editor), preview, err),
        actions: [button({ label: 'Cancel', onClick: () => dlg.close() }), button({ label: 'How many match?', onClick: async (e) => busy(e.currentTarget, async () => { try { const p = await api.post(`${base}/workflow-segments/preview`, { rule }); mount(preview, `${p.total} customer${p.total === 1 ? '' : 's'} match today${p.examples.length ? `, for example ${p.examples.map((x) => x.name).join(', ')}` : ''}.`); err.textContent = ''; } catch (e2) { err.textContent = e2.details?.[0]?.message ?? e2.message; } }) }), button({ label: 'Save', kind: 'primary', onClick: (e) => busy(e.currentTarget, async () => { try { const payload = { name: name.input.value.trim(), description: desc.input.value.trim() || undefined, rule }; if (seg) await api.patch(`${base}/workflow-segments/${seg.id}`, payload); else await api.post(`${base}/workflow-segments`, payload); dlg.close(); toast({ title: 'Segment saved' }); show(); } catch (e2) { err.textContent = e2.details?.[0]?.message ?? e2.message; } }) })] });
    };
    mount(body, h('div', { class: 'row-wrap' }, h('p', { class: 'muted grow' }, 'Segments group customers by language, consent, order history or how an earlier call ended.'), canManage && button({ label: 'New segment', iconName: 'plus', onClick: () => edit(null) })),
      r.items.length === 0 ? h('div', { class: 'card' }, emptyState({ iconName: 'contacts', title: 'No segments yet', text: 'Create one to run a schedule for a group of customers or to branch a workflow on who the customer is.' })) : h('div', { class: 'card table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ...['Segment', 'Rule', ''].map((t) => h('th', null, t)))), h('tbody', null, ...r.items.map((s) => h('tr', null, h('td', null, h('b', null, s.name), s.description && h('div', { class: 'faint' }, s.description)), h('td', null, s.summary), h('td', { class: 'right' }, canManage && h('div', { class: 'row-wrap' }, button({ label: 'Edit', size: 'sm', onClick: () => edit(s) }), button({ label: 'Delete', size: 'sm', kind: 'danger', onClick: async () => { if (await confirmDialog({ title: `Delete "${s.name}"?`, message: 'Workflows that use it must be changed first.', confirmLabel: 'Delete', danger: true })) api.del(`${base}/workflow-segments/${s.id}`).then(() => { toast({ title: 'Segment deleted' }); show(); }).catch(fail('Could not delete')); } })))))))));
  }

  // ---- messages
  async function messagesView() {
    const [templates, log] = await Promise.all([api.get(`${base}/message-templates`), api.get(`${base}/messages?limit=30`)]);
    const edit = (t) => {
      const name = field({ label: 'Name', name: 'tname', value: t?.name ?? '' });
      const channel = selectField({ label: 'Channel', name: 'tchan', value: t?.channel ?? 'sms', options: [{ value: 'sms', label: 'SMS' }, { value: 'whatsapp', label: 'WhatsApp' }] });
      const area = h('textarea', { class: 'textarea bangla', rows: 5, maxlength: 480 }, t?.body ?? '');
      const err = h('div', { class: 'error', role: 'alert' });
      const dlg = openModal({ title: t ? 'Edit message template' : 'New message template', description: 'Changing the wording of an approved template sends it back to draft. Only approved templates can be sent.', content: h('div', { class: 'stack' }, h('div', { class: 'grid grid-2' }, name.el, t ? h('div') : channel.el), h('div', { class: 'field' }, h('label', null, 'Message (Bangla)'), area, h('div', { class: 'hint' }, 'Variables: {customer_name}, {order_number}, {total_amount}, {item_summary}, {due_amount}, {due_date}, {appointment_time}, {reference}, {business_name}')), err),
        actions: [button({ label: 'Cancel', onClick: () => dlg.close() }), button({ label: 'Save', kind: 'primary', onClick: (e) => busy(e.currentTarget, async () => { try { if (t) await api.patch(`${base}/message-templates/${t.id}`, { name: name.input.value.trim(), body: area.value }); else await api.post(`${base}/message-templates`, { name: name.input.value.trim(), channel: channel.select.value, body: area.value }); dlg.close(); toast({ title: 'Template saved' }); show(); } catch (e2) { err.textContent = e2.details?.[0]?.message ?? e2.message; } }) })] });
    };
    const act = (t, action, label) => button({ label, size: 'sm', onClick: () => api.post(`${base}/message-templates/${t.id}/${action}`).then(() => { toast({ title: `Template ${action === 'approve' ? 'approved' : 'retired'}` }); show(); }).catch(fail('Could not change the template')) });
    const kind = { draft: 'plain', approved: 'ok', retired: 'warn' };
    mount(body, banner('info', 'SMS and WhatsApp go through the sandbox in the test environment. Live sending needs a connected messaging provider; until then live messages are blocked and say so, instead of pretending to be sent.'),
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Templates'), canManage && button({ label: 'New template', iconName: 'plus', onClick: () => edit(null) })), templates.items.length === 0 ? emptyState({ iconName: 'inbox', title: 'No templates yet', text: 'Write the message once, get it approved, and use it in a workflow.' }) : h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ...['Name', 'Channel', 'Message', 'Status', ''].map((x) => h('th', null, x)))), h('tbody', null, ...templates.items.map((t) => h('tr', null, h('td', null, h('b', null, t.name)), h('td', null, t.channel.toUpperCase()), h('td', { class: 'bangla' }, t.body), h('td', null, badge(titleCase(t.status), kind[t.status])), h('td', { class: 'right' }, h('div', { class: 'row-wrap' }, canManage && t.status !== 'retired' && button({ label: 'Edit', size: 'sm', onClick: () => edit(t) }), canPublish && t.status === 'draft' && act(t, 'approve', 'Approve'), canPublish && t.status !== 'retired' && act(t, 'retire', 'Retire'))))))))),
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Recent messages')), log.items.length === 0 ? emptyState({ iconName: 'inbox', title: 'Nothing sent yet', text: 'Messages sent by workflows appear here with the reason when one is blocked.' }) : h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ...['When', 'Channel', 'To', 'Result', 'Reason'].map((x) => h('th', null, x)))), h('tbody', null, ...log.items.map((m) => h('tr', null, h('td', null, formatDateTime(m.createdAt, tz)), h('td', null, m.channel.toUpperCase(), ' ', envBadge(m.environment)), h('td', null, m.phone ?? 'Erased'), h('td', null, badge(titleCase(m.status), m.status === 'sent' ? 'ok' : m.status === 'failed' ? 'bad' : 'warn')), h('td', null, m.reason ? titleCase(m.reason) : ''))))))));
  }

  // ---- tickets
  async function ticketsView() {
    const f = { status: 'open' };
    const draw = async () => {
      const r = await api.get(`${base}/tickets?limit=50${f.status ? `&status=${f.status}` : ''}${state.env ? `&environment=${state.env}` : ''}`);
      const pr = { low: 'plain', normal: 'info', high: 'warn', urgent: 'bad' };
      mount(list, r.items.length === 0 ? h('div', { class: 'card' }, emptyState({ iconName: 'check', title: 'No tickets here', text: 'Workflows open tickets when a customer needs help, with the order and customer attached.' })) : h('div', { class: 'card table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ...['Opened', 'Ticket', 'Order', 'Priority', 'Status', ''].map((x) => h('th', null, x)))), h('tbody', null, ...r.items.map((t) => h('tr', null, h('td', null, formatDateTime(t.createdAt, tz)), h('td', null, h('b', null, t.title), t.description && h('div', { class: 'faint' }, t.description)), h('td', null, t.externalOrderId ?? '-'), h('td', null, badge(titleCase(t.priority), pr[t.priority])), h('td', null, badge(titleCase(t.status), t.status === 'open' ? 'warn' : t.status === 'in_progress' ? 'info' : 'ok')), h('td', { class: 'right' }, ctx.can('calls.manage') && h('div', { class: 'row-wrap' }, button({ label: 'Details', size: 'sm', onClick: () => detail(t) }), t.status === 'open' && button({ label: 'Start', size: 'sm', onClick: () => move(t, 'in_progress') }), ['open', 'in_progress'].includes(t.status) && button({ label: 'Resolve', size: 'sm', kind: 'primary', onClick: () => resolve(t) })))))))));
    };
    const move = (t, status, resolution) => api.patch(`${base}/tickets/${t.id}`, { status, ...(resolution ? { resolution } : {}) }).then(() => { toast({ title: 'Ticket updated' }); draw(); }).catch(fail('Could not update the ticket'));
    const resolve = (t) => { const note = field({ label: 'What was done', name: 'res', required: false }); const dlg = openModal({ title: 'Resolve ticket', content: note.el, actions: [button({ label: 'Cancel', onClick: () => dlg.close() }), button({ label: 'Resolve', kind: 'primary', onClick: async () => { dlg.close(); await move(t, 'resolved', note.input.value.trim() || undefined); } })] }); };
    const detail = async (t) => { try { const d = await api.get(`${base}/tickets/${t.id}`); openModal({ title: d.ticket.title, description: 'Looking at a customer is recorded in the audit log.', content: kvList([['Customer', d.customer ? `${d.customer.name} (${d.customer.phone})` : 'Erased or not recorded'], ['Order', d.ticket.externalOrderId ?? '-'], ['Priority', titleCase(d.ticket.priority)], ['Status', titleCase(d.ticket.status)], ['Details', d.ticket.description ?? '-'], ['Resolution', d.ticket.resolution ?? '-']]), actions: [] }); } catch (e) { fail('Could not open the ticket')(e); } };
    const list = h('div');
    mount(body, h('div', { class: 'row-wrap' }, selectField({ label: 'Status', name: 'ts', small: true, value: f.status, options: [{ value: '', label: 'Any status' }, ...['open', 'in_progress', 'resolved', 'closed'].map((s) => ({ value: s, label: titleCase(s) }))], onChange: (v) => { f.status = v; draw(); } }).el, envSelect(draw)), list);
    await draw();
  }

  // ---- analytics
  async function analyticsView() {
    const f = { days: '30' };
    const draw = async () => {
      const r = await api.get(`${base}/workflow-analytics?days=${f.days}${state.env ? `&environment=${state.env}` : ''}`);
      const tile = (label, value, note) => h('div', { class: 'card tile' }, h('div', { class: 'label' }, label), h('div', { class: 'value num' }, value), note && h('div', { class: 'note' }, note));
      const t = r.totals;
      mount(out, h('div', { class: 'grid grid-4' }, tile('Runs started', t.started, `${t.running} still going`), tile('Completed', t.completed, t.completionRate === null ? 'No run has ended yet' : `${percent(t.completionRate)} of runs that ended`), tile('Failed or cancelled', t.failed + t.cancelled, `${t.failed} failed, ${t.cancelled} cancelled`), tile('Calls and cost', t.callsPlaced, `Estimated cost ${money(t.costMinor, 'BDT')}`)),
        h('section', { class: 'card card-pad stack' }, h('h3', null, 'Runs per day'), dayBars(r.daily.map((d) => ({ label: d.date.slice(5), value: d.started })), 'Runs started per day'), h('div', { class: 'faint' }, `Completed per day: ${r.daily.map((d) => d.completed).join(', ')}`)),
        r.workflows.length === 0 ? h('div', { class: 'card' }, emptyState({ iconName: 'chart', title: 'Nothing to compare yet', text: 'Numbers appear here once workflows have run.' })) : h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Workflows side by side')), h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ...['Workflow', 'Runs', 'Completed', 'Most common outcome', 'Answer rate', 'Typical time', 'Cost per completed run'].map((x) => h('th', null, x)))),
          h('tbody', null, ...r.workflows.map((w) => h('tr', { class: 'clickable', onClick: () => detail(w) }, h('td', null, h('b', null, w.name), ' ', envBadge(w.environment)), h('td', { class: 'num' }, w.started), h('td', null, w.completionRate === null ? '-' : percent(w.completionRate)), h('td', null, w.topOutcome ? h('span', { class: 'row' }, outcomeBadge(w.topOutcome.outcome), h('span', { class: 'faint' }, percent(w.topOutcome.share))) : '-'), h('td', null, w.calls.answerRate === null ? '-' : percent(w.calls.answerRate)), h('td', null, w.minutes ? minutesLabel(Math.round(w.minutes.median)) : '-'), h('td', null, w.calls.costPerCompletedMinor === null ? '-' : money(w.calls.costPerCompletedMinor, 'BDT')))))))));
    };
    const detail = async (w) => {
      const a = await api.get(`${base}/workflows/${w.id}/analytics?days=${f.days}`).catch(fail('Could not load the workflow numbers')); if (!a) return;
      const max = Math.max(1, ...a.funnel.map((x) => x.reached));
      openModal({ title: w.name, description: `Last ${a.windowDays} days. The funnel shows how many runs reached each box.`, wide: true, actions: [button({ label: 'Open the builder', onClick: () => navigate(`/workflows/edit/${w.id}`) })],
        content: h('div', { class: 'stack' }, h('div', { class: 'funnel' }, ...a.funnel.filter((x) => x.reached > 0 || ['trigger', 'place_call'].includes(x.type)).map((x) => h('div', { class: 'funnel-row' }, h('div', { class: 'fl' }, x.label), h('div', { class: 'rate-bar' }, meter(x.reached / max, 'ok')), h('div', { class: 'fv num' }, x.reached), h('div', { class: 'fx faint' }, Object.entries(x.exits).map(([k, n]) => `${titleCase(k)} ${n}`).join(', '))))),
          a.byVersion.length > 1 && h('div', null, h('h4', null, 'By version'), h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ...['Version', 'Runs', 'Completed', 'Failed', 'Outcomes'].map((x) => h('th', null, x)))), h('tbody', null, ...a.byVersion.map((v) => h('tr', null, h('td', null, `v${v.version}`), h('td', { class: 'num' }, v.started), h('td', { class: 'num' }, v.completed), h('td', { class: 'num' }, v.failed), h('td', null, Object.entries(v.outcomes).map(([o, n]) => `${outcomeLabel(o)} ${n}`).join(', ')))))))),
          a.failures.length > 0 && h('div', null, h('h4', null, 'Recent failures'), h('ul', { class: 'issue-list' }, ...a.failures.map((x) => h('li', { class: 'issue error' }, h('a', { href: `#/workflows/run/${x.id}` }, `${formatDateTime(x.startedAt, tz)}: ${x.error} at ${x.node ?? 'start'}`)))))) });
    };
    const out = h('div', { class: 'stack' });
    mount(body, h('div', { class: 'row-wrap' }, envSelect(draw), selectField({ label: 'Period', name: 'days', small: true, value: f.days, options: [{ value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }], onChange: (v) => { f.days = v; draw(); } }).el), out);
    await draw();
  }

  await show();
}

// ---- one run, step by step
async function runDetailPage(ctx, el, runId) {
  const active = ctx.active(); const base = `/businesses/${active.businessId}`; const tz = active.timezone;
  mount(el, h('div', { class: 'card card-pad' }, skeleton(4)));
  try {
    const r = await api.get(`${base}/workflow-runs/${runId}`);
    const run = r.run; const nodes = new Map(r.definition.nodes.map((n) => [n.id, n]));
    const live = ['RUNNING', 'WAITING'].includes(run.status);
    mount(el, h('div', { class: 'stack' },
      pageHead({ title: `${run.workflowName}`, description: 'Every box this run went through, in order, with the exit it took. The run used the version it started on, even if the workflow has changed since.', actions: h('div', { class: 'row-wrap' }, h('a', { class: 'btn', href: '#/workflows/runs' }, 'All runs'), ctx.can('workflows.manage') && live && button({ label: 'Stop this run', kind: 'danger', onClick: async () => { if (await confirmDialog({ title: 'Stop this run?', message: 'A call that has not been answered yet is cancelled. Nothing already done is undone.', confirmLabel: 'Stop the run', danger: true })) api.post(`${base}/workflow-runs/${run.id}/cancel`).then(() => { toast({ title: 'Run stopped' }); runDetailPage(ctx, el, runId); }).catch((e) => toast({ title: 'Could not stop the run', body: e.message, kind: 'bad' })); } })) }),
      h('div', { class: 'grid grid-4' }, ...[['Status', runBadge(run.status)], ['Outcome', run.outcome ? outcomeBadge(run.outcome) : 'Not finished'], ['Started', formatDateTime(run.startedAt, tz)], ['Version', `v${run.version} (${run.environment})`]].map(([l, v]) => h('div', { class: 'card tile' }, h('div', { class: 'label' }, l), h('div', { class: 'value sm' }, v)))),
      run.error && banner('bad', h('strong', null, 'The run stopped: '), `${run.error}. See the last step for the reason.`),
      run.status === 'WAITING' && run.waitUntil && banner('info', `Waiting until ${formatDateTime(run.waitUntil, tz)}.`),
      r.order && h('p', { class: 'muted' }, `For order ${r.order.externalId} (${titleCase(r.order.status.toLowerCase())}).`),
      h('section', { class: 'card card-pad stack' }, h('h3', null, 'Steps'), r.steps.length === 0 ? h('p', { class: 'faint' }, 'No step has run yet.') : h('ol', { class: 'timeline' }, ...r.steps.map((s) => {
        const n = nodes.get(s.nodeId); const detail = s.detail ?? {};
        const note = detail.error ? `Failed: ${detail.message ?? detail.error}` : detail.until ? `Waits until ${formatDateTime(detail.until, tz)}` : detail.reason ? `Reason: ${titleCase(detail.reason)}` : detail.outcome ? `Outcome: ${titleCase(detail.outcome)}` : detail.values ? Object.entries(detail.values).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(', ') : detail.key ? `Key ${detail.key}` : detail.cancelled ? `Cancelled: ${titleCase(detail.reason)}` : '';
        return h('li', { class: `tl-item tl-step tl-${s.status}` }, h('span', { class: 'tl-ic' }, icon(s.status === 'failed' ? 'alert' : s.status === 'waiting' ? 'clock' : 'check', { size: 13 })), h('span', { class: 'tl-time' }, formatDateTime(s.occurredAt, tz)), h('span', { class: 'tl-text' }, h('b', null, n?.label ?? s.nodeId), ' ', h('span', { class: 'faint' }, `${titleCase(s.nodeType)}${s.status === 'waiting' ? ', waiting' : s.status === 'resumed' ? ', continued' : ''}`), s.handle && ' ', s.handle && badge(titleCase(s.handle), 'plain'), note && h('div', { class: 'faint' }, note)));
      })))));
  } catch (e) { mount(el, errorState(e, () => runDetailPage(ctx, el, runId))); }
}
void bangla; void SEVERITY_KIND;
