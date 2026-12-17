import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

export const newId = () => randomUUID();

/** URL-safe random token with 256 bits of entropy by default. */
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

export const sha256Hex = (value) => createHash('sha256').update(value).digest('hex');

export const hmacSha256Hex = (key, message) => createHmac('sha256', key).update(message).digest('hex');

/** Constant-time string comparison that does not leak length through an early return. */
export function safeEqual(a, b) {
  const left = createHash('sha256').update(String(a)).digest();
  const right = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(left, right);
}
