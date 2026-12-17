import test from 'node:test';
import assert from 'node:assert/strict';
import {
  base32Decode, base32Encode, checkPasswordPolicy, createSecretBox, generateRecoveryCodes, hashPassword, hashRecoveryCode,
  hmacSha256Hex, hotp, needsRehash, otpauthUri, randomToken, safeEqual, sha256Hex, totp, verifyPassword, verifyTotp,
} from '../../packages/security/src/index.mjs';

test('password hashing uses a random salt, verifies correctly and rejects tampered or malformed hashes', async () => {
  const a = await hashPassword('correct horse battery', { N: 1024 });
  const b = await hashPassword('correct horse battery', { N: 1024 });
  assert.notEqual(a, b);
  assert.match(a, /^scrypt\$1024\$8\$1\$/);
  assert.equal(await verifyPassword('correct horse battery', a), true);
  assert.equal(await verifyPassword('correct horse batterz', a), false);
  assert.equal(await verifyPassword('x', 'plaintext'), false);
  assert.equal(await verifyPassword('x', undefined), false);
  const flipFirst = (text) => (text[0] === 'A' ? 'B' : 'A') + text.slice(1);
  const parts = a.split('$');
  assert.equal(await verifyPassword('correct horse battery', [...parts.slice(0, 5), flipFirst(parts[5])].join('$')), false);
});

test('rehash is requested only for weaker parameters', async () => {
  const weak = await hashPassword('pw', { N: 1024 });
  assert.equal(needsRehash(weak, { N: 32768 }), true);
  assert.equal(needsRehash(weak, { N: 1024 }), false);
  assert.equal(needsRehash('garbage'), true);
});

test('password policy: length, blocklist, repeated characters and personal identifiers', () => {
  assert.deepEqual(checkPasswordPolicy('a-fine-long-passphrase', { email: 'ann@example.com', name: 'Ann' }), []);
  assert.ok(checkPasswordPolicy('short').some((p) => /at least 12/.test(p)));
  assert.ok(checkPasswordPolicy('Password12345').some((p) => /common/.test(p)));
  assert.ok(checkPasswordPolicy('aaaaaaaaaaaaaaa').some((p) => /repeat/.test(p)));
  assert.ok(checkPasswordPolicy('johnsmith-is-great', { email: 'johnsmith@example.com' }).some((p) => /email/.test(p)));
  assert.ok(checkPasswordPolicy('my-name-is-jonathan', { name: 'Jonathan Smith' }).some((p) => /name/.test(p)));
  assert.ok(checkPasswordPolicy('x'.repeat(200)).some((p) => /at most/.test(p)));
  // Spaces and unicode are fine: length matters, not composition.
  assert.deepEqual(checkPasswordPolicy('four words in a row'), []);
});

test('TOTP matches the RFC 6238 SHA-1 test vectors', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  const vectors = [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037']];
  for (const [seconds, expected] of vectors) assert.equal(hotp(secret, Math.floor(seconds / 30), { digits: 8 }), expected, String(seconds));
});

test('TOTP verification honours the window, rejects bad input and prevents replay', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  const now = 1_700_000_000_000;
  const code = totp(secret, now);
  const step = verifyTotp(secret, code, { nowMs: now });
  assert.equal(typeof step, 'number');
  assert.equal(verifyTotp(secret, code, { nowMs: now + 30_000 }), step); // previous step accepted (window 1)
  assert.equal(verifyTotp(secret, code, { nowMs: now + 90_000 }), null); // too old
  assert.equal(verifyTotp(secret, code, { nowMs: now, lastUsedStep: step }), null); // replay
  for (const bad of ['', '12345', '1234567', 'abcdef', null, 123456]) assert.equal(verifyTotp(secret, bad, { nowMs: now }), null);
});

test('base32 round-trips and rejects invalid characters; otpauth URI is well formed', () => {
  const bytes = Buffer.from('hello world, this is a secret');
  assert.deepEqual(base32Decode(base32Encode(bytes)), bytes);
  assert.throws(() => base32Decode('not*valid'));
  const uri = otpauthUri({ secret: 'ABCDEFGH', account: 'ann@example.com', issuer: 'Voice Automation' });
  assert.match(uri, /^otpauth:\/\/totp\/Voice%20Automation%3Aann%40example\.com\?secret=ABCDEFGH&issuer=Voice%20Automation/);
});

test('recovery codes are unique, unambiguous and compared by hash', () => {
  const codes = generateRecoveryCodes(10);
  assert.equal(new Set(codes).size, 10);
  for (const c of codes) assert.match(c, /^[abcdefghjkmnpqrstuvwxyz23456789]{5}-[abcdefghjkmnpqrstuvwxyz23456789]{5}$/);
  assert.equal(hashRecoveryCode(codes[0].toUpperCase()), hashRecoveryCode(` ${codes[0]} `));
  assert.notEqual(hashRecoveryCode(codes[0]), hashRecoveryCode(codes[1]));
});

test('secret box: authenticated, context-bound, rotation aware', () => {
  const k1 = { id: 'k1', key: Buffer.alloc(32, 1) };
  const k2 = { id: 'k2', key: Buffer.alloc(32, 2) };
  const box = createSecretBox([k1]);
  const sealed = box.seal('top secret', 'user:42:totp');
  assert.notEqual(sealed, box.seal('top secret', 'user:42:totp')); // random IV
  assert.equal(box.open(sealed, 'user:42:totp'), 'top secret');
  assert.throws(() => box.open(sealed, 'user:43:totp')); // moved to another row
  const sp = sealed.split('.');
  assert.throws(() => box.open([...sp.slice(0, 4), (sp[4][0] === 'A' ? 'B' : 'A') + sp[4].slice(1)].join('.'), 'user:42:totp')); // tampered ciphertext
  assert.throws(() => box.open([...sp.slice(0, 3), (sp[3][0] === 'A' ? 'B' : 'A') + sp[3].slice(1), sp[4]].join('.'), 'user:42:totp')); // tampered tag
  assert.throws(() => createSecretBox([{ id: 'x', key: Buffer.alloc(16) }]));
  assert.throws(() => createSecretBox([]));
  const rotated = createSecretBox([k2, k1]);
  assert.equal(rotated.open(sealed, 'user:42:totp'), 'top secret'); // old data still readable
  assert.equal(rotated.needsRotation(sealed), true);
  assert.equal(rotated.needsRotation(rotated.seal('x', 'user:1:totp')), false);
  assert.throws(() => createSecretBox([k2]).open(sealed, 'user:42:totp')); // key removed
});

test('token helpers: size, uniqueness, hashing and constant-time comparison', () => {
  assert.equal(Buffer.from(randomToken(), 'base64url').length, 32);
  assert.notEqual(randomToken(), randomToken());
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(hmacSha256Hex('key', 'The quick brown fox jumps over the lazy dog'), 'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8');
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'abcd'), false);
});
