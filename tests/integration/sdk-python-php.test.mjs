import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { promisify } from 'node:util';
import { startTestApp } from '../helpers/test-app.mjs';
import { mfaOff, sampleOrder, setupIntegration } from '../helpers/integration-fixtures.mjs';
import { SDKS } from '../../packages/contracts/src/index.mjs';
import { buildSignatureHeader } from '../../sdks/node/src/index.mjs';

const run = promisify(execFile);
const hasPython = spawnSync('python3', ['--version']).status === 0;
const hasPhp = spawnSync('php', ['--version']).status === 0;
const root = new URL('../../', import.meta.url).pathname;

/** Run a Python program that uses the SDK. The program prints one JSON document; the API runs in this process, so the call must be asynchronous. */
async function python(program, cfg) {
  const { stdout } = await run('python3', ['-c', `import sys, json, os\nsys.path.insert(0, ${JSON.stringify(`${root}sdks/python`)})\ncfg = json.loads(os.environ['SDK_CFG'])\n${program}`], { env: { ...process.env, SDK_CFG: JSON.stringify(cfg) }, timeout: 60_000 });
  return JSON.parse(stdout.trim().split('\n').at(-1));
}

test('the Python SDK sends an order, reads it back, repeats a write safely and raises typed errors', { skip: !hasPython && 'python3 is not installed' }, async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const s = await setupIntegration(t);
    const cfg = { base: t.base, key: s.apiKey, now: t.clock.nowMs() / 1000, order: sampleOrder({ order_id: 'PY-1', customer: { name: 'Rina', phone: '+8801712345680', language: 'ctg' } }) };
    const out = await python(`
from ez_calling_ai import Client, ValidationError, NotFoundError, AuthenticationError
c = Client(api_key=cfg['key'], base_url=cfg['base'], max_retries=0, now=lambda: cfg['now'])
r = {}
r['health'] = c.integrations.health()['status']
a = c.orders.create(cfg['order'], idempotency_key='py-key-1')
b = c.orders.create(cfg['order'], idempotency_key='py-key-1')
r['created'] = [a['duplicate'], b['duplicate'], a['order']['orderId']]
r['read'] = c.orders.get('PY-1')['order']['customer']['language']
r['cancel'] = c.orders.cancel('PY-1', reason='Asked', mode='requested')['eventType']
r['event'] = [c.events.send('order.updated', {'order_id': 'PY-1', 'status': 'processing'}, event_id='evt_py_1')['duplicate'], c.events.send('order.updated', {'order_id': 'PY-1', 'status': 'processing'}, event_id='evt_py_1')['duplicate']]
try:
    c.orders.create({**cfg['order'], 'total_amount': 'x'})
except ValidationError as e:
    r['validation'] = [e.status, e.code, e.details[0]['path'], str(e.correlation_id).startswith('cor_')]
try:
    c.orders.get('NOPE')
except NotFoundError as e:
    r['notfound'] = e.status
try:
    Client(api_key='wrong', base_url=cfg['base'], max_retries=0).integrations.health()
except AuthenticationError as e:
    r['auth'] = e.status
print(json.dumps(r))
`, cfg);
    assert.equal(out.health, 'ok'); assert.deepEqual(out.created, [false, true, 'PY-1']); assert.equal(out.read, 'ctg');
    assert.equal(out.cancel, 'order.cancellation_requested'); assert.deepEqual(out.event, [false, true]);
    assert.deepEqual(out.validation, [422, 'VALIDATION_FAILED', 'total_amount', true]); assert.equal(out.notfound, 404); assert.equal(out.auth, 401);
    assert.equal(t.app.core.db.table('orders').find((o) => o.external_order_id === 'PY-1').length, 1);
  } finally { await t.close(); }
});

test('the Python SDK signs requests for a website that requires them', { skip: !hasPython && 'python3 is not installed' }, async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const s = await setupIntegration(t);
    assert.equal((await s.owner.client.patch(`/businesses/${s.businessId}/websites/${s.websiteId}`, { requireSignedEvents: true })).status, 200);
    const cfg = { base: t.base, key: s.apiKey, secret: s.signingSecret, now: t.clock.nowMs() / 1000, order: sampleOrder({ order_id: 'PY-2', customer: { name: 'Rina Begum', phone: '+8801712345681', language: 'bn' } }) };
    const out = await python(`
from ez_calling_ai import Client, AuthenticationError
r = {}
try:
    Client(api_key=cfg['key'], base_url=cfg['base'], max_retries=0, now=lambda: cfg['now']).orders.create(cfg['order'])
except AuthenticationError as e:
    r['unsigned'] = e.status
r['signed'] = Client(api_key=cfg['key'], base_url=cfg['base'], signing_secret=cfg['secret'], max_retries=0, now=lambda: cfg['now']).orders.create(cfg['order'])['duplicate']
print(json.dumps(r))
`, cfg);
    assert.equal(out.unsigned, 401); assert.equal(out.signed, false);
  } finally { await t.close(); }
});

