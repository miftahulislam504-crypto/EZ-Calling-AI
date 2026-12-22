// Developer portal: how a website connects. The endpoint reference is built from the live API description, so it cannot drift from the API.
import { h } from './lib/h.js';
import { OUTBOUND_EVENTS, OUTBOUND_SAMPLES } from '/shared/contracts/index.mjs';
import { VERIFY_NODE, VERIFY_PYTHON, VERIFY_PHP, SEND_ORDER_CURL, SDK_NODE, SDK_PYTHON, SDK_PHP } from './lib/snippets.js';

const main = document.getElementById('main');
const nav = document.getElementById('nav');
const get = async (path) => { const r = await fetch(`/api/v1${path}`, { cache: 'no-store' }); if (!r.ok) throw new Error(`${path} answered ${r.status}`); return r.json(); };
const code = (text) => h('pre', { class: 'code' }, text);
const section = (id, title, ...children) => h('section', { id }, h('h2', null, title), ...children);
const SAMPLE_ORDER = { order_id: 'ORD-10001', customer: { name: 'Customer Name', phone: '01711000000', language: 'bn' }, items: [{ name: 'Product A', quantity: 2 }], total_amount: 1200, currency: 'BDT', status: 'PENDING' };

function endpoint(path, method, op) {
  const params = op.parameters?.length ? h('table', { class: 'table' }, h('thead', null, h('tr', null, ...['Name', 'In', 'Type', 'Required'].map((c) => h('th', null, c)))), h('tbody', null, ...op.parameters.map((p) => h('tr', null, h('td', null, h('code', null, p.name)), h('td', null, p.in), h('td', null, p.type), h('td', null, p.required ? 'Yes' : 'No'))))) : null;
  return h('details', { class: 'endpoint', 'data-testid': `endpoint-${method}-${path}` },
    h('summary', null, h('span', { class: 'method' }, method.toUpperCase()), h('code', null, `/api/v1${path}`), h('span', { class: 'muted' }, op.summary)),
    h('div', null, h('p', null, h('strong', null, 'Authentication: '), op.authentication, op.scope ? ` (scope ${op.scope})` : ''), op.idempotency ? h('p', null, 'Send an ', h('code', null, 'Idempotency-Key'), ' header. Repeating a request with the same key never repeats its effect.') : null, params, op.requestBody ? h('div', null, h('strong', null, 'Request body (JSON schema)'), code(JSON.stringify(op.requestBody, null, 2))) : null));
}

function snippetTabs(items) {
  const body = h('div'); const bar = h('div', { class: 'row-wrap' });
  const show = (i) => { body.replaceChildren(code(items[i][1])); [...bar.children].forEach((b, j) => b.classList.toggle('btn-primary', j === i)); };
  items.forEach(([label], i) => bar.append(h('button', { class: 'btn btn-sm', type: 'button', onClick: () => show(i) }, label)));
  show(0);
  return h('div', { class: 'stack-sm' }, bar, body);
}

