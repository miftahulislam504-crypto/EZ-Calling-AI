import { createHmac, timingSafeEqual } from 'node:crypto';
import { SignatureVerificationError } from './errors.mjs';

/** The header that carries the signature: t=<unix seconds>,v1=<hex>[,v1=<hex>]. Several v1 values appear while a signing secret is being rotated. */
export const SIGNATURE_HEADER = 'x-vap-signature';

export const signBody = (secret, timestamp, body) => createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

/** The signature header for a body, as the platform sends it. Used by the client to sign requests and by tests. */
export const buildSignatureHeader = (secret, body, timestamp = Math.floor(Date.now() / 1000)) => `t=${timestamp},v1=${signBody(secret, timestamp, body)}`;

function parseHeader(header) {
  if (typeof header !== 'string' || !header || header.length > 1024) return null;
  let timestamp = null; const signatures = [];
  for (const part of header.split(',')) {
    const i = part.indexOf('='); if (i < 1) return null;
    const key = part.slice(0, i).trim(); const value = part.slice(i + 1).trim();
    if (key === 't' && /^\d{9,12}$/.test(value)) timestamp = Number(value);
    else if (key === 'v1' && /^[0-9a-f]{64}$/i.test(value)) signatures.push(value.toLowerCase());
  }
  return timestamp !== null && signatures.length ? { timestamp, signatures } : null;
}

/**
 * Check a webhook. `payload` must be the exact bytes received (the raw request body), not a re-serialised object.
 * @param {{ payload: string | Buffer, header: string | null | undefined, secret?: string, secrets?: string[], toleranceSeconds?: number, now?: number }} input
 * @returns {{ valid: boolean, reason?: string, timestamp?: number }}
 */
export function verifyWebhookSignature({ payload, header, secret, secrets, toleranceSeconds = 300, now = Date.now() }) {
  const keys = secrets ?? (secret ? [secret] : []);
  if (!keys.length) throw new TypeError('Give the signing secret');
  if (!header) return { valid: false, reason: 'missing_header' };
  const parsed = parseHeader(header);
  if (!parsed) return { valid: false, reason: 'malformed' };
  if (Math.abs(now / 1000 - parsed.timestamp) > toleranceSeconds) return { valid: false, reason: 'timestamp_out_of_tolerance', timestamp: parsed.timestamp };
  const body = Buffer.isBuffer(payload) ? payload.toString('utf8') : String(payload);
  for (const key of keys) {
    const expected = Buffer.from(signBody(key, parsed.timestamp, body), 'hex');
    for (const given of parsed.signatures) { const candidate = Buffer.from(given, 'hex'); if (candidate.length === expected.length && timingSafeEqual(candidate, expected)) return { valid: true, timestamp: parsed.timestamp }; }
  }
  return { valid: false, reason: 'no_matching_signature', timestamp: parsed.timestamp };
}

/** Verify a webhook and return its parsed JSON, or throw SignatureVerificationError. */
export function constructWebhookEvent(input) {
  const r = verifyWebhookSignature(input);
  if (!r.valid) throw new SignatureVerificationError(`The webhook signature is not valid (${r.reason})`, { code: r.reason });
  try { return JSON.parse(Buffer.isBuffer(input.payload) ? input.payload.toString('utf8') : String(input.payload)); } catch { throw new SignatureVerificationError('The webhook body is not valid JSON', { code: 'invalid_body' }); }
}