test('the Python SDK retries with one idempotency key and reads webhooks signed by the platform side', { skip: !hasPython && 'python3 is not installed' }, async () => {
  const seen = [];
  const server = createServer((req, res) => {
    const chunks = []; req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      seen.push({ headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
      const n = seen.length;
      if (n === 1) { res.writeHead(503, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE', message: 'busy' } })); return; }
      if (n === 2) { res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '3' }); res.end(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'slow', details: { retryAfterSeconds: 3 } } })); return; }
      res.writeHead(201, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id: 'ok', duplicate: false }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const body = JSON.stringify({ event: 'call.completed' }); const ts = 1_800_000_000;
    const cfg = { base: `http://127.0.0.1:${server.address().port}`, order: sampleOrder(), header: buildSignatureHeader('whsec_a', body, ts), body, ts };
    const out = await python(`
from ez_calling_ai import Client, verify_webhook_signature, construct_webhook_event, SignatureVerificationError, build_signature_header
delays = []
c = Client(api_key='k', base_url=cfg['base'], signing_secret='whsec_x', max_retries=3, sleep=delays.append, rng=lambda: 0.5)
res = c.orders.create(cfg['order'])
r = {'id': res['id'], 'delays': delays}
now = cfg['ts'] + 10
r['valid'] = verify_webhook_signature(cfg['body'], cfg['header'], secret='whsec_a', now=now)['valid']
r['bytes'] = verify_webhook_signature(cfg['body'].encode(), cfg['header'], secrets=['whsec_z', 'whsec_a'], now=now)['valid']
r['tampered'] = verify_webhook_signature(cfg['body'] + ' ', cfg['header'], secret='whsec_a', now=now)['reason']
r['expired'] = verify_webhook_signature(cfg['body'], cfg['header'], secret='whsec_a', now=cfg['ts'] + 400)['reason']
r['event'] = construct_webhook_event(cfg['body'], cfg['header'], secret='whsec_a', now=now)
try:
    construct_webhook_event(cfg['body'], cfg['header'], secret='whsec_b', now=now)
except SignatureVerificationError as e:
    r['rejected'] = e.code
r['own_header'] = build_signature_header('whsec_a', cfg['body'], cfg['ts']) == cfg['header']
print(json.dumps(r))
`, cfg);
    assert.equal(out.id, 'ok'); assert.equal(seen.length, 3);
    assert.equal(new Set(seen.map((s) => s.headers['idempotency-key'])).size, 1); assert.equal(out.delays[1], 3);
    assert.equal(out.valid, true); assert.equal(out.bytes, true); assert.equal(out.tampered, 'no_matching_signature'); assert.equal(out.expired, 'timestamp_out_of_tolerance');
    assert.deepEqual(out.event, { event: 'call.completed' }); assert.equal(out.rejected, 'no_matching_signature'); assert.equal(out.own_header, true, 'both SDKs build the same header');
  } finally { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); }
});

test('the three SDKs carry the version of the catalog and the same contract', () => {
  const node = JSON.parse(readFileSync(`${root}sdks/node/package.json`, 'utf8'));
  const py = readFileSync(`${root}sdks/python/pyproject.toml`, 'utf8'); const pyCode = readFileSync(`${root}sdks/python/ez_calling_ai/client.py`, 'utf8');
  const php = JSON.parse(readFileSync(`${root}sdks/php/composer.json`, 'utf8')); const phpCode = readFileSync(`${root}sdks/php/src/Client.php`, 'utf8');
  const nodeCode = readFileSync(`${root}sdks/node/src/index.mjs`, 'utf8');
  const by = Object.fromEntries(SDKS.map((s) => [s.id, s]));
  assert.equal(node.version, by.node.version); assert.equal(node.name, by.node.packageName); assert.match(py, new RegExp(`version = "${by.python.version}"`)); assert.match(py, new RegExp(`name = "${by.python.packageName}"`));
  assert.equal(php.version, by.php.version); assert.equal(php.name, by.php.packageName);
  assert.match(nodeCode, new RegExp(`VERSION = '${by.node.version}'`)); assert.match(pyCode, new RegExp(`VERSION = "${by.python.version}"`)); assert.match(phpCode, new RegExp(`VERSION = '${by.php.version}'`));
  for (const code of [nodeCode, pyCode, phpCode]) {
    for (const piece of ['/api/', '/orders', '/events', '/integrations/health', '/cancel']) assert.ok(code.includes(piece), `every SDK knows ${piece}`);
    assert.match(code, /[Ii]dempotency-[Kk]ey/); assert.match(code, /429/); assert.match(code, /503/);
  }
});

test('the PHP SDK is complete and passes a syntax check where PHP is available', () => {
  const files = readdirSync(`${root}sdks/php/src`).filter((f) => f.endsWith('.php'));
  for (const name of ['Client', 'Webhook', 'EzCallingException', 'AuthenticationException', 'PermissionException', 'PlanLimitException', 'NotFoundException', 'ConflictException', 'ValidationException', 'RateLimitException', 'ServerException', 'ConnectionException', 'SignatureVerificationException']) {
    assert.ok(files.includes(`${name}.php`), `${name}.php exists`);
    const code = readFileSync(`${root}sdks/php/src/${name}.php`, 'utf8');
    assert.match(code, /^<\?php\n\ndeclare\(strict_types=1\);/); assert.match(code, /namespace EzCalling;/);
    assert.match(code, new RegExp(`(final )?class ${name}\\b`), `${name} is declared in its own file`);
    if (hasPhp) assert.equal(spawnSync('php', ['-l', `${root}sdks/php/src/${name}.php`]).status, 0, `${name}.php has no syntax errors`);
  }
  const base = readFileSync(`${root}sdks/php/src/EzCallingException.php`, 'utf8');
  for (const cls of ['AuthenticationException', 'PermissionException', 'PlanLimitException', 'NotFoundException', 'ConflictException', 'ValidationException', 'RateLimitException', 'ServerException']) assert.match(base, new RegExp(`new ${cls}\\(`), `${cls} is raised for its status`);
  assert.equal(SDKS.find((s) => s.id === 'php').tested, false, 'the catalog says the PHP SDK has not been run here');
});