function tryIt(spec) {
  const entries = Object.entries(spec.paths).flatMap(([path, ops]) => Object.entries(ops).filter(([, o]) => o.authentication?.startsWith('API key')).map(([method]) => ({ path, method })));
  const select = h('select', { class: 'input', 'aria-label': 'Endpoint' }, ...entries.map((e, i) => h('option', { value: String(i) }, `${e.method.toUpperCase()} /api/v1${e.path}`)));
  const key = h('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: 'vap_test_...', 'aria-label': 'API key' });
  const idem = h('input', { class: 'input', placeholder: 'order-10001-created', 'aria-label': 'Idempotency key' });
  const body = h('textarea', { class: 'input', rows: 10, spellcheck: 'false', 'aria-label': 'Request body' });
  const out = h('div', { class: 'stack-sm', 'aria-live': 'polite' });
  const fill = () => { const e = entries[Number(select.value)]; body.value = e.method === 'get' ? '' : JSON.stringify(e.path === '/orders' ? SAMPLE_ORDER : { event_id: 'evt_10001', event_type: 'order.created', occurred_at: new Date().toISOString(), schema_version: '1.0', data: SAMPLE_ORDER }, null, 2); };
  select.addEventListener('change', fill); fill();
  const send = h('button', { class: 'btn btn-primary', type: 'button', onClick: async () => {
    const e = entries[Number(select.value)];
    const headers = { Authorization: `Bearer ${key.value.trim()}` }; if (e.method !== 'get') headers['Content-Type'] = 'application/json'; if (idem.value) headers['Idempotency-Key'] = idem.value;
    out.replaceChildren(h('p', { class: 'muted' }, 'Sending...'));
    try {
      const r = await fetch(`/api/v1${e.path}`, { method: e.method.toUpperCase(), headers, body: e.method === 'get' ? undefined : body.value, credentials: 'omit' });
      const text = await r.text(); let pretty = text; try { pretty = JSON.stringify(JSON.parse(text), null, 2); } catch { /* not JSON */ }
      out.replaceChildren(h('p', null, h('strong', null, `${r.status} ${r.statusText}`)), code(pretty));
    } catch (err) { out.replaceChildren(h('p', { class: 'muted' }, `The request did not complete: ${err.message}`)); }
  } }, 'Send request');
  return h('div', { class: 'card card-pad stack' }, h('p', { class: 'muted' }, 'Use a test key. The key stays in this page and is sent only with the request. Nothing is stored.'),
    h('div', { class: 'grid grid-2' }, h('label', { class: 'field' }, h('span', { class: 'label' }, 'Endpoint'), select), h('label', { class: 'field' }, h('span', { class: 'label' }, 'API key'), key), h('label', { class: 'field' }, h('span', { class: 'label' }, 'Idempotency key (optional)'), idem)),
    h('label', { class: 'field' }, h('span', { class: 'label' }, 'Request body'), body), h('div', null, send), out);
}

async function build() {
  const [spec, log, plans, sdks] = await Promise.all([get('/public/openapi.json'), get('/public/changelog'), get('/public/plans'), get('/public/sdks')]);
  const apiPaths = Object.entries(spec.paths).flatMap(([path, ops]) => Object.entries(ops).filter(([, o]) => o.authentication?.startsWith('API key')).map(([method, op]) => [path, method, op]));
  const publicPaths = Object.entries(spec.paths).flatMap(([path, ops]) => Object.entries(ops).filter(([, o]) => o.authentication === 'None').map(([method, op]) => [path, method, op]));
  const sections = [
    ['start', 'Quickstart'], ['auth', 'Authentication'], ['api', 'Endpoints'], ['webhooks', 'Webhook events'], ['signing', 'Verify signatures'], ['sdks', 'SDKs'], ['errors', 'Errors'], ['try', 'Try it'], ['changelog', 'Changelog'], ['plans', 'Plans and limits'],
  ];
  nav.replaceChildren(h('strong', { class: 'faint' }, 'Developer portal'), ...sections.map(([id, label]) => h('a', { href: `#${id}` }, label)), h('a', { href: '/status.html' }, 'Platform status'), h('a', { href: '/' }, 'Open the dashboard'));
  main.replaceChildren(
    h('header', { class: 'stack-sm' }, h('h1', null, 'Connect your website'), h('p', { class: 'muted' }, `API version ${spec.version}. Send orders and events, and receive call results as signed webhooks. Everything here is also available in the test environment, which is free and never places a real call.`)),
    section('start', 'Quickstart', h('ol', { class: 'plan-list' }, h('li', null, 'In the dashboard, open Integrations and register your website.'), h('li', null, 'Create an API key in the test environment and copy it once. It starts with vap_test_.'), h('li', null, 'Send an order with the example below.'), h('li', null, 'Open Calls in the dashboard to see the scheduled call, then add a webhook endpoint to receive results.'), h('li', null, 'Get the business verified and create a live key when you are ready.')), code(SEND_ORDER_CURL)),
    section('auth', 'Authentication', h('p', null, 'Send the key as ', h('code', null, 'Authorization: Bearer <key>'), '. A key belongs to one website and one environment. A test key can never reach live data, and the reverse. Keys can be rotated and revoked in the dashboard. Requests must use HTTPS. Signing requests with your signing secret is optional unless you turn on required signatures for the website.')),
    section('api', 'Endpoints', ...apiPaths.map(([p, m, o]) => endpoint(p, m, o)), h('h3', null, 'Public data'), ...publicPaths.map(([p, m, o]) => endpoint(p, m, o))),
    section('webhooks', 'Webhook events', h('p', null, 'We send these events to your webhook endpoint as a signed POST. Delivery is retried with exponential backoff; use the event id to ignore repeats.'),
      h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Event'), h('th', null, 'Meaning'))), h('tbody', null, ...Object.entries(OUTBOUND_EVENTS).map(([k, d]) => h('tr', null, h('td', null, h('code', null, k)), h('td', null, d))))),
      h('h3', null, 'Sample payload'), code(JSON.stringify({ id: 'evt_sample', type: 'call.completed', created_at: '2026-11-22T11:01:00Z', data: OUTBOUND_SAMPLES['call.completed'] }, null, 2))),
    section('signing', 'Verify signatures', h('p', null, 'Every webhook carries a timestamped HMAC signature. Reject anything older than five minutes or with a signature that does not match the raw request body.'), snippetTabs([['Node.js', VERIFY_NODE], ['Python', VERIFY_PYTHON], ['PHP', VERIFY_PHP]])),
    section('sdks', 'SDKs', h('p', null, sdks.note),
      h('table', { class: 'table' }, h('thead', null, h('tr', null, ...['Language', 'Package', 'Version', 'Needs', 'Install', 'Run against the platform'].map((c) => h('th', null, c)))), h('tbody', null, ...sdks.items.map((x) => h('tr', { 'data-testid': `sdk-${x.id}` }, h('td', null, h('strong', null, x.name)), h('td', null, h('code', null, x.packageName)), h('td', null, x.version), h('td', null, x.requires), h('td', null, h('code', null, x.install)), h('td', null, x.tested ? 'Yes, in the project tests' : 'Not yet')))),
      ),
      h('h3', null, 'What every SDK does'), h('ul', { class: 'plan-list' }, ...sdks.features.map((f) => h('li', null, f))), h('h3', null, 'Example'), snippetTabs([['Node.js', SDK_NODE], ['Python', SDK_PYTHON], ['PHP', SDK_PHP]]),
      h('h3', null, 'Versioning of the SDKs'), h('ul', { class: 'plan-list' }, ...sdks.policy.map((p) => h('li', null, p)))),
    section('errors', 'Errors', h('p', null, 'Errors share one shape: ', h('code', null, '{ "error": { "code", "message", "correlationId", "details" } }'), '. Quote the correlation id when you contact support. A 429 answer carries a Retry-After header.'),
      h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Code'), h('th', null, 'Status'), h('th', null, 'Meaning'))), h('tbody', null, ...Object.entries(spec.errors).map(([c, e]) => h('tr', null, h('td', null, h('code', null, c)), h('td', null, String(e.status)), h('td', null, e.title)))))),
    section('try', 'Try it', tryIt(spec)),
    section('changelog', 'Changelog and versioning', ...log.entries.map((e) => h('div', { class: 'card card-pad stack-sm' }, h('strong', null, `${e.version}  `, h('span', { class: 'muted' }, e.date)), h('ul', { class: 'plan-list' }, ...e.changes.map((c) => h('li', null, c))))), h('h3', null, 'Versioning policy'), h('ul', { class: 'plan-list' }, ...log.policy.map((p) => h('li', null, p)))),
    section('plans', 'Plans and limits', h('p', { class: 'muted' }, `Prices are in ${plans.currency} per month and exclude tax.`), h('table', { class: 'table' }, h('thead', null, h('tr', null, ...['Plan', 'Price', 'Call attempts', 'Connected minutes', 'Websites', 'Team members'].map((c) => h('th', null, c)))), h('tbody', null, ...plans.items.map((p) => h('tr', null, h('td', null, h('strong', null, p.name)), h('td', null, `${(p.priceMinor / 100).toLocaleString('en-US')}`), h('td', null, String(p.included.call_attempts ?? 'Unlimited')), h('td', null, String(p.included.connected_minutes ?? 'Unlimited')), h('td', null, String(p.limits.websites ?? 'Unlimited')), h('td', null, String(p.limits.seats ?? 'Unlimited'))))))));
}
build().catch((e) => main.replaceChildren(h('p', null, `The developer portal could not load: ${e.message}`)));
