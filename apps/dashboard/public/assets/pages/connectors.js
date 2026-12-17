import { h, icon, badge, banner, button, busy, field, selectField, openModal, confirmDialog, toast, tabs, mount, skeleton, emptyState, copyText } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { formatDateTime, timeAgo } from '../lib/format.js';
import { DELIVERY_STATUS_KIND, checkbox, envBadge, jsonBlock, kvList, loadMoreRow, showSecretOnce, statusBadge } from '../lib/integration-ui.js';

// Connectors (Phase 8, part 2; plan 4.2 and 4.5): CRM, ERP, payment, courier, store and team chat systems. Each connector has an inbound address that
// turns requests into standard events through mapping rules, and optional outbound rules that send chosen events to the other system.

const REQUEST_KIND = { processed: 'ok', duplicate: 'info', ignored: 'plain', invalid: 'warn', failed: 'bad', rejected: 'bad' };
const REQUEST_HELP = {
  processed: 'Mapped and accepted as an event', duplicate: 'Already received before; nothing was repeated', ignored: 'No rule matched, or the request was not JSON',
  invalid: 'The rules could not build a valid event from it', failed: 'The event was refused (for example the order is not known yet)', rejected: 'Failed the signature or secret check',
};
const CATEGORY_LABEL = { crm: 'CRM', erp: 'ERP', payment: 'Payment', shipping: 'Shipping and courier', ecommerce: 'Store or website', chat: 'Team chat', other: 'Other system' };
const DIRECTION_LABEL = { both: 'Receives and sends', inbound: 'Receives only', outbound: 'Sends only' };
const AUTH_LABEL = { hmac_sha256: 'HMAC SHA-256 of the body in a header', platform_signature: 'Signed with timestamp (replay protection)', shared_header: 'Shared secret in a header', bearer: 'Bearer token' };
const OUT_AUTH = [{ value: 'none', label: 'No login' }, { value: 'bearer', label: 'Bearer token' }, { value: 'header', label: 'A header of my choice' }, { value: 'basic', label: 'Username and password' }];
const parseJson = (text, what) => { try { return JSON.parse(text || '{}'); } catch { throw new Error(`${what} is not valid JSON`); } };
const slug = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^[^a-z]+/, '').slice(0, 40) || 'rule';
const conditionText = (w) => (!w ? 'Every request' : `${w.source === 'header' ? 'Header' : 'Field'} ${w.key} ${w.equals !== undefined ? `is ${w.equals}` : w.in ? `is one of ${w.in.join(', ')}` : w.contains !== undefined ? `contains ${w.contains}` : w.exists ? 'is present' : 'is missing'}`);
const kv = (pairs) => kvList(pairs.filter(Boolean)); // kvList reads each pair, so a skipped row must be removed first
const problems = (e) => (e.details?.length ? e.details.map((d) => `${d.path}: ${d.message}`).join('\n') : e.message);

