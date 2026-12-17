import { h, icon, badge, banner, pageHead, skeleton, emptyState, errorState, button, busy, field, selectField, applyFieldErrors, openModal, confirmDialog, toast, tabs, mount, copyText } from '../lib/ui.js';
import { api, ApiError } from '../lib/api.js';
import { formatDateTime, timeAgo } from '../lib/format.js';
import {
  DELIVERY_STATUS_KIND, HEALTH_KIND, HEALTH_LABEL, KEY_STATUS_KIND, checkbox, codeBlock, envBadge, jsonBlock, kvList, loadMoreRow, shortUrl, showSecretOnce, statusBadge, usageChart,
} from '../lib/integration-ui.js';
import { voiceProvidersTab } from './voice-providers.js';
import { connectorsTab } from './connectors.js';
import { SEND_ORDER_CURL, SIGN_REQUEST_NODE, VERIFY_NODE, VERIFY_PHP, VERIFY_PYTHON } from '../lib/snippets.js';

const STATUS_COPY = {
  healthy: { kind: 'ok', iconName: 'check', title: 'Your integration is healthy', text: 'Events are flowing and webhooks are being delivered.' },
  degraded: { kind: 'warn', iconName: 'alert', title: 'Some items need attention', text: 'Nothing is down, but something failed or is waiting. See the checks below.' },
  failing: { kind: 'bad', iconName: 'alert', title: 'A webhook endpoint is failing', text: 'Deliveries to at least one endpoint keep failing. Check the endpoint and replay failed items.' },
  idle: { kind: 'plain', iconName: 'plug', title: 'Not connected yet', text: 'Register your website, issue an API key and add a webhook endpoint to get started.' },
};
const GRACE_OPTIONS = [
  { value: '0', label: 'Stop the old one immediately' }, { value: '1', label: 'Keep the old one for 1 hour' }, { value: '24', label: 'Keep the old one for 24 hours' },
  { value: '72', label: 'Keep the old one for 3 days' }, { value: '168', label: 'Keep the old one for 7 days' },
];

