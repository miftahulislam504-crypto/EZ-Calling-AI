import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const KEY_LENGTH = 64;
export const PRODUCTION_SCRYPT_N = 2 ** 15;

const COMMON = new Set([
  'password1234', 'password12345', 'passw0rd12345', 'qwertyuiop12', 'qwerty123456', '123456789012', '1234567890123',
  'iloveyou1234', 'letmein12345', 'welcome12345', 'administrator', 'admin1234567', 'changeme1234', 'bangladesh123',
  'dhaka1234567', 'abcdefghijkl', 'abc123456789', 'password!234', 'p@ssw0rd1234', 'voiceautomation', 'monkey123456',
]);

function derive(password, salt, N, r, p) {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, { N, r, p, maxmem: 256 * N * r }, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

/** @returns {Promise<string>} `scrypt$N$r$p$salt$hash` (base64url fields) */
export async function hashPassword(password, { N = PRODUCTION_SCRYPT_N, r = 8, p = 1 } = {}) {
  const salt = randomBytes(16);
  const key = await derive(password, salt, N, r, p);
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifyPassword(password, stored) {
  const parts = typeof stored === 'string' ? stored.split('$') : [];
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, salt, hash] = parts;
  const expected = Buffer.from(hash, 'base64url');
  const actual = await derive(password, Buffer.from(salt, 'base64url'), Number(n), Number(r), Number(p));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** True when the stored hash uses weaker parameters than the current target. */
export function needsRehash(stored, { N = PRODUCTION_SCRYPT_N } = {}) {
  const parts = typeof stored === 'string' ? stored.split('$') : [];
  return parts.length !== 6 || parts[0] !== 'scrypt' || Number(parts[1]) < N;
}

/**
 * Password policy in the NIST 800-63B style: length over composition rules, blocklist, no personal identifiers.
 * @returns {string[]} list of problems; empty when acceptable
 */
export function checkPasswordPolicy(password, { email = '', name = '', minLength = 12, maxLength = 128 } = {}) {
  const problems = [];
  if (typeof password !== 'string') return ['must be a string'];
  if (password.length < minLength) problems.push(`must be at least ${minLength} characters`);
  if (password.length > maxLength) problems.push(`must be at most ${maxLength} characters`);
  const lower = password.toLowerCase();
  if (COMMON.has(lower)) problems.push('is too common');
  if (/^(.)\1+$/.test(password)) problems.push('must not repeat a single character');
  const local = email.split('@')[0]?.toLowerCase() ?? '';
  if (local.length >= 4 && lower.includes(local)) problems.push('must not contain your email name');
  for (const part of name.toLowerCase().split(/\s+/)) {
    if (part.length >= 4 && lower.includes(part)) { problems.push('must not contain your name'); break; }
  }
  return problems;
}

/** A well-formed hash of a random password, used to equalise timing when the account does not exist. */
export async function createDummyHash(params) {
  return hashPassword(randomBytes(16).toString('hex'), params);
}