/** The Connectors tab of the Integrations page. */
export async function connectorsTab(ctx, box, { base, tz, env }) {
  const canManage = ctx.can('connectors.manage');
  const view = { id: null, tab: 'inbound' };
  const fail = (title) => (e) => toast({ title, body: e.details?.length ? e.details.map((d) => d.message).join(' ') : e.message, kind: 'bad' });
  const envQ = (prefix = '?') => (env ? `${prefix}environment=${env}` : '');
  let catalog = null;
  const getCatalog = async () => { catalog ??= await api.get(`${base}/connector-catalog`); return catalog; };

  // ------------------------------------------------------------------ list
  async function list() {
    mount(box, h('div', { class: 'card card-pad' }, skeleton(4)));
    const [r] = await Promise.all([api.get(`${base}/connectors${envQ()}`), getCatalog()]);
    const st = r.stats;
    const tile = (label, value, note) => h('div', { class: 'card tile' }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, String(value)), h('div', { class: 'note' }, note));
    const attention = (st.requests.invalid ?? 0) + (st.requests.failed ?? 0) + (st.requests.rejected ?? 0) + (st.deliveries.dead ?? 0);
    const cards = r.items.map((c) => h('div', { class: 'card card-pad connector-card', 'data-testid': 'connector-card' },
      h('div', { class: 'row-wrap spread' }, h('div', { class: 'stack-sm' }, h('strong', null, c.name), h('div', { class: 'faint' }, CATEGORY_LABEL[c.category] ?? c.category)), h('div', { class: 'row-wrap' }, envBadge(c.environment), badge(c.status === 'active' ? 'Active' : 'Paused', c.status === 'active' ? 'ok' : 'warn'))),
      h('p', { class: 'muted' }, DIRECTION_LABEL[c.direction]),
      h('div', { class: 'connector-stats' },
        h('div', null, h('div', { class: 'num-lg' }, String(c.activity.received)), h('div', { class: 'faint' }, 'Received')),
        h('div', null, h('div', { class: 'num-lg' }, String(c.activity.sent)), h('div', { class: 'faint' }, 'Sent')),
        h('div', null, h('div', { class: `num-lg${c.activity.problems + c.activity.sendFailures > 0 ? ' is-bad' : ''}` }, String(c.activity.problems + c.activity.sendFailures)), h('div', { class: 'faint' }, 'Problems'))),
      h('div', { class: 'row-wrap spread' }, h('span', { class: 'faint' }, c.lastReceivedAt ? `Last request ${timeAgo(c.lastReceivedAt)}` : 'Nothing received yet'), button({ label: 'Open', kind: 'primary', size: 'sm', onClick: () => open(c.id) }))));
    mount(box, h('div', { class: 'stack' },
      h('div', { class: 'grid grid-4' }, tile('Connectors', st.connectors, 'Not archived'), tile('Received', st.requests.total, 'Last 24 hours'), tile('Needs attention', attention, 'Invalid, failed, rejected or stopped'), tile('Sent', st.deliveries.delivered ?? 0, 'Last 24 hours')),
      h('div', { class: 'row-wrap spread' }, h('p', { class: 'muted' }, 'Let a CRM, ERP, payment, courier or store system send events here, and send results back to it.'), canManage && button({ label: 'New connector', iconName: 'plus', kind: 'primary', onClick: createModal })),
      r.items.length === 0 ? emptyState({ iconName: 'plug', title: 'No connectors yet', text: 'Pick a starter profile, such as WooCommerce, Shopify, a CRM, an ERP, a payment system or a courier, and try a sample request before you go live.', action: canManage && button({ label: 'New connector', kind: 'primary', onClick: createModal }) })
        : h('div', { class: 'grid grid-3' }, ...cards)));
  }

  async function createModal() {
    const cat = await getCatalog();
    let websites = []; try { websites = (await api.get(`${base}/websites`)).items.filter((w) => w.status === 'active'); } catch { /* the person may not read websites */ }
    let profile = cat.profiles[0];
    const name = field({ label: 'Name', name: 'connector-name', placeholder: 'For example: Main store' });
    const envSel = selectField({ label: 'Environment', name: 'connector-env', value: env || 'test', options: [{ value: 'test', label: 'Test (sandbox)' }, { value: 'live', label: 'Live' }] });
    const site = selectField({ label: 'Connected system', name: 'connector-site', value: '', options: [{ value: '', label: 'Create a new one' }, ...websites.map((w) => ({ value: w.id, label: w.name }))], hint: 'A courier, ERP or payment system can update orders created by your store only when both use the same connected system.' });
    const err = h('div', { class: 'error', role: 'alert' });
    const picks = h('div', { class: 'profile-picks' });
    const drawPicks = () => mount(picks, ...cat.profiles.map((p) => h('button', { type: 'button', class: `profile-pick${p.id === profile.id ? ' is-on' : ''}`, 'aria-pressed': String(p.id === profile.id), onClick: () => { profile = p; drawPicks(); } },
      h('div', { class: 'row-wrap' }, h('strong', null, p.label), !p.verified && badge('Unverified starter', 'warn')), h('span', { class: 'faint' }, p.summary))));
    drawPicks();
    const save = button({ label: 'Create connector', kind: 'primary', onClick: () => busy(save, async () => {
      err.textContent = '';
      try {
        const r = await api.post(`${base}/connectors`, { environment: envSel.select.value, name: name.input.value.trim(), profile: profile.id, ...(site.select.value ? { websiteId: site.select.value } : {}) });
        dialog.close(); await showSecretOnce({ title: 'Inbound secret', description: `${r.connector.name} was created. Give this secret to the other system so it can sign its requests.`, label: 'Inbound secret', secret: r.signingSecret, note: `Address: ${location.origin}${r.connector.inboundPath}` });
        open(r.connector.id);
      } catch (e) { err.textContent = problems(e); }
    }) });
    const dialog = openModal({ title: 'New connector', description: 'Choose a starting point. You can change every rule afterwards.', wide: true, content: h('div', { class: 'stack' }, picks, h('div', { class: 'grid grid-3' }, name.el, envSel.el, site.el), err), actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), save] });
  }

  // ---------------------------------------------------------------- detail
  async function open(id) { view.id = id; view.tab = 'inbound'; await detail(); }
  async function detail() {
    mount(box, h('div', { class: 'card card-pad' }, skeleton(4)));
    let c;
    try { [c] = await Promise.all([api.get(`${base}/connectors/${view.id}`).then((r) => r.connector), getCatalog()]); } catch (e) { fail('Could not load the connector')(e); view.id = null; return list(); }
    const body = h('div');
    const draw = async () => {
      mount(body, h('div', { class: 'card card-pad' }, skeleton(3)));
      try { await ({ inbound: inboundTab, outbound: outboundTab, requests: requestsTab, deliveries: deliveriesTab })[view.tab](body, c, detail); } catch (e) { mount(body, banner('bad', e.message)); }
    };
    const setStatus = async (status) => { try { await api.patch(`${base}/connectors/${c.id}`, { status }); toast({ title: status === 'paused' ? 'Connector paused' : 'Connector resumed' }); detail(); } catch (e) { fail('Could not change the connector')(e); } };
    const archive = async () => {
      if (!(await confirmDialog({ title: 'Archive this connector?', message: 'It stops receiving and sending, and waiting deliveries are cancelled. Its history stays. This cannot be undone.', confirmLabel: 'Archive', danger: true }))) return;
      try { await api.del(`${base}/connectors/${c.id}`); toast({ title: 'Connector archived' }); view.id = null; list(); } catch (e) { fail('Could not archive')(e); }
    };
    mount(box, h('div', { class: 'stack' },
      h('div', { class: 'row-wrap spread' },
        h('div', { class: 'row-wrap' }, button({ label: 'All connectors', iconName: 'arrow', kind: 'ghost', size: 'sm', onClick: () => { view.id = null; list(); } }), h('h2', { style: 'margin:0' }, c.name), envBadge(c.environment), badge(c.status === 'active' ? 'Active' : c.status === 'paused' ? 'Paused' : 'Archived', c.status === 'active' ? 'ok' : 'warn'), badge(CATEGORY_LABEL[c.category] ?? c.category, 'plain')),
        canManage && c.status !== 'archived' && h('div', { class: 'row-wrap' }, button({ label: c.status === 'active' ? 'Pause' : 'Resume', onClick: () => setStatus(c.status === 'active' ? 'paused' : 'active') }), button({ label: 'Archive', kind: 'danger', onClick: archive }))),
      c.status === 'paused' && banner('warn', 'This connector is paused. Requests from the other system are answered with "try again later" and nothing is sent to it.'),
      c.outbound.circuitOpenUntil && banner('bad', `Sending is on hold until ${formatDateTime(c.outbound.circuitOpenUntil, tz)} because the other system kept failing.`),
      tabs([{ id: 'inbound', label: 'Receiving' }, { id: 'outbound', label: 'Sending' }, { id: 'requests', label: 'Requests received' }, { id: 'deliveries', label: 'Deliveries sent' }], view.tab, (t) => { view.tab = t; draw(); }),
      body));
    draw();
  }

  // ------------------------------------------------------------ receiving
  async function inboundTab(el, c, reload) {
    const url = `${location.origin}${c.inboundPath}`;
    const events = Object.keys(catalog.inboundEvents).concat(catalog.genericEvent);
    const saveRules = async (rules) => { await api.patch(`${base}/connectors/${c.id}`, { rules }); toast({ title: 'Rules saved' }); reload(); };
    const editRule = (existing) => {
      const rule = existing ? structuredClone(existing) : { id: '', name: '', event: 'order.created', eventName: '', fields: [] };
      const name = field({ label: 'Name', name: 'rule-name', value: rule.name ?? '' });
      const event = selectField({ label: 'Becomes this event', name: 'rule-event', value: rule.event, options: events.map((e) => ({ value: e, label: e === catalog.genericEvent ? `${e} (for workflows only)` : e })) });
      const eventName = field({ label: 'Event name', name: 'rule-event-name', value: rule.eventName ?? '', required: false, hint: 'What workflows listen for with the inbound webhook trigger. Defaults to the rule id.' });
      const w = rule.when ?? {};
      const wSource = selectField({ label: 'Applies when', name: 'when-source', value: rule.when ? w.source ?? 'body' : 'any', options: [{ value: 'any', label: 'Every request' }, { value: 'header', label: 'A header' }, { value: 'body', label: 'A field in the body' }] });
      const wKey = field({ label: 'Header or field', name: 'when-key', value: w.key ?? '', required: false, placeholder: 'x-shopify-topic or event.type' });
      const wTest = selectField({ label: 'Test', name: 'when-test', value: w.in ? 'in' : w.contains !== undefined ? 'contains' : w.exists !== undefined ? 'exists' : 'equals', options: [{ value: 'equals', label: 'Equals' }, { value: 'in', label: 'Is one of (comma separated)' }, { value: 'contains', label: 'Contains' }, { value: 'exists', label: 'Is present' }] });
      const wVal = field({ label: 'Value', name: 'when-value', value: w.in ? w.in.join(', ') : String(w.equals ?? w.contains ?? ''), required: false });
      const idSrc = selectField({ label: 'Unique id of a delivery', name: 'id-source', value: rule.eventId?.source ?? 'none', options: [{ value: 'none', label: 'None (use a hash of the body)' }, { value: 'header', label: 'A header' }, { value: 'body', label: 'A field in the body' }], hint: 'Used to ignore a request the other system sends twice.' });
      const idKey = field({ label: 'Header or field', name: 'id-key', value: rule.eventId?.key ?? '', required: false });
      const fields = h('textarea', { class: 'input mono', rows: 14, name: 'rule-fields', 'aria-label': 'Fields as JSON', spellcheck: 'false' }); fields.value = JSON.stringify(rule.fields, null, 2);
      const err = h('pre', { class: 'error', role: 'alert' });
      const save = button({ label: 'Save rule', kind: 'primary', onClick: () => busy(save, async () => {
        err.textContent = '';
        try {
          const next = { id: existing?.id ?? slug(name.input.value || eventName.input.value), name: name.input.value.trim() || undefined, event: event.select.value, fields: parseJson(fields.value, 'The fields') };
          if (eventName.input.value.trim()) next.eventName = eventName.input.value.trim();
          if (wSource.select.value !== 'any') { const t = wTest.select.value; const v = wVal.input.value; next.when = { source: wSource.select.value, key: wKey.input.value.trim(), ...(t === 'in' ? { in: v.split(',').map((x) => x.trim()).filter(Boolean) } : t === 'exists' ? { exists: v.trim() !== 'false' } : { [t]: v }) }; }
          if (idSrc.select.value !== 'none') next.eventId = { source: idSrc.select.value, key: idKey.input.value.trim() };
          if (rule.occurredAt) next.occurredAt = rule.occurredAt;
          const rules = existing ? c.rules.map((x) => (x.id === existing.id ? next : x)) : [...c.rules.filter((x) => x.id !== next.id), next];
          await saveRules(rules); dialog.close();
        } catch (e) { err.textContent = problems(e); }
      }) });
      const dialog = openModal({ title: existing ? 'Edit rule' : 'New rule', description: 'A rule says when it applies, which event it makes, and where each field comes from.', wide: true,
        content: h('div', { class: 'stack' }, h('div', { class: 'grid grid-2' }, name.el, event.el, eventName.el), h('div', { class: 'grid grid-3' }, wSource.el, wKey.el, wTest.el), wVal.el, h('div', { class: 'grid grid-2' }, idSrc.el, idKey.el),
          h('div', { class: 'stack-sm' }, h('strong', null, 'Fields'), h('p', { class: 'faint' }, `Each field has "to" and one source: "from" (a path such as billing.phone), "join", "coalesce", "header", "value", or "each" with inner fields for a list. Optional: "transform" (${catalog.transforms.join(', ')}), "map", "default", "required".`), fields), err),
        actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), save] });
    };
    const removeRule = async (r) => { if (await confirmDialog({ title: `Remove ${r.name ?? r.id}?`, message: 'Requests that matched this rule will be ignored until you add another.', confirmLabel: 'Remove', danger: true })) saveRules(c.rules.filter((x) => x.id !== r.id)).catch(fail('Could not save')); };
    const editAuth = () => {
      const scheme = selectField({ label: 'How the other system proves who it is', name: 'auth-scheme', value: c.auth.scheme, options: catalog.authSchemes ? catalog.authSchemes : Object.entries(AUTH_LABEL).map(([value, label]) => ({ value, label })) });
      const header = field({ label: 'Header name', name: 'auth-header', value: c.auth.header, hint: 'For example x-wc-webhook-signature or x-shopify-hmac-sha256.' });
      scheme.select.addEventListener('change', () => { if (scheme.select.value === 'platform_signature' && header.input.value === 'x-signature') header.input.value = 'x-vap-signature'; });
      const encoding = selectField({ label: 'Signature format', name: 'auth-encoding', value: c.auth.encoding, options: [{ value: 'hex', label: 'Hex' }, { value: 'base64', label: 'Base64' }] });
      const prefix = field({ label: 'Signature prefix', name: 'auth-prefix', value: c.auth.prefix, required: false, hint: 'For example sha256= when the header starts with it.' });
      const save = button({ label: 'Save', kind: 'primary', onClick: () => busy(save, async () => { try { await api.patch(`${base}/connectors/${c.id}`, { auth: { scheme: scheme.select.value, header: header.input.value.trim(), encoding: encoding.select.value, prefix: prefix.input.value } }); dialog.close(); toast({ title: 'Authentication saved' }); reload(); } catch (e) { fail('Could not save')(e); } }) });
      const dialog = openModal({ title: 'Authentication of incoming requests', content: h('div', { class: 'stack' }, scheme.el, header.el, h('div', { class: 'grid grid-2' }, encoding.el, prefix.el)), actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), save] });
    };
    const rotate = () => {
      const grace = selectField({ label: 'The old secret keeps working for', name: 'grace', value: '24', options: [{ value: '0', label: 'Stop it immediately' }, { value: '1', label: '1 hour' }, { value: '24', label: '24 hours' }, { value: '72', label: '3 days' }, { value: '168', label: '7 days' }] });
      const go = button({ label: 'Rotate secret', kind: 'primary', onClick: () => busy(go, async () => { try { const r = await api.post(`${base}/connectors/${c.id}/rotate-secret`, { graceHours: Number(grace.select.value) }); dialog.close(); await showSecretOnce({ title: 'New inbound secret', description: 'Give this to the other system.', label: 'Inbound secret', secret: r.signingSecret }); reload(); } catch (e) { fail('Could not rotate')(e); } }) });
      const dialog = openModal({ title: 'Rotate the inbound secret', description: 'Requests signed with the old secret are still accepted during the period you choose, so nothing is dropped while the other system switches.', content: grace.el, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), go] });
    };
    // try a sample
    const profile = catalog.profiles.find((p) => p.id === c.profile);
    const sample = profile?.samples?.[0];
    const sHeaders = h('textarea', { class: 'input mono', rows: 3, 'aria-label': 'Sample headers as JSON', spellcheck: 'false' }); sHeaders.value = JSON.stringify(sample?.headers ?? {}, null, 2);
    const sBody = h('textarea', { class: 'input mono', rows: 9, 'aria-label': 'Sample body as JSON', spellcheck: 'false' }); sBody.value = JSON.stringify(sample?.body ?? {}, null, 2);
    const result = h('div');
    const run = button({ label: 'Try this request', kind: 'primary', onClick: () => busy(run, async () => {
      try {
        const r = await api.post(`${base}/connectors/${c.id}/test-mapping`, { headers: parseJson(sHeaders.value, 'The headers'), body: parseJson(sBody.value, 'The body') });
        mount(result, h('div', { class: 'stack' },
          banner(r.ok ? 'ok' : 'warn', r.ok ? `Matched "${r.matched.name}" and built a ${r.event} event.` : r.matched ? 'A rule matched, but the event could not be built.' : 'No rule matched this request. A real request like it would be ignored.'),
          r.note && h('p', { class: 'muted' }, r.note), r.errors.length > 0 && h('ul', { class: 'problem-list' }, ...r.errors.map((e) => h('li', null, h('code', null, e.path), ` ${e.message}`))),
          r.matched && h('div', { class: 'stack-sm' }, h('strong', null, 'Event data (phone numbers masked)'), jsonBlock(r.data))));
      } catch (e) { mount(result, banner('bad', problems(e))); }
    }) });
    mount(el, h('div', { class: 'stack' },
      c.direction === 'outbound' ? banner('info', 'This connector only sends. Use the Sending tab.') : h('div', { class: 'stack' },
        h('section', { class: 'card card-pad stack' },
          h('div', { class: 'row-wrap spread' }, h('h3', { style: 'margin:0' }, 'Address and authentication'), canManage && h('div', { class: 'row-wrap' }, button({ label: 'Edit authentication', size: 'sm', onClick: editAuth }), button({ label: 'Rotate secret', size: 'sm', onClick: rotate }))),
          kv([['Address', h('span', { class: 'row-wrap' }, h('code', { class: 'url-text' }, url), button({ label: 'Copy', iconName: 'copy', kind: 'ghost', size: 'sm', onClick: () => copyText(url, 'Address copied') }))], ['Authentication', AUTH_LABEL[c.auth.scheme]], ['Header', c.auth.scheme === 'bearer' ? 'Authorization' : c.auth.header], ['Secret', h('code', null, c.signingHint)], c.previousSecretExpiresAt && ['Old secret works until', formatDateTime(c.previousSecretExpiresAt, tz)], ['Last 24 hours', `${c.activity.received} received, ${c.activity.processed} accepted, ${c.activity.problems} problems`]]),
          profile && !profile.verified && banner('warn', h('strong', null, 'Unverified starter. '), profile.notes[0])),
        h('section', { class: 'card card-pad stack' },
          h('div', { class: 'row-wrap spread' }, h('h3', { style: 'margin:0' }, 'Rules'), canManage && button({ label: 'Add rule', iconName: 'plus', size: 'sm', onClick: () => editRule(null) })),
          c.rules.length === 0 ? emptyState({ iconName: 'layers', title: 'No rules yet', text: 'Without a rule, every request is ignored.' }) : h('div', { class: 'stack-sm' }, ...c.rules.map((r) => h('div', { class: 'rule-row', 'data-testid': 'rule-row' },
            h('div', { class: 'stack-sm' }, h('div', { class: 'row-wrap' }, h('strong', null, r.name ?? r.id), badge(r.event, r.event === catalog.genericEvent ? 'plain' : 'accent'), r.eventName && h('code', null, r.eventName)), h('span', { class: 'faint' }, `${conditionText(r.when)}. ${r.fields.length} fields.`)),
            canManage && h('div', { class: 'row-wrap' }, button({ label: 'Edit', size: 'sm', onClick: () => editRule(r) }), button({ label: 'Remove', size: 'sm', kind: 'danger', onClick: () => removeRule(r) })))))),
        h('section', { class: 'card card-pad stack' }, h('h3', { style: 'margin:0' }, 'Try a request'), h('p', { class: 'muted' }, 'Paste what the other system sends. Nothing is created and nothing is sent.'),
          h('div', { class: 'grid grid-2' }, h('div', { class: 'stack-sm' }, h('strong', null, 'Headers'), sHeaders, h('strong', null, 'Body'), sBody, h('div', null, run)), result)))));
  }

  // -------------------------------------------------------------- sending
  async function outboundTab(el, c, reload) {
    const o = c.outbound; const outEvents = Object.keys(catalog.outboundEvents);
    const enabled = checkbox({ label: 'Send events to this system', name: 'out-enabled', checked: o.enabled, hint: 'Turn on after a test send works.' });
    const url = field({ label: 'Address to send to', name: 'out-url', value: o.url ?? '', required: false, placeholder: 'https://crm.example.com/hooks/ez-calling-ai' });
    const auth = selectField({ label: 'How we log in there', name: 'out-auth', value: o.auth, options: OUT_AUTH });
    const authHeader = field({ label: 'Header name', name: 'out-auth-header', value: o.authHeader ?? '', required: false });
    const credential = field({ label: o.credentialHint ? `Secret (saved ending ${o.credentialHint.replace('...', '')}; leave empty to keep)` : 'Secret', name: 'out-credential', type: 'password', value: '', required: false, autocomplete: 'off', hint: 'A bearer token, a header value, or username:password. Stored sealed; never shown again.' });
    const err = h('pre', { class: 'error', role: 'alert' });
    const saveBtn = button({ label: 'Save', kind: 'primary', onClick: () => busy(saveBtn, async () => {
      err.textContent = '';
      try {
        const outbound = { enabled: enabled.input.checked, url: url.input.value.trim(), auth: auth.select.value, authHeader: authHeader.input.value.trim() };
        if (credential.input.value) outbound.credential = credential.input.value;
        await api.patch(`${base}/connectors/${c.id}`, { outbound }); toast({ title: 'Sending settings saved' }); reload();
      } catch (e) { err.textContent = problems(e); }
    }) });
    const saveRules = async (rules) => { await api.patch(`${base}/connectors/${c.id}`, { outbound: { rules } }); toast({ title: 'Rules saved' }); reload(); };
    const editRule = (existing) => {
      const rule = existing ? structuredClone(existing) : { id: '', events: ['order.confirmed'], body: { order_id: '{{data.order_id}}', event: '{{event.type}}' } };
      const name = field({ label: 'Name', name: 'orule-name', value: rule.name ?? '', required: false });
      const boxes = outEvents.map((e) => ({ e, cb: checkbox({ label: e, name: `ev-${e}`, checked: rule.events.includes(e) }) }));
      const wKey = field({ label: 'Only when this event field', name: 'orule-key', value: rule.when?.key ?? '', required: false, placeholder: 'order_id' });
      const wVal = field({ label: 'Equals', name: 'orule-val', value: String(rule.when?.equals ?? ''), required: false });
      const bodyTa = h('textarea', { class: 'input mono', rows: 10, name: 'orule-body', 'aria-label': 'Body as JSON', spellcheck: 'false' }); bodyTa.value = JSON.stringify(rule.body, null, 2);
      const e2 = h('pre', { class: 'error', role: 'alert' });
      const save = button({ label: 'Save rule', kind: 'primary', onClick: () => busy(save, async () => {
        e2.textContent = '';
        try {
          const next = { id: existing?.id ?? slug(name.input.value || 'rule'), name: name.input.value.trim() || undefined, events: boxes.filter((b) => b.cb.input.checked).map((b) => b.e), body: parseJson(bodyTa.value, 'The body') };
          if (wKey.input.value.trim()) next.when = { key: wKey.input.value.trim(), equals: wVal.input.value };
          await saveRules(existing ? o.rules.map((x) => (x.id === existing.id ? next : x)) : [...o.rules.filter((x) => x.id !== next.id), next]); dialog.close();
        } catch (e) { e2.textContent = problems(e); }
      }) });
      const dialog = openModal({ title: existing ? 'Edit sending rule' : 'New sending rule', description: 'Choose the events to send and the JSON body. Use {{event.type}}, {{event.id}} and {{data.order_id}} to fill in values.', wide: true,
        content: h('div', { class: 'stack' }, name.el, h('div', { class: 'stack-sm' }, h('strong', null, 'Events'), h('div', { class: 'check-grid' }, ...boxes.map((b) => b.cb.el))), h('div', { class: 'grid grid-2' }, wKey.el, wVal.el), h('div', { class: 'stack-sm' }, h('strong', null, 'Body'), bodyTa), e2),
        actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), save] });
    };
    const evSel = selectField({ label: 'Event to send as a test', name: 'test-event', value: 'order.confirmed', options: outEvents.map((e) => ({ value: e, label: e })) });
    const testOut = h('div');
    const test = button({ label: 'Send a test', onClick: () => busy(test, async () => {
      try { const r = (await api.post(`${base}/connectors/${c.id}/test-send`, { eventType: evSel.select.value })).delivery; mount(testOut, banner(r.status === 'delivered' ? 'ok' : 'bad', r.status === 'delivered' ? `The other system answered HTTP ${r.lastStatusCode}.` : `Not delivered. ${r.lastError ?? ''}`)); } catch (e) { mount(testOut, banner('bad', problems(e))); }
    }) });
    mount(el, h('div', { class: 'stack' },
      c.direction === 'inbound' ? banner('info', 'This connector only receives. Change its direction to send events.') : h('div', { class: 'stack' },
        h('section', { class: 'card card-pad stack' }, h('h3', { style: 'margin:0' }, 'Destination'), enabled.el, url.el, h('div', { class: 'grid grid-3' }, auth.el, authHeader.el, credential.el), err, canManage && h('div', null, saveBtn),
          o.consecutiveFailures > 0 && banner('warn', `${o.consecutiveFailures} sends in a row have failed.`)),
        h('section', { class: 'card card-pad stack' },
          h('div', { class: 'row-wrap spread' }, h('h3', { style: 'margin:0' }, 'What is sent'), canManage && button({ label: 'Add rule', iconName: 'plus', size: 'sm', onClick: () => editRule(null) })),
          o.rules.length === 0 ? emptyState({ iconName: 'layers', title: 'Nothing is sent yet', text: 'Add a rule to choose which events go to this system.' }) : h('div', { class: 'stack-sm' }, ...o.rules.map((r) => h('div', { class: 'rule-row', 'data-testid': 'out-rule-row' },
            h('div', { class: 'stack-sm' }, h('strong', null, r.name ?? r.id), h('div', { class: 'row-wrap' }, ...r.events.map((e) => badge(e, 'accent')))),
            canManage && h('div', { class: 'row-wrap' }, button({ label: 'Edit', size: 'sm', onClick: () => editRule(r) }), button({ label: 'Remove', size: 'sm', kind: 'danger', onClick: async () => { if (await confirmDialog({ title: 'Remove this rule?', message: 'Events it covered are no longer sent.', confirmLabel: 'Remove', danger: true })) saveRules(o.rules.filter((x) => x.id !== r.id)).catch(fail('Could not save')); } })))))),
        canManage && h('section', { class: 'card card-pad stack' }, h('h3', { style: 'margin:0' }, 'Test'), h('p', { class: 'muted' }, 'Sends one sample event through the rules and shows the answer. A test is never retried and does not count toward the failure limit.'), h('div', { class: 'row-wrap' }, evSel.el, test), testOut))));
  }

  // ------------------------------------------------------------ logs
  async function requestsTab(el, c) {
    const st = { status: '', search: '' }; let rows = []; let cursor = null; const table = h('div');
    const filter = selectField({ label: 'Status', name: 'req-status', small: true, value: '', options: [{ value: '', label: 'All statuses' }, ...Object.keys(REQUEST_KIND).map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1) }))], onChange: (v) => { st.status = v; load(true); } });
    const search = field({ label: 'Search', name: 'req-search', placeholder: 'Event name, event id or reason', required: false }); search.input.addEventListener('change', () => { st.search = search.input.value.trim(); load(true); });
    async function load(reset) {
      if (reset) { rows = []; cursor = null; }
      const p = new URLSearchParams({ connectorId: c.id, limit: '25' }); if (st.status) p.set('status', st.status); if (st.search) p.set('search', st.search); if (cursor) p.set('cursor', cursor);
      const r = await api.get(`${base}/connector-requests?${p}`); rows = rows.concat(r.items); cursor = r.nextCursor; draw();
    }
    function draw() {
      if (rows.length === 0) { mount(table, emptyState({ iconName: 'inbox', title: 'No requests', text: 'Requests from the other system appear here, including the ones that were refused.' })); return; }
      mount(table, h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
        h('thead', null, h('tr', null, h('th', null, 'Result'), h('th', null, 'Event'), h('th', null, 'Reason'), h('th', null, 'When'), h('th', null, h('span', { class: 'sr-only' }, 'Actions')))),
        h('tbody', null, ...rows.map((r) => h('tr', { 'data-testid': 'request-row' },
          h('td', null, badge(r.status[0].toUpperCase() + r.status.slice(1), REQUEST_KIND[r.status])), h('td', null, h('div', { class: 'stack-sm' }, r.eventName ? h('code', null, r.eventName) : '-', r.eventType && h('span', { class: 'faint' }, r.eventType))),
          h('td', { class: 'muted' }, r.reason?.replaceAll('_', ' ') ?? REQUEST_HELP[r.status]), h('td', { class: 'muted' }, timeAgo(r.receivedAt)),
          h('td', { class: 'cell-actions' }, h('div', { class: 'row-wrap' }, r.status !== 'rejected' && button({ label: 'Details', size: 'sm', onClick: () => details(r) }), canManage && r.canReplay && button({ label: 'Replay', size: 'sm', onClick: () => replay(r) })))))))),
      cursor && loadMoreRow(() => load(false).catch(fail('Could not load more'))));
    }
    async function details(r) {
      const d = await api.get(`${base}/connector-requests/${r.id}`).catch((e) => { fail('Could not load the request')(e); return null; }); if (!d) return;
      const dialog = openModal({ title: r.eventName ?? 'Request', description: `Request ${r.id}`, wide: true,
        content: h('div', { class: 'stack' }, kv([['Result', badge(r.status, REQUEST_KIND[r.status])], ['What happened', REQUEST_HELP[r.status]], ['Reason', r.reason?.replaceAll('_', ' ')], ['Rule', r.ruleId && h('code', null, r.ruleId)], ['Received', formatDateTime(r.receivedAt, tz)], ['Size', `${r.bodyBytes} bytes`], r.replayCount > 0 && ['Replayed', `${r.replayCount} times`]]),
          r.errors?.length > 0 && h('ul', { class: 'problem-list' }, ...r.errors.map((e) => h('li', null, h('code', null, e.path), ` ${e.message}`))),
          h('strong', null, 'Body (phone numbers masked; this view is recorded)'), jsonBlock(d.payload ?? { stored: false })), actions: [button({ label: 'Close', onClick: () => dialog.close() })] });
    }
    async function replay(r) {
      if (!(await confirmDialog({ title: 'Run this request again?', message: 'It goes through the current rules. A request that already worked is recognised and changes nothing.', confirmLabel: 'Replay' }))) return;
      try { const x = await api.post(`${base}/connector-requests/${r.id}/replay`, {}); toast({ title: `Result: ${x.request.status}` }); load(true); } catch (e) { fail('Could not replay')(e); }
    }
    mount(el, h('div', { class: 'stack' }, h('div', { class: 'row-wrap' }, filter.el, search.el), table)); await load(true);
  }

  async function deliveriesTab(el, c) {
    let rows = []; let cursor = null; const table = h('div');
    async function load(reset) { if (reset) { rows = []; cursor = null; } const r = await api.get(`${base}/connector-deliveries?connectorId=${c.id}&limit=25${cursor ? `&cursor=${cursor}` : ''}`); rows = rows.concat(r.items); cursor = r.nextCursor; draw(); }
    function draw() {
      if (rows.length === 0) { mount(table, emptyState({ iconName: 'inbox', title: 'Nothing sent yet', text: 'Events sent to the other system appear here with their result.' })); return; }
      mount(table, h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
        h('thead', null, h('tr', null, h('th', null, 'Event'), h('th', null, 'Status'), h('th', null, 'Attempts'), h('th', null, 'Result'), h('th', null, 'When'), h('th', null, h('span', { class: 'sr-only' }, 'Actions')))),
        h('tbody', null, ...rows.map((d) => h('tr', { 'data-testid': 'delivery-row' },
          h('td', null, h('div', { class: 'stack-sm' }, h('code', null, d.eventType), d.isTest && badge('Test', 'plain'))), h('td', null, statusBadge(DELIVERY_STATUS_KIND, d.status)), h('td', { class: 'num' }, `${d.attemptCount} of ${d.maxAttempts}`),
          h('td', { class: 'muted' }, d.lastStatusCode ? `HTTP ${d.lastStatusCode}` : d.lastError ?? '-'), h('td', { class: 'muted' }, timeAgo(d.createdAt)),
          h('td', { class: 'cell-actions' }, canManage && ['dead', 'cancelled'].includes(d.status) && !d.isTest && button({ label: 'Send again', size: 'sm', onClick: () => retry(d) }))))))),
      cursor && loadMoreRow(() => load(false).catch(fail('Could not load more'))));
    }
    async function retry(d) { try { await api.post(`${base}/connector-deliveries/${d.id}/retry`, {}); toast({ title: 'Queued to send again' }); load(true); } catch (e) { fail('Could not send again')(e); } }
    mount(el, table); await load(true);
  }

  if (view.id) await detail(); else await list();
}
