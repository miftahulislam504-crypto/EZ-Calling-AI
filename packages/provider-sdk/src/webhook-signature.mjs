import { createHmac, timingSafeEqual } from 'node:crypto';

// Generic HMAC-SHA256 helper (plan sections 4.2 and 11.3: signed webhooks, timestamp and
// replay protection). Provider-specific schemes are handled by Phase 3 adapters.

export function computeSignature(secret, body, timestamp) {
  const payload = timestamp === undefined ? body : `${timestamp}.${body}`;
  return createHmac('sha256', secret).update(payload).digest('hex');
}

/**
 * @param {{secret: string, body: string, signature?: string, timestamp?: string|number,
 *          toleranceSeconds?: number, now?: number}} input
 */
export function verifySignature({ secret, body, signature, timestamp, toleranceSeconds, now = Date.now() }) {
  if (!secret || typeof signature !== 'string' || signature.length === 0) return false;

  if (toleranceSeconds !== undefined) {
    if (timestamp === undefined) return false;
    const ts = Number(timestamp);
    if (!Number.isFinite(ts)) return false;
    if (Math.abs(now / 1000 - ts) > toleranceSeconds) return false;
  }

  const expected = Buffer.from(computeSignature(secret, body, timestamp), 'hex');
  const given = Buffer.from(signature.startsWith('sha256=') ? signature.slice(7) : signature, 'hex');
  if (given.length === 0 || given.length !== expected.length) return false;
  return timingSafeEqual(expected, given);
}
