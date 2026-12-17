import test from 'node:test';
import assert from 'node:assert/strict';
import { maskPhone, normalizePhone, v, validate } from '../../packages/validation/src/index.mjs';

test('object schemas are strict: unknown keys are rejected, optional fields may be absent', () => {
  const schema = v.object({ name: v.string({ min: 1, max: 5 }), age: v.optional(v.integer({ min: 0 })) });
  assert.deepEqual(validate(schema, { name: 'Ann' }), { ok: true, value: { name: 'Ann' } });
  const bad = validate(schema, { name: 'Ann', role: 'admin' });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.errors, [{ path: 'role', message: 'is not an allowed field' }]);
  assert.equal(validate(schema, { name: '' }).errors[0].message, 'is required');
  assert.equal(validate(schema, { name: 'Toolong' }).ok, false);
  assert.equal(validate(schema, null).ok, false);
  assert.equal(validate(schema, []).ok, false);
});

test('strings are trimmed, reject control characters, and passwords can opt out of trimming', () => {
  assert.equal(validate(v.string({ min: 1 }), '  hi  ').value, 'hi');
  assert.equal(validate(v.string({ trim: false }), '  hi  ').value, '  hi  ');
  assert.equal(validate(v.string(), 'a\u0000b').ok, false);
  assert.equal(validate(v.string({ pattern: /^\d+$/ }), 'abc').ok, false);
});

test('email, uuid, enum, timezone, locale, integer and boolean formats', () => {
  assert.equal(validate(v.email(), 'a@b.co').ok, true);
  for (const bad of ['a@b', 'no-at.com', 'a b@c.com', '@c.com', 'a@.com']) assert.equal(validate(v.email(), bad).ok, false, bad);
  assert.equal(validate(v.uuid(), '5D2B7C52-8B0E-4E0E-9F0A-1B2C3D4E5F60').value, '5d2b7c52-8b0e-4e0e-9f0a-1b2c3d4e5f60');
  assert.equal(validate(v.uuid(), 'x').ok, false);
  assert.equal(validate(v.oneOf(['a', 'b']), 'c').ok, false);
  assert.equal(validate(v.timezone(), 'Asia/Dhaka').ok, true);
  assert.equal(validate(v.timezone(), 'Mars/Olympus').ok, false);
  assert.equal(validate(v.timezone(), '../etc/passwd').ok, false);
  assert.equal(validate(v.locale(), 'bn-BD').ok, true);
  assert.equal(validate(v.locale(), 'xx').ok, false);
  assert.equal(validate(v.integer({ min: 1, max: 5 }), '3').value, 3);
  assert.equal(validate(v.integer({ min: 1, max: 5 }), 9).ok, false);
  assert.equal(validate(v.integer(), 1.5).ok, false);
  assert.equal(validate(v.boolean(), 'true').ok, false);
});

test('arrays validate each item and report indexed paths', () => {
  const r = validate(v.array(v.integer(), { max: 2 }), [1, 'x']);
  assert.equal(r.ok, false);
  assert.equal(r.errors[0].path, '[1]');
  assert.equal(validate(v.array(v.integer(), { max: 2 }), [1, 2, 3]).ok, false);
});

test('Bangladesh phone numbers normalise to E.164 from every common format', () => {
  for (const input of ['01712345678', '8801712345678', '+8801712345678', '+880 1712-345678', '008801712345678', '1712345678', ' (017) 1234 5678 ']) {
    const r = normalizePhone(input);
    assert.deepEqual(r, { valid: true, e164: '+8801712345678', country: 'BD', kind: 'mobile' }, input);
  }
  for (const prefix of ['013', '014', '015', '016', '017', '018', '019']) assert.equal(normalizePhone(`${prefix}12345678`).valid, true, prefix);
});

test('invalid numbers are rejected with a reason', () => {
  assert.equal(normalizePhone('').reason, 'empty');
  assert.equal(normalizePhone(null).reason, 'empty');
  assert.equal(normalizePhone('abc').reason, 'invalid_characters');
  assert.equal(normalizePhone('01212345678').reason, 'not_bd_mobile'); // 012 is not a mobile range
  assert.equal(normalizePhone('+88029876543').reason, 'not_bd_mobile'); // landline
  assert.equal(normalizePhone('0171234').valid, false);
  assert.equal(normalizePhone('+1234567890123456').valid, false);
});

test('numbers from other countries are accepted in E.164 form only', () => {
  assert.deepEqual(normalizePhone('+14155552671'), { valid: true, e164: '+14155552671', country: null, kind: 'other' });
  assert.equal(normalizePhone('+44 20 7946 0958').e164, '+442079460958');
});

test('phone masking keeps only the prefix and the last three digits', () => {
  assert.equal(maskPhone('+8801712345678'), '+8801******678');
  assert.equal(maskPhone('+14155552671'), '+14******671');
  assert.equal(maskPhone('not a phone'), '[invalid-phone]');
});
