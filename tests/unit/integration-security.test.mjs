import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSignatureHeader, checkWebhookUrl, generateApiKey, generateSigningSecret, hashApiKey, isPrivateAddress, parseApiKey, parseSignatureHeader, postWebhook, secretHint, signPayload, verifySignatureHeader,
} from '../../packages/security/src/index.mjs';

const NOW = 1_700_000_000;
const BODY = '{"id":"evt_1","type":"call.completed"}';

test('a signature verifies for the exact body, secret and a fresh timestamp only', () => {
  const header = buildSignatureHeader(['whsec_a'], NOW, BODY);
  const ok = (over = {}) => verifySignatureHeader({ header, secrets: ['whsec_a'], body: BODY, nowMs: NOW * 1000, ...over });
  assert.equal(ok().valid, true);
  assert.equal(ok({ body: `${BODY} ` }).valid, false, 'a single extra byte breaks it');
  assert.equal(ok({ secrets: ['whsec_b'] }).reason, 'no_matching_signature');
  assert.equal(ok({ nowMs: (NOW + 301) * 1000 }).reason, 'timestamp_out_of_tolerance');
  assert.equal(ok({ nowMs: (NOW - 301) * 1000 }).reason, 'timestamp_out_of_tolerance');
  assert.equal(ok({ nowMs: (NOW + 299) * 1000 }).valid, true);
  assert.equal(ok({ header: undefined }).reason, 'missing_header');
  for (const bad of ['', 'garbage', 't=abc,v1=00', `t=${NOW}`, `t=${NOW},v1=zz`, `v1=${'a'.repeat(64)}`, `t=${NOW},v1=${'a'.repeat(63)}`]) assert.ok(['missing_header', 'malformed'].includes(ok({ header: bad }).reason), bad);
  assert.equal(parseSignatureHeader('x'.repeat(2000)), null);
});

test('a signature is bound to its timestamp, so a captured signature cannot be reused with a new one', () => {
  const sig = signPayload('whsec_a', NOW, BODY);
  const forged = `t=${NOW + 10},v1=${sig}`;
  assert.equal(verifySignatureHeader({ header: forged, secrets: ['whsec_a'], body: BODY, nowMs: (NOW + 10) * 1000 }).valid, false);
});

test('during rotation either the old or the new secret verifies', () => {
  const header = buildSignatureHeader(['whsec_new', 'whsec_old'], NOW, BODY);
  assert.equal(parseSignatureHeader(header).signatures.length, 2);
  for (const secret of ['whsec_new', 'whsec_old']) assert.equal(verifySignatureHeader({ header, secrets: [secret], body: BODY, nowMs: NOW * 1000 }).valid, true);
  assert.equal(verifySignatureHeader({ header, secrets: ['whsec_other'], body: BODY, nowMs: NOW * 1000 }).valid, false);
});

test('API keys have a parseable format, a lookup prefix and a stored hash, and are unique', () => {
  const seen = new Set();
  for (const environment of ['test', 'live']) {
    const k = generateApiKey(environment);
    assert.match(k.key, new RegExp(`^vap_${environment}_[a-z2-9]{8}_[A-Za-z0-9_-]{43}$`));
    assert.deepEqual(parseApiKey(k.key), { environment, prefix: k.prefix });
    assert.equal(k.hash, hashApiKey(k.key));
    assert.ok(!k.hash.includes(k.key.slice(18)));
    seen.add(k.key);
  }
  for (let i = 0; i < 200; i += 1) seen.add(generateApiKey('test').key);
  assert.equal(seen.size, 202);
  assert.throws(() => generateApiKey('staging'));
  for (const bad of [null, '', 'vap_test_', 'vap_prod_abcdefgh_' + 'a'.repeat(43), `vap_test_ABCDEFGH_${'a'.repeat(43)}`, `vap_test_abcdefgh_${'a'.repeat(44)}`, 'x'.repeat(500)]) assert.equal(parseApiKey(bad), null);
});

test('signing secrets are long, random, prefixed, and shown only as a short hint', () => {
  const a = generateSigningSecret();
  assert.match(a, /^whsec_[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a, generateSigningSecret());
  assert.equal(secretHint(a), `...${a.slice(-4)}`);
});

test('private, loopback, link-local and reserved addresses are recognised, including IPv6 and mapped forms', () => {
  for (const ip of ['127.0.0.1', '10.0.0.1', '172.16.5.4', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '198.18.0.1', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:10.0.0.1', '::ffff:127.0.0.1', 'not-an-ip']) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '172.15.0.1', '203.0.113.5', '2606:4700:4700::1111', '::ffff:8.8.8.8']) assert.equal(isPrivateAddress(ip), false, ip);
});

test('webhook URL policy: https and public by default, relaxed only by explicit policy', () => {
  const strict = { allowHttp: false, allowPrivate: false };
  for (const url of ['http://example.com/h', 'https://127.0.0.1/h', 'https://169.254.169.254/latest/meta-data', 'https://[::1]/h', 'https://localhost/h', 'https://app.localhost/h', 'https://db.internal/h', 'https://printer.local/h', 'https://intranet/h', 'https://u:p@example.com/h', 'https://example.com/h#frag', 'ftp://example.com/h', 'javascript:alert(1)', 'not a url', '', `https://example.com/${'a'.repeat(2100)}`]) {
    assert.equal(checkWebhookUrl(url, strict).ok, false, url.slice(0, 60));
  }
  assert.equal(checkWebhookUrl('https://shop.example.com:8443/hooks/vap?x=1', strict).ok, true);
  assert.equal(checkWebhookUrl('http://localhost:4000/h', { allowHttp: true, allowPrivate: true }).ok, true);
  assert.equal(checkWebhookUrl('http://example.com/h', { allowHttp: true }).ok, true);
  assert.equal(checkWebhookUrl('https://10.0.0.1/h', { allowHttp: true }).ok, false, 'insecure allowance does not open private targets');
});

test('the delivery client refuses a destination that resolves to a private address and never sends the body', async () => {
  const lookup = (host, options, cb) => (options?.all ? cb(null, [{ address: '192.168.0.10', family: 4 }]) : cb(null, '192.168.0.10', 4));
  const result = await postWebhook(new URL('https://hook.example.com/x'), { headers: {}, body: '{}', lookup, timeoutMs: 1000 });
  assert.equal(result.outcome, 'blocked');
  assert.equal(result.statusCode, null);
  const mixed = (host, options, cb) => cb(null, [{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }]);
  assert.equal((await postWebhook(new URL('https://hook.example.com/x'), { headers: {}, body: '{}', lookup: mixed, timeoutMs: 1000 })).outcome, 'blocked', 'one private answer is enough to refuse');
});
