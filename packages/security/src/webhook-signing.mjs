import { createHmac, timingSafeEqual } from 'node:crypto';

// Signed webhook scheme (plan sections 4.2 and 11.3), used in both directions:
//   header  x-vap-signature: t=<unix seconds>,v1=<hex>[,v1=<hex>]
//   v1      HMAC-SHA256(secret, "<t>.<raw body>")
// Several v1 values appear while a secret is being rotated; a receiver accepts the request when any of them matches.

export const signPayload = (secret, timestamp, body) => createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

/** @param {string[]} secrets newest first @param {number} timestamp unix seconds @param {string} body exact bytes sent */
export function buildSignatureHeader(secrets, timestamp, body) {
  return [`t=${timestamp}`, ...secrets.map((secret) => `v1=${signPayload(secret, timestamp, body)}`)].join(',');
}

/** @returns {{ timestamp: number, signatures: string[] } | null} */
export function parseSignatureHeader(header) {
  if (typeof header !== 'string' || header.length === 0 || header.length > 1024) return null;
  let timestamp = null;
  const signatures = [];
  for (const part of header.split(',')) {
    const index = part.indexOf('=');
    if (index < 1) return null;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key === 't' && /^\d{9,12}$/.test(value)) timestamp = Number(value);
    else if (key === 'v1' && /^[0-9a-f]{64}$/i.test(value)) signatures.push(value.toLowerCase());
  }
  return timestamp !== null && signatures.length > 0 ? { timestamp, signatures } : null;
}

/**
 * Verify a signature header against the exact raw body.
 * @param {{ header?: string, secrets: string[], body: string, toleranceSeconds?: number, nowMs?: number }} input
 * @returns {{ valid: boolean, reason?: 'missing_header' | 'malformed' | 'timestamp_out_of_tolerance' | 'no_matching_signature', timestamp?: number }}
 */
export function verifySignatureHeader({ header, secrets, body, toleranceSeconds = 300, nowMs = Date.now() }) {
  if (!header) return { valid: false, reason: 'missing_header' };
  const parsed = parseSignatureHeader(header);
  if (!parsed) return { valid: false, reason: 'malformed' };
  if (Math.abs(nowMs / 1000 - parsed.timestamp) > toleranceSeconds) return { valid: false, reason: 'timestamp_out_of_tolerance', timestamp: parsed.timestamp };
  for (const secret of secrets) {
    const expected = Buffer.from(signPayload(secret, parsed.timestamp, body), 'hex');
    for (const given of parsed.signatures) {
      const candidate = Buffer.from(given, 'hex');
      if (candidate.length === expected.length && timingSafeEqual(candidate, expected)) return { valid: true, timestamp: parsed.timestamp };
    }
  }
  return { valid: false, reason: 'no_matching_signature', timestamp: parsed.timestamp };
}
