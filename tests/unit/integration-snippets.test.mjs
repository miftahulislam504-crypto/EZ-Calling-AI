import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { VERIFY_NODE, VERIFY_PYTHON, VERIFY_PHP, SEND_ORDER_CURL, SIGN_REQUEST_NODE } from '../../apps/dashboard/public/assets/lib/snippets.js';
import { buildSignatureHeader } from '../../packages/security/src/index.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vap-snippets-'));
const BODY = '{"id":"evt_1","type":"order.confirmed","data":{"order_id":"ORD-1"}}';
const now = () => Math.floor(Date.now() / 1000);

test('the documented Node verification works against the signatures the platform sends', async () => {
  fs.writeFileSync(path.join(dir, 'verify.mjs'), VERIFY_NODE);
  const { verifyWebhook } = await import(pathToFileURL(path.join(dir, 'verify.mjs')).href);
  const header = buildSignatureHeader(['whsec_new', 'whsec_old'], now(), BODY);
  assert.equal(verifyWebhook(BODY, header, ['whsec_new']), true);
  assert.equal(verifyWebhook(BODY, header, ['whsec_old']), true, 'during rotation either secret verifies');
  assert.equal(verifyWebhook(BODY, header, ['whsec_other']), false);
  assert.equal(verifyWebhook(`${BODY} `, header, ['whsec_new']), false);
  assert.equal(verifyWebhook(BODY, buildSignatureHeader(['whsec_new'], now() - 600, BODY), ['whsec_new']), false, 'old timestamps are refused');
  assert.equal(verifyWebhook(BODY, undefined, ['whsec_new']), false);
  assert.equal(verifyWebhook(BODY, 'nonsense', ['whsec_new']), false);
});

test('the documented Python verification works against the same signatures', { skip: spawnSync('python3', ['--version']).status !== 0 && 'python3 is not installed' }, () => {
  fs.writeFileSync(path.join(dir, 'verify_webhook.py'), VERIFY_PYTHON);
  const run = (header, secret, body = BODY) => spawnSync('python3', ['-c', `
import json, sys
sys.path.insert(0, ${JSON.stringify(dir)})
from verify_webhook import verify_webhook
args = json.loads(sys.stdin.read())
print(verify_webhook(args["body"].encode(), args["header"], args["secrets"]))`], { input: JSON.stringify({ body, header, secrets: [secret] }), encoding: 'utf8' }).stdout.trim();
  const header = buildSignatureHeader(['whsec_new', 'whsec_old'], now(), BODY);
  assert.equal(run(header, 'whsec_new'), 'True');
  assert.equal(run(header, 'whsec_old'), 'True');
  assert.equal(run(header, 'whsec_other'), 'False');
  assert.equal(run(header, 'whsec_new', `${BODY} `), 'False');
  assert.equal(run(buildSignatureHeader(['whsec_new'], now() - 600, BODY), 'whsec_new'), 'False');
});

test('the PHP example uses the constant-time comparison and the raw body', () => {
  assert.match(VERIFY_PHP, /hash_equals/);
  assert.match(VERIFY_PHP, /php:\/\/input/);
  assert.match(VERIFY_PHP, /hash_hmac\('sha256', \$timestamp \. '\.' \. \$rawBody/);
});

test('the documented request signing matches what the platform verifies', async () => {
  const { verifySignatureHeader } = await import('../../packages/security/src/index.mjs');
  const event = { event_id: 'evt_1' };
  const SIGNING_SECRET = 'whsec_site'; const API_KEY = 'vap_test_x';
  let sent;
  const fetchStub = async (url, init) => { sent = init; return { ok: true }; };
  const code = SIGN_REQUEST_NODE.replace("import crypto from 'node:crypto';", '').replace(/await fetch/, 'await fetchStub');
  await new Function('crypto', 'event', 'SIGNING_SECRET', 'API_KEY', 'fetchStub', `return (async () => { ${code} })();`)((await import('node:crypto')).default, event, SIGNING_SECRET, API_KEY, fetchStub);
  assert.equal(sent.headers.authorization, `Bearer ${API_KEY}`);
  assert.equal(verifySignatureHeader({ header: sent.headers['x-vap-signature'], secrets: [SIGNING_SECRET], body: sent.body }).valid, true);
});

test('the curl example sends exactly the fields the order schema accepts', async () => {
  const json = JSON.parse(/-d '([\s\S]*)'$/.exec(SEND_ORDER_CURL)[1]);
  const { validate } = await import('../../packages/validation/src/index.mjs');
  const { orderFullSchema } = await import('../../apps/api/src/common/event-schemas.mjs');
  const result = validate(orderFullSchema, json);
  assert.ok(result.ok, JSON.stringify(result.errors));
  assert.match(SEND_ORDER_CURL, /Idempotency-Key/);
});