export async function integrationsPage(ctx, el, initialTab) {
  const active = ctx.active();
  const base = `/businesses/${active.businessId}`;
  const tz = active.timezone;
  const canManage = ctx.can('integrations.manage');
  const canKeys = ctx.can('apikeys.manage');
  const canHooks = ctx.can('webhooks.manage');
  const state = { env: '', tab: ['overview', 'websites', 'webhooks', 'deliveries', 'connectors', 'voice', 'developer'].includes(initialTab) ? initialTab : 'overview' };
  const body = h('div');
  const envFilter = selectField({ label: 'Environment', name: 'env', small: true, value: '', options: [{ value: '', label: 'All environments' }, { value: 'test', label: 'Test' }, { value: 'live', label: 'Live' }], onChange: (v) => { state.env = v; show(); } }).el;
  const items = [{ id: 'overview', label: 'Overview' }, { id: 'websites', label: 'Websites and keys' }, { id: 'webhooks', label: 'Webhooks' }, { id: 'deliveries', label: 'Deliveries' }, ...(ctx.can('connectors.read') ? [{ id: 'connectors', label: 'Connectors' }] : []), { id: 'voice', label: 'Voice providers' }, { id: 'developer', label: 'Developer guide' }];
  const tabHolder = h('div');
  const drawTabs = () => mount(tabHolder, tabs(items, state.tab, (id) => { state.tab = id; show(); }));
  drawTabs();
  mount(el, h('div', { class: 'stack' }, pageHead({ title: 'Integrations', description: 'Connect your website or app. Send events with API keys, receive signed webhooks, and watch the health of the connection.', actions: envFilter }), tabHolder, body));

  const envQuery = (prefix = '?') => (state.env ? `${prefix}environment=${state.env}` : '');
  const fail = (title) => (e) => toast({ title, body: e.message, kind: 'bad' });
  const renderers = { overview: overviewTab, websites: websitesTab, webhooks: webhooksTab, deliveries: deliveriesTab, connectors: (box) => connectorsTab(ctx, box, { base, tz, env: state.env }), voice: (box) => voiceProvidersTab(ctx, box, { base, tz, canManage, reload: show }), developer: developerTab };
  async function show() {
    mount(body, h('div', { class: 'card card-pad' }, skeleton(4)));
    try { await renderers[state.tab](body); } catch (e) { mount(body, errorState(e, show)); }
  }
  const goTo = (id) => { state.tab = id; drawTabs(); show(); };

  // ---------------------------------------------------------------- overview
  async function overviewTab(box) {
    const [health, usage] = await Promise.all([api.get(`${base}/integrations/health`), api.get(`${base}/api-usage?hours=24${envQuery('&')}`)]);
    const copy = STATUS_COPY[health.status];
    const start = Date.parse(usage.since);
    const buckets = Array.from({ length: 24 }, (_, i) => {
      const iso = new Date(start + i * 3_600_000).toISOString();
      const rows = usage.keys.flatMap((k) => k.hourly.filter((x) => x.hourStart === iso));
      return { requests: rows.reduce((t, r) => t + r.requests, 0), rateLimited: rows.reduce((t, r) => t + r.rateLimited, 0) };
    });
    const tile = (label, iconName, value, note) => h('div', { class: 'card tile' }, h('div', { class: 'label' }, icon(iconName, { size: 16 }), label), h('div', { class: 'value' }, value), note && h('div', { class: 'note' }, note));
    const rate = health.deliveries.successRate;
    const check = (id) => health.checks.find((c) => c.id === id)?.status === 'ok';
    const step = (done, t, d, action) => h('div', { class: `check-item ${done ? 'done' : ''}` }, h('span', { class: 'tick' }, icon('check', { size: 14 })), h('div', null, h('div', { class: 't' }, t), h('div', { class: 'd' }, d), action && h('div', { class: 'step-action' }, action)));
    mount(box, h('div', { class: 'stack' },
      h('div', { class: 'card status-hero' }, h('div', { class: `status-mark status-${copy.kind}` }, icon(copy.iconName, { size: 22 })), h('div', null, h('h2', null, copy.title), h('p', { class: 'muted' }, copy.text), h('p', { class: 'faint' }, `Checked ${formatDateTime(health.checkedAt, tz)}`))),
      health.failingEndpoints.length > 0 && banner('bad', h('strong', null, 'Failing endpoint: '), health.failingEndpoints.map((e) => `${shortUrl(e.url, 60)} (${e.consecutiveFailures} failures in a row)`).join(', ')),
      h('div', { class: 'grid grid-4' },
        tile('Events received', 'inbox', health.events.received, `Last 24 hours. ${health.events.failed} failed, ${health.events.rejected} rejected.`),
        tile('Webhook success', 'check', rate === null ? '-' : `${Math.round(rate * 100)}%`, `${health.deliveries.delivered} delivered, ${health.deliveries.retrying} retrying.`),
        tile('API requests', 'pulse', health.usage.requests, `${health.usage.rateLimited} rate limited in 24 hours.`),
        tile('Needs attention', 'alert', health.openDeadLetters, health.openDeadLetters ? 'Failed items waiting for a replay.' : 'Nothing is waiting.')),
      h('div', { class: 'card' },
        h('div', { class: 'card-head' }, h('div', null, h('h3', null, 'API requests, last 24 hours'), h('p', null, 'Hourly requests made with your API keys.')), h('div', { class: 'spacer' }), h('div', { class: 'chart-legend' }, h('span', null, h('span', { class: 'swatch' }), 'Requests'), h('span', null, h('span', { class: 'swatch swatch-warn' }), 'Rate limited'))),
        h('div', { class: 'card-body' }, usageChart(buckets))),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('div', null, h('h3', null, 'Health checks'), h('p', null, 'Each check looks at the last 24 hours.'))),
        h('div', { class: 'health-list' }, ...health.checks.map((c) => h('div', { class: 'health-row' }, h('span', { class: `dot dot-${c.status === 'ok' ? 'ok' : c.status === 'warn' ? 'warn' : c.status === 'fail' ? 'bad' : 'plain'}`, 'aria-hidden': 'true' }), h('div', { class: 'health-label' }, c.label), h('div', { class: 'health-detail' }, c.detail), badge(HEALTH_LABEL[c.status], HEALTH_KIND[c.status]))))),
      health.status === 'idle' && h('div', { class: 'card card-pad stack-sm' }, h('h3', null, 'Get connected in four steps'), h('div', { class: 'check-list' },
        step(check('websites'), 'Register your website', 'Give your website or app a name in this workspace.', canManage && button({ label: 'Open Websites and keys', size: 'sm', onClick: () => goTo('websites') })),
        step(check('keys'), 'Issue an API key', 'Start with a test key. Keys are shown once.', null),
        step(check('endpoints'), 'Add a webhook endpoint', 'Tell us where to send signed events about calls and orders.', canHooks && button({ label: 'Open Webhooks', size: 'sm', onClick: () => goTo('webhooks') })),
        step(check('events'), 'Send your first event', 'Use the Developer guide to send an order, then watch it arrive in Orders and Events.', button({ label: 'Open Developer guide', size: 'sm', onClick: () => goTo('developer') }))))));
  }

  // ---------------------------------------------------------------- websites and keys
  async function websitesTab(box) {
    const [sites, keys] = await Promise.all([api.get(`${base}/websites`), api.get(`${base}/api-keys${envQuery()}`)]);
    const registerBtn = canManage && button({ label: 'Register website', iconName: 'plus', kind: 'primary', onClick: () => registerWebsite() });
    if (sites.items.length === 0) {
      mount(box, h('div', { class: 'card' }, emptyState({ iconName: 'globe', title: 'No website registered', text: 'A website or app is the source of your events. Register it first, then issue API keys and add webhook endpoints for it.', action: registerBtn || undefined })));
      return;
    }
    mount(box, h('div', { class: 'stack' }, registerBtn && h('div', { class: 'row-wrap' }, registerBtn), ...sites.items.map((site) => siteCard(site, keys.items.filter((k) => k.websiteId === site.id), keys.scopes))));
  }

  function siteCard(site, keys, scopeCatalog) {
    const head = h('div', { class: 'card-head' },
      h('div', null, h('h3', null, site.name), h('p', null, `${site.kind.charAt(0).toUpperCase()}${site.kind.slice(1)}${site.baseUrl ? ` at ${site.baseUrl}` : ''}`)),
      badge(site.status === 'active' ? 'Active' : 'Disabled', site.status === 'active' ? 'ok' : 'bad'),
      h('div', { class: 'spacer' }),
      h('div', { class: 'row-wrap' },
        canKeys && site.status === 'active' && button({ label: 'Issue API key', iconName: 'key', size: 'sm', kind: 'primary', onClick: () => issueKey(site, scopeCatalog) }),
        canManage && button({ label: 'Edit', size: 'sm', onClick: () => editWebsite(site) })));
    const meta = h('div', { class: 'site-meta' },
      h('span', null, 'Signed requests: ', h('strong', null, site.requireSignedEvents ? 'required' : 'optional')),
      h('span', null, 'Signing secret: ', h('strong', { class: 'mono' }, site.signingHint)),
      h('span', null, 'Last event: ', h('strong', null, site.lastEventAt ? timeAgo(site.lastEventAt) : 'none yet')),
      h('span', null, 'Active keys: ', h('strong', null, site.activeKeys)),
      h('span', null, 'Webhook endpoints: ', h('strong', null, site.endpoints)),
      canManage && h('span', null, button({ label: 'Rotate signing secret', kind: 'ghost', size: 'sm', onClick: () => rotateWebsiteSecret(site) })));
    const table = keys.length === 0
      ? emptyState({ iconName: 'key', title: 'No API keys', text: state.env ? `No ${state.env} keys for this website.` : 'Issue a key so this website can send events.' })
      : h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
        h('thead', null, h('tr', null, h('th', null, 'Key'), h('th', null, 'Environment'), h('th', null, 'Access'), h('th', null, 'Last used'), h('th', null, 'Status'), h('th', null, h('span', { class: 'sr-only' }, 'Actions')))),
        h('tbody', null, ...keys.map((k) => h('tr', null,
          h('td', null, h('div', { class: 'person' }, h('div', { class: 'meta' }, h('div', { class: 'name' }, k.name), h('div', { class: 'sub key-prefix' }, h('code', null, `${k.prefix}_...`), button({ iconName: 'copy', kind: 'ghost', size: 'sm', onClick: () => copyText(k.prefix, 'Key prefix copied') }))))),
          h('td', null, envBadge(k.environment)),
          h('td', { class: 'muted' }, `${k.scopes.length} of ${Object.keys(scopeCatalog).length} scopes, ${k.rateLimitPerMinute} requests per minute`),
          h('td', { class: 'muted' }, k.lastUsedAt ? timeAgo(k.lastUsedAt) : 'never'),
          h('td', null, statusBadge(KEY_STATUS_KIND, k.status), k.status === 'active' && k.expiresAt && h('div', { class: 'faint' }, `Ends ${formatDateTime(k.expiresAt, tz)}`)),
          h('td', { class: 'cell-actions' }, canKeys && k.status === 'active' && h('div', { class: 'row-wrap' }, button({ label: 'Rotate', size: 'sm', onClick: () => rotateKey(k) }), button({ label: 'Revoke', size: 'sm', kind: 'danger', onClick: () => revokeKey(k) }))))))));
    return h('div', { class: 'card site-card' }, head, meta, table);
  }

  function registerWebsite() {
    const name = field({ label: 'Name', name: 'name', placeholder: 'Main store' });
    const kind = selectField({ label: 'Type', name: 'kind', value: 'website', options: [{ value: 'website', label: 'Website' }, { value: 'app', label: 'Mobile or web app' }, { value: 'backend', label: 'Backend system' }, { value: 'other', label: 'Other' }] });
    const baseUrl = field({ label: 'Address (optional)', name: 'baseUrl', placeholder: 'https://shop.example.com', required: false, hint: 'Shown to your team. It is never called by the platform.' });
    const signed = checkbox({ label: 'Require signed requests', name: 'requireSignedEvents', hint: 'Every request must carry a signature made with the website signing secret. Recommended for live traffic.' });
    const submit = button({ label: 'Register', kind: 'primary', onClick: () => form.requestSubmit() });
    const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
      e.preventDefault(); name.setError(''); baseUrl.setError('');
      await busy(submit, async () => {
        try {
          const r = await api.post(`${base}/websites`, { name: name.input.value.trim(), kind: kind.select.value, ...(baseUrl.input.value.trim() ? { baseUrl: baseUrl.input.value.trim() } : {}), requireSignedEvents: signed.input.checked });
          dialog.close(); toast({ title: 'Website registered' });
          await showSecretOnce({ title: 'Request signing secret', description: `Use this secret to sign requests from ${r.website.name}.`, label: 'Signing secret', secret: r.signingSecret, note: 'Only needed if you turn on signed requests. It is different from your API keys and from webhook secrets.' });
          show();
        } catch (err) { if (!(err instanceof ApiError) || !applyFieldErrors(err, { name, baseUrl })) name.setError(err.message); }
      });
    } }, name.el, kind.el, baseUrl.el, signed.el);
    const dialog = openModal({ title: 'Register a website', description: 'A website or app is where your events come from.', content: form, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
  }

  function editWebsite(site) {
    const name = field({ label: 'Name', name: 'name', value: site.name });
    const baseUrl = field({ label: 'Address (optional)', name: 'baseUrl', value: site.baseUrl ?? '', required: false });
    const signed = checkbox({ label: 'Require signed requests', name: 'requireSignedEvents', checked: site.requireSignedEvents });
    const enabled = checkbox({ label: 'Website is active', name: 'active', checked: site.status === 'active', hint: 'Turning this off blocks every API key of this website and pauses its webhook deliveries.' });
    const submit = button({ label: 'Save', kind: 'primary', onClick: () => form.requestSubmit() });
    const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
      e.preventDefault();
      await busy(submit, async () => {
        try {
          await api.patch(`${base}/websites/${site.id}`, { name: name.input.value.trim(), baseUrl: baseUrl.input.value.trim(), requireSignedEvents: signed.input.checked, status: enabled.input.checked ? 'active' : 'disabled' });
          dialog.close(); toast({ title: 'Website updated' }); show();
        } catch (err) { if (!(err instanceof ApiError) || !applyFieldErrors(err, { name, baseUrl })) name.setError(err.message); }
      });
    } }, name.el, baseUrl.el, signed.el, enabled.el);
    const dialog = openModal({ title: `Edit ${site.name}`, content: form, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
  }

  function graceField(label = 'Old secret') {
    return selectField({ label: `What happens to the ${label.toLowerCase()}`, name: 'grace', value: '24', options: GRACE_OPTIONS, hint: 'A grace period lets you deploy the new one without dropping requests.' });
  }

  function rotateWebsiteSecret(site) {
    const grace = graceField();
    const submit = button({ label: 'Rotate secret', kind: 'primary', onClick: async () => {
      await busy(submit, async () => {
        try {
          const r = await api.post(`${base}/websites/${site.id}/rotate-signing-secret`, { graceHours: Number(grace.select.value) });
          dialog.close();
          await showSecretOnce({ title: 'New request signing secret', description: `For ${site.name}.`, label: 'Signing secret', secret: r.signingSecret });
          show();
        } catch (err) { fail('Could not rotate the secret')(err); }
      });
    } });
    const dialog = openModal({ title: 'Rotate the request signing secret', description: 'A new secret is created. Update your website to sign requests with it.', content: grace.el, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
  }

  function issueKey(site, scopeCatalog) {
    const name = field({ label: 'Key name', name: 'name', placeholder: 'Order backend', hint: 'Helps you recognise where the key is used.' });
    const environment = selectField({ label: 'Environment', name: 'environment', value: state.env || 'test', options: [{ value: 'test', label: 'Test (sandbox, never places real calls)' }, { value: 'live', label: 'Live' }] });
    const expiry = selectField({ label: 'Expires', name: 'expiry', value: '', options: [{ value: '', label: 'Never' }, { value: '30', label: 'In 30 days' }, { value: '90', label: 'In 90 days' }, { value: '365', label: 'In 1 year' }] });
    const limit = field({ label: 'Requests per minute (optional)', name: 'limit', type: 'number', inputmode: 'numeric', required: false, hint: 'Between 10 and 6000. Leave empty for the default.' });
    const scopeBoxes = Object.entries(scopeCatalog).map(([id, description]) => ({ id, ...checkbox({ label: id, name: id, checked: true, hint: description }) }));
    const submit = button({ label: 'Issue key', kind: 'primary', onClick: () => form.requestSubmit() });
    const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
      e.preventDefault(); name.setError(''); limit.setError('');
      const scopes = scopeBoxes.filter((b) => b.input.checked).map((b) => b.id);
      if (scopes.length === 0) { name.setError('Choose at least one scope'); return; }
      await busy(submit, async () => {
        try {
          const r = await api.post(`${base}/api-keys`, { websiteId: site.id, name: name.input.value.trim(), environment: environment.select.value, scopes, ...(expiry.select.value ? { expiresInDays: Number(expiry.select.value) } : {}), ...(limit.input.value ? { rateLimitPerMinute: Number(limit.input.value) } : {}) });
          dialog.close(); toast({ title: 'API key issued' });
          await showSecretOnce({ title: 'Your new API key', description: `${r.key.name} for ${site.name} (${r.key.environment}).`, label: 'API key', secret: r.secret, note: 'Send it as a bearer token: Authorization: Bearer <key>. Keep it on your server, never in browser code.' });
          show();
        } catch (err) { if (!(err instanceof ApiError) || !applyFieldErrors(err, { name, limit })) name.setError(err.message); }
      });
    } }, h('div', { class: 'form-grid' }, name.el, environment.el, expiry.el, limit.el), h('div', { class: 'stack-sm' }, h('strong', null, 'Access'), h('div', { class: 'check-grid' }, ...scopeBoxes.map((b) => b.el))));
    const dialog = openModal({ title: `Issue an API key for ${site.name}`, content: form, wide: true, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
  }

  function rotateKey(key) {
    const grace = graceField('Old key');
    const submit = button({ label: 'Rotate key', kind: 'primary', onClick: async () => {
      await busy(submit, async () => {
        try {
          const r = await api.post(`${base}/api-keys/${key.id}/rotate`, { graceHours: Number(grace.select.value) });
          dialog.close();
          await showSecretOnce({ title: 'Your replacement API key', description: `${r.key.name} (${r.key.environment}).`, label: 'API key', secret: r.secret, note: Number(grace.select.value) > 0 ? 'The old key keeps working until the grace period ends.' : 'The old key no longer works.' });
          show();
        } catch (err) { fail('Could not rotate the key')(err); }
      });
    } });
    const dialog = openModal({ title: `Rotate ${key.name}`, description: 'A new key with the same access is issued. The old key is retired after the grace period.', content: grace.el, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
  }

  async function revokeKey(key) {
    if (!(await confirmDialog({ title: `Revoke ${key.name}?`, message: 'Requests using this key fail immediately. This cannot be undone; issue a new key if needed.', confirmLabel: 'Revoke key', danger: true }))) return;
    try { await api.post(`${base}/api-keys/${key.id}/revoke`, {}); toast({ title: 'Key revoked' }); } catch (e) { fail('Could not revoke the key')(e); }
    show();
  }

  // ---------------------------------------------------------------- webhooks
  async function webhooksTab(box) {
    const [endpoints, sites] = await Promise.all([api.get(`${base}/webhook-endpoints${envQuery()}`), api.get(`${base}/websites`)]);
    const addBtn = canHooks && sites.items.length > 0 && button({ label: 'Add endpoint', iconName: 'plus', kind: 'primary', onClick: () => addEndpoint(sites.items, endpoints.eventTypes) });
    if (sites.items.length === 0) { mount(box, h('div', { class: 'card' }, emptyState({ iconName: 'globe', title: 'Register a website first', text: 'Webhook endpoints belong to a website.', action: button({ label: 'Go to Websites and keys', onClick: () => goTo('websites') }) }))); return; }
    const siteName = (id) => sites.items.find((s) => s.id === id)?.name ?? 'Unknown';
    const intro = banner('info', 'Each event is signed with HMAC-SHA256 and sent to your endpoint. Verify the ', h('code', null, 'x-vap-signature'), ' header before you trust it, answer with a 2xx status quickly, and treat the event id as an idempotency key. See the Developer guide.');
    if (endpoints.items.length === 0) { mount(box, h('div', { class: 'stack' }, intro, h('div', { class: 'card' }, emptyState({ iconName: 'plug', title: 'No webhook endpoints', text: 'Add an endpoint to receive events such as order.confirmed and call.completed.', action: addBtn || undefined })))); return; }
    const endpointRow = (ep) => h('tr', null,
      h('td', null, h('div', { class: 'stack-sm' }, h('div', { class: 'url-text' }, ep.url), h('div', { class: 'row-wrap' }, envBadge(ep.environment), h('span', { class: 'faint' }, siteName(ep.websiteId)), ep.description && h('span', { class: 'faint' }, ep.description), h('span', { class: 'faint mono' }, `secret ${ep.signingHint}`)))),
      h('td', null, ep.eventTypes.includes('*') ? badge('All events', 'plain') : h('div', { class: 'chips' }, ...ep.eventTypes.map((t) => h('span', { class: 'chip' }, t)))),
      h('td', null, endpointStatus(ep)),
      h('td', { class: 'muted' }, ep.lastSuccessAt ? `Delivered ${timeAgo(ep.lastSuccessAt)}` : 'No delivery yet', ep.inFlight > 0 && h('div', { class: 'faint' }, `${ep.inFlight} in progress`)),
      h('td', { class: 'cell-actions' }, canHooks && h('div', { class: 'row-wrap' },
        ep.status !== 'disabled' && button({ label: 'Send test', size: 'sm', iconName: 'arrow', onClick: () => sendTest(ep) }),
        ep.status !== 'disabled' && button({ label: ep.status === 'paused' ? 'Resume' : 'Pause', size: 'sm', onClick: () => setStatus(ep, ep.status === 'paused' ? 'active' : 'paused') }),
        button({ label: 'Edit', size: 'sm', onClick: () => editEndpoint(ep, endpoints.eventTypes) }),
        ep.status !== 'disabled' && button({ label: 'Rotate secret', size: 'sm', onClick: () => rotateEndpointSecret(ep) }))));
    const head = h('thead', null, h('tr', null, h('th', null, 'Endpoint'), h('th', null, 'Events'), h('th', null, 'Status'), h('th', null, 'Last delivery'), h('th', null, h('span', { class: 'sr-only' }, 'Actions'))));
    const table = h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, head, h('tbody', null, ...endpoints.items.map(endpointRow))));
    mount(box, h('div', { class: 'stack' }, intro, addBtn && h('div', { class: 'row-wrap' }, addBtn), h('div', { class: 'card' }, table)));
  }

  function endpointStatus(ep) {
    if (ep.status === 'disabled') return h('div', { class: 'stack-sm' }, badge('Disabled', 'bad'), ep.pausedReason === 'endpoint_gone' && h('span', { class: 'faint' }, 'It answered 410 Gone'));
    if (ep.circuitOpenUntil) return h('div', { class: 'stack-sm' }, badge('Paused by safety stop', 'warn'), h('span', { class: 'faint' }, `Retries at ${formatDateTime(ep.circuitOpenUntil, tz)}`));
    if (ep.status === 'paused') return badge('Paused', 'warn');
    if (ep.consecutiveFailures >= 3) return h('div', { class: 'stack-sm' }, badge('Failing', 'bad'), h('span', { class: 'faint' }, `${ep.consecutiveFailures} failures in a row`));
    return badge('Active', 'ok');
  }

  function eventPicker(catalog, selected) {
    const all = checkbox({ label: 'All events', name: 'all', checked: selected.includes('*'), hint: 'Including events added in the future.' });
    const boxes = catalog.filter((t) => t !== '*').map((t) => ({ id: t, ...checkbox({ label: t, name: t, checked: selected.includes(t) }) }));
    const grid = h('div', { class: 'check-grid' }, ...boxes.map((b) => b.el));
    const sync = () => { boxes.forEach((b) => { b.input.disabled = all.input.checked; }); };
    all.input.addEventListener('change', sync); sync();
    return { el: h('div', { class: 'stack-sm' }, h('strong', null, 'Events to send'), all.el, grid), value: () => (all.input.checked ? ['*'] : boxes.filter((b) => b.input.checked).map((b) => b.id)) };
  }

  function addEndpoint(sites, catalog) {
    const website = selectField({ label: 'Website', name: 'websiteId', options: sites.map((s) => ({ value: s.id, label: s.name })), value: sites[0].id });
    const environment = selectField({ label: 'Environment', name: 'environment', value: state.env || 'test', options: [{ value: 'test', label: 'Test' }, { value: 'live', label: 'Live' }] });
    const url = field({ label: 'Endpoint URL', name: 'url', type: 'url', placeholder: 'https://shop.example.com/webhooks/ez-calling-ai', hint: 'Must be https and reachable from the internet.' });
    const description = field({ label: 'Description (optional)', name: 'description', required: false });
    const events = eventPicker(catalog, ['*']);
    const submit = button({ label: 'Add endpoint', kind: 'primary', onClick: () => form.requestSubmit() });
    const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
      e.preventDefault(); url.setError('');
      const eventTypes = events.value();
      if (eventTypes.length === 0) { url.setError('Choose at least one event'); return; }
      await busy(submit, async () => {
        try {
          const r = await api.post(`${base}/webhook-endpoints`, { websiteId: website.select.value, environment: environment.select.value, url: url.input.value.trim(), ...(description.input.value.trim() ? { description: description.input.value.trim() } : {}), eventTypes });
          dialog.close(); toast({ title: 'Endpoint added' });
          await showSecretOnce({ title: 'Webhook signing secret', description: shortUrl(r.endpoint.url, 70), label: 'Signing secret', secret: r.signingSecret, note: 'Use it to verify the x-vap-signature header of every event we send to this endpoint.' });
          show();
        } catch (err) { if (!(err instanceof ApiError) || !applyFieldErrors(err, { url })) url.setError(err.message); }
      });
    } }, h('div', { class: 'form-grid' }, website.el, environment.el), url.el, description.el, events.el);
    const dialog = openModal({ title: 'Add a webhook endpoint', description: 'We send signed events about calls and orders to this address.', content: form, wide: true, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
  }

  function editEndpoint(ep, catalog) {
    const url = field({ label: 'Endpoint URL', name: 'url', type: 'url', value: ep.url });
    const description = field({ label: 'Description (optional)', name: 'description', value: ep.description ?? '', required: false });
    const events = eventPicker(catalog, ep.eventTypes);
    const enabled = ep.status === 'disabled' ? checkbox({ label: 'Enable this endpoint again', name: 'enable' }) : null;
    const submit = button({ label: 'Save', kind: 'primary', onClick: () => form.requestSubmit() });
    const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
      e.preventDefault(); url.setError('');
      await busy(submit, async () => {
        try {
          await api.patch(`${base}/webhook-endpoints/${ep.id}`, { url: url.input.value.trim(), description: description.input.value.trim(), eventTypes: events.value(), ...(enabled?.input.checked ? { status: 'active' } : {}) });
          dialog.close(); toast({ title: 'Endpoint updated' }); show();
        } catch (err) { if (!(err instanceof ApiError) || !applyFieldErrors(err, { url })) url.setError(err.message); }
      });
    } }, url.el, description.el, events.el, enabled?.el, ep.status !== 'disabled' && h('div', { class: 'danger-zone' }, button({ label: 'Disable endpoint', kind: 'danger', onClick: () => disable() })));
    async function disable() {
      if (!(await confirmDialog({ title: 'Disable this endpoint?', message: 'Waiting deliveries are cancelled and nothing more is sent here until you enable it again.', confirmLabel: 'Disable', danger: true }))) return;
      dialog.close(); await setStatus(ep, 'disabled');
    }
    const dialog = openModal({ title: 'Edit endpoint', content: form, wide: true, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
  }

  async function setStatus(ep, status) {
    try { await api.patch(`${base}/webhook-endpoints/${ep.id}`, { status }); toast({ title: status === 'paused' ? 'Endpoint paused' : status === 'active' ? 'Endpoint resumed' : 'Endpoint disabled' }); } catch (e) { fail('Could not change the endpoint')(e); }
    show();
  }

  function rotateEndpointSecret(ep) {
    const grace = graceField();
    const submit = button({ label: 'Rotate secret', kind: 'primary', onClick: async () => {
      await busy(submit, async () => {
        try {
          const r = await api.post(`${base}/webhook-endpoints/${ep.id}/rotate-secret`, { graceHours: Number(grace.select.value) });
          dialog.close();
          await showSecretOnce({ title: 'New webhook signing secret', description: shortUrl(ep.url, 70), label: 'Signing secret', secret: r.signingSecret, note: Number(grace.select.value) > 0 ? 'During the grace period every event carries two signatures, so either secret verifies it.' : undefined });
          show();
        } catch (err) { fail('Could not rotate the secret')(err); }
      });
    } });
    const dialog = openModal({ title: 'Rotate the webhook signing secret', description: shortUrl(ep.url, 70), content: grace.el, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
  }

  function sendTest(ep) {
    const types = ['integration.test', 'call.scheduled', 'call.started', 'call.completed', 'call.failed', 'order.confirmed', 'order.cancellation_requested', 'agent.requested', 'callback.scheduled', 'workflow.completed'];
    const type = selectField({ label: 'Event to send', name: 'eventType', value: 'integration.test', options: types.map((t) => ({ value: t, label: t === 'integration.test' ? 'integration.test (simple ping)' : `${t} (sample data)` })) });
    const result = h('div', { class: 'stack' });
    const submit = button({ label: 'Send test event', kind: 'primary', onClick: async () => {
      await busy(submit, async () => {
        try {
          const r = await api.post(`${base}/webhook-endpoints/${ep.id}/test`, { eventType: type.select.value });
          const attempt = r.attempts[0];
          const ok = r.delivery.status === 'delivered';
          mount(result, banner(ok ? 'ok' : 'bad', h('strong', null, ok ? 'Delivered. ' : 'Not delivered. '), ok ? `Your endpoint answered HTTP ${attempt.statusCode} in ${attempt.durationMs} ms.` : (attempt?.error ?? `Your endpoint answered HTTP ${attempt?.statusCode}.`)),
            kvList([['Outcome', attempt?.outcome], ['HTTP status', attempt?.statusCode ?? 'none'], ['Duration', attempt ? `${attempt.durationMs} ms` : null], ['Response', attempt?.responseExcerpt]]),
            h('strong', null, 'Payload sent'), jsonBlock(r.payload));
        } catch (err) { mount(result, banner('bad', err.message)); }
      });
    } });
    const dialog = openModal({ title: 'Send a test event', description: `${shortUrl(ep.url, 70)}. The event is signed like a real one and marked as a test. A test is never retried.`, content: h('div', { class: 'stack' }, type.el, result), wide: true, actions: [button({ label: 'Close', onClick: () => { dialog.close(); show(); } }), submit] });
  }

  // ---------------------------------------------------------------- deliveries
  async function deliveriesTab(box) {
    const [current, disabled] = await Promise.all([api.get(`${base}/webhook-endpoints${envQuery()}`), api.get(`${base}/webhook-endpoints${envQuery() ? `${envQuery()}&` : '?'}status=disabled`)]);
    const endpoints = { items: [...current.items, ...disabled.items] };
    const filters = { endpointId: '', status: '', eventType: '' };
    let cursor = null; let rows = []; let summary = null;
    const table = h('div');
    const tiles = h('div', { class: 'grid grid-4' });
    const endpointFor = (id) => endpoints.items.find((e) => e.id === id);
    const query = (extra = '') => {
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v);
      if (state.env) p.set('environment', state.env);
      if (cursor) p.set('cursor', cursor);
      p.set('limit', '25');
      return `?${p.toString()}${extra}`;
    };
    async function load(reset) {
      if (reset) { cursor = null; rows = []; }
      const r = await api.get(`${base}/webhook-deliveries${query()}`);
      rows = rows.concat(r.items); cursor = r.nextCursor; summary = r.summary;
      draw();
    }
    function draw() {
      const tile = (label, value, note) => h('div', { class: 'card tile' }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), h('div', { class: 'note' }, note));
      mount(tiles, tile('Delivered', summary.delivered, 'Last 24 hours'), tile('In progress', summary.pending, 'Waiting or sending'), tile('Retrying', summary.retrying, 'Will try again'), tile('Failed', summary.dead, 'Used all attempts'));
      if (rows.length === 0) { mount(table, emptyState({ iconName: 'inbox', title: 'No deliveries', text: 'Events appear here after the platform sends them to a webhook endpoint. Use Send test on the Webhooks tab to try it.' })); return; }
      mount(table, h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
        h('thead', null, h('tr', null, h('th', null, 'Event'), h('th', null, 'Endpoint'), h('th', null, 'Status'), h('th', null, 'Attempts'), h('th', null, 'Result'), h('th', null, 'When'), h('th', null, h('span', { class: 'sr-only' }, 'Actions')))),
        h('tbody', null, ...rows.map((d) => h('tr', null,
          h('td', null, h('div', { class: 'stack-sm' }, h('code', null, d.eventType), h('div', { class: 'row-wrap' }, envBadge(d.environment), d.isTest && badge('Test', 'plain'), d.replayOf && badge('Replay', 'info')))),
          h('td', { class: 'url-text' }, shortUrl(endpointFor(d.endpointId)?.url ?? 'Removed endpoint', 40)),
          h('td', null, statusBadge(DELIVERY_STATUS_KIND, d.status), d.status === 'retrying' && d.nextAttemptAt && h('div', { class: 'faint' }, `Next ${timeAgo(d.nextAttemptAt) === 'just now' ? 'now' : formatDateTime(d.nextAttemptAt, tz)}`)),
          h('td', { class: 'num' }, `${d.attemptCount} of ${d.maxAttempts}`),
          h('td', { class: 'muted' }, d.lastStatusCode ? `HTTP ${d.lastStatusCode}` : d.lastError ?? '-'),
          h('td', { class: 'muted' }, timeAgo(d.createdAt)),
          h('td', { class: 'cell-actions' }, h('div', { class: 'row-wrap' }, button({ label: 'Details', size: 'sm', onClick: () => details(d) }), canHooks && ['dead', 'delivered', 'cancelled'].includes(d.status) && endpointFor(d.endpointId)?.status !== 'disabled' && button({ label: 'Replay', size: 'sm', onClick: () => replay(d) })))))))),
      cursor && loadMoreRow(() => load(false).catch(fail('Could not load more'))));
    }
    async function details(d) {
      const r = await api.get(`${base}/webhook-deliveries/${d.id}`).catch((e) => { fail('Could not load the delivery')(e); return null; });
      if (!r) return;
      const dialog = openModal({
        title: `${r.delivery.eventType}`, description: `Delivery ${r.delivery.id}`, wide: true,
        content: h('div', { class: 'stack' },
          kvList([['Status', statusBadge(DELIVERY_STATUS_KIND, r.delivery.status)], ['Event id', h('code', null, r.delivery.eventId)], ['Attempts', `${r.delivery.attemptCount} of ${r.delivery.maxAttempts}`], ['Created', formatDateTime(r.delivery.createdAt, tz)], ['Last error', r.delivery.lastError]]),
          h('strong', null, 'Attempts'),
          r.attempts.length === 0 ? h('p', { class: 'muted' }, 'No attempt has been made yet.') : h('ul', { class: 'timeline' }, ...r.attempts.map((a) => h('li', { class: a.outcome === 'success' ? '' : 't-bad' }, h('div', { class: 't-title' }, `Attempt ${a.attemptNo}: ${a.outcome === 'success' ? 'delivered' : a.outcome.replace('_', ' ')}${a.statusCode ? ` (HTTP ${a.statusCode})` : ''}`), h('div', { class: 't-sub' }, `${formatDateTime(a.startedAt, tz)}, ${a.durationMs} ms${a.error ? `. ${a.error}` : ''}${a.responseExcerpt ? `. Response: ${a.responseExcerpt}` : ''}`)))),
          h('strong', null, 'Payload'), jsonBlock(r.payload)),
        actions: [button({ label: 'Close', onClick: () => dialog.close() })],
      });
    }
    async function replay(d) {
      if (!(await confirmDialog({ title: 'Replay this event?', message: 'The same event, with the same event id, is sent again to the same endpoint. If your system already handled it, it should ignore the repeat.', confirmLabel: 'Replay' }))) return;
      try { await api.post(`${base}/webhook-deliveries/${d.id}/replay`, {}); toast({ title: 'Replay queued' }); } catch (e) { fail('Could not replay')(e); return; }
      load(true);
    }
    const typeOptions = [{ value: '', label: 'All events' }, ...['integration.test', 'call.scheduled', 'call.started', 'call.completed', 'call.failed', 'order.confirmed', 'order.cancellation_requested', 'agent.requested', 'callback.scheduled', 'workflow.completed'].map((t) => ({ value: t, label: t }))];
    const toolbar = h('div', { class: 'toolbar' },
      selectField({ label: 'Endpoint', name: 'endpointId', small: true, value: '', options: [{ value: '', label: 'All endpoints' }, ...endpoints.items.map((e) => ({ value: e.id, label: shortUrl(e.url, 44) }))], onChange: (v) => { filters.endpointId = v; load(true); } }).el,
      selectField({ label: 'Status', name: 'status', small: true, value: '', options: [{ value: '', label: 'All statuses' }, ...['delivered', 'pending', 'retrying', 'dead', 'cancelled'].map((s) => ({ value: s, label: s === 'dead' ? 'Failed' : s.charAt(0).toUpperCase() + s.slice(1) }))], onChange: (v) => { filters.status = v; load(true); } }).el,
      selectField({ label: 'Event type', name: 'eventType', small: true, value: '', options: typeOptions, onChange: (v) => { filters.eventType = v; load(true); } }).el,
      h('div', { class: 'spacer' }), button({ label: 'Refresh', size: 'sm', onClick: () => load(true).catch(fail('Could not refresh')) }));
    mount(box, h('div', { class: 'stack' }, tiles, h('div', { class: 'card' }, toolbar, table)));
    await load(true);
  }

  // ---------------------------------------------------------------- developer guide
  async function developerTab(box) {
    const cat = await api.get(`${base}/integrations/catalog`);
    const section = (title, ...content) => h('div', { class: 'card card-pad doc-section' }, h('h3', null, title), ...content);
    const eventTable = (list) => h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Event'), h('th', null, 'When it happens'))), h('tbody', null, ...list.map((e) => h('tr', null, h('td', null, h('code', null, e.type)), h('td', { class: 'muted' }, e.description))))));
    mount(box, h('div', { class: 'stack' },
      section('Connect in five minutes',
        h('p', { class: 'muted' }, `Base address: ${cat.basePath}. Send every request over https with your API key as a bearer token. The key decides the workspace and the environment (test or live), so there is nothing else to configure.`),
        codeBlock(SEND_ORDER_CURL, 'Create an order'),
        h('p', { class: 'muted' }, 'Send an Idempotency-Key header with every write. If a request is retried, you get the original result back instead of a second order. Send only what a call needs: unknown fields are refused.')),
      section('Endpoints', h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Method'), h('th', null, 'Path'), h('th', null, 'Scope'), h('th', null, 'Purpose'))),
        h('tbody', null, ...cat.endpoints.map((e) => h('tr', null, h('td', null, badge(e.method, e.method === 'GET' ? 'info' : 'accent')), h('td', null, h('code', null, e.path)), h('td', null, h('code', null, e.scope)), h('td', { class: 'muted' }, e.summary))))))),
      section('Events you can send', h('p', { class: 'muted' }, `Use POST /events with the standard envelope: event_id, event_type, occurred_at, schema_version (${cat.currentSchemaVersion}), optional correlation_id and external_entity_id, and data.`), eventTable(cat.inboundEvents)),
      section('Events we send you', eventTable(cat.outboundEvents.filter((e) => e.type !== 'integration.test')),
        ...cat.outboundEvents.slice(0, 4).map((e) => h('details', { class: 'doc-details' }, h('summary', null, icon('arrow', { size: 14 }), `Example data for ${e.type}`), h('div', { class: 'doc-body' }, jsonBlock({ id: 'evt_a1b2c3d4e5f6', type: e.type, schema_version: cat.currentSchemaVersion, created_at: '2026-11-22T10:00:00.000Z', environment: 'live', test: false, data: e.sample })))),
        h('p', { class: 'muted' }, 'The outcome the telephone network reported and what the customer chose are separate fields. A cancellation request is not a cancellation: the order stays as it is until you decide.')),
      section('Verify every webhook',
        h('p', { class: 'muted' }, `Each delivery carries ${cat.signature.header}: ${cat.signature.format}. The signature is ${cat.signature.algorithm} over the timestamp, a dot, and the raw request body. Reject requests older than ${cat.signature.toleranceSeconds / 60} minutes. While a secret is being rotated, two signatures are sent; accept either.`),
        codeBlock(VERIFY_NODE, 'Node.js'), codeBlock(VERIFY_PYTHON, 'Python'), codeBlock(VERIFY_PHP, 'PHP'),
        h('p', { class: 'muted' }, 'Answer with a 2xx status within 10 seconds. Anything else is retried with growing delays, then listed under Needs attention. The same event can arrive more than once, so ignore an event id you have already handled.')),
      section('Optional: sign the requests you send', h('p', { class: 'muted' }, 'Turn on "Require signed requests" for a website and every request must carry a signature made with that website signing secret, using the same scheme.'), codeBlock(SIGN_REQUEST_NODE, 'Node.js')),
      section('Limits and good practice', h('ul', { class: 'stack-sm' },
        h('li', null, 'Test keys never place real calls. Use them for development and integration tests.'),
        h('li', null, 'Keys have a per-minute rate limit. A 429 answer includes Retry-After in seconds.'),
        h('li', null, 'Events are accepted up to 10 minutes ahead of our clock. Keep your server time correct.'),
        h('li', null, 'If an update arrives before its order, you get a retryable 409. Send order.created first, then retry.'),
        h('li', null, 'Keep API keys on your server. Browser requests from other sites are refused.'))),
    ));
  }

  show();
}
