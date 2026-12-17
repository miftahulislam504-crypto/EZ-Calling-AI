import { createHmac, timingSafeEqual } from 'node:crypto';

// Proof that an inbound request came from the connected system. Four schemes:
//   hmac_sha256         HMAC-SHA256 of the raw body, hex or base64, in a header the other system chooses (WooCommerce, Shopify and many others)
//   platform_signature  the platform's own signed format with a timestamp (plan 11.3); checked by the function passed in as `platformVerify`
//   shared_header       a secret value in a header
//   bearer              a secret value as an Authorization bearer token
// Comparisons are constant time. During secret rotation several secrets are tried.

const safeEqual = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };

/**
 * @param {{ scheme: string, secrets: string[], headers: Record<string, string>, rawBody: string, header?: string, encoding?: 'hex' | 'base64', prefix?: string, platformVerify?: (input: { header: string, secrets: string[], body: string }) => { valid: boolean, reason?: string } }} input
 * @returns {{ valid: boolean, reason?: string }}
 */
export function verifyRequest({ scheme, secrets, headers, rawBody, header, encoding = 'hex', prefix = '', platformVerify }) {
  if (!Array.isArray(secrets) || secrets.length === 0) return { valid: false, reason: 'no_secret' };
  const lower = (name) => headers[String(name).toLowerCase()];
  if (scheme === 'hmac_sha256') {
    let given = lower(header || 'x-signature');
    if (typeof given !== 'string' || given.length === 0) return { valid: false, reason: 'missing_signature' };
    given = given.trim();
    if (prefix) { if (!given.startsWith(prefix)) return { valid: false, reason: 'bad_signature' }; given = given.slice(prefix.length); }
    for (const secret of secrets) {
      const expected = createHmac('sha256', secret).update(rawBody ?? '').digest(encoding);
      if (safeEqual(encoding === 'hex' ? given.toLowerCase() : given, expected)) return { valid: true };
    }
    return { valid: false, reason: 'bad_signature' };
  }
  if (scheme === 'shared_header') {
    const given = lower(header || 'x-signature');
    if (typeof given !== 'string' || given.length === 0) return { valid: false, reason: 'missing_signature' };
    return secrets.some((s) => safeEqual(given.trim(), s)) ? { valid: true } : { valid: false, reason: 'bad_signature' };
  }
  if (scheme === 'bearer') {
    const raw = lower('authorization');
    const m = typeof raw === 'string' ? /^Bearer\s+(.+)$/i.exec(raw.trim()) : null;
    if (!m) return { valid: false, reason: 'missing_signature' };
    return secrets.some((s) => safeEqual(m[1], s)) ? { valid: true } : { valid: false, reason: 'bad_signature' };
  }
  if (scheme === 'platform_signature') {
    if (typeof platformVerify !== 'function') return { valid: false, reason: 'unsupported_scheme' };
    const given = lower(header || 'x-vap-signature');
    if (typeof given !== 'string' || given.length === 0) return { valid: false, reason: 'missing_signature' };
    const r = platformVerify({ header: given, secrets, body: rawBody ?? '' });
    return r.valid ? { valid: true } : { valid: false, reason: r.reason ?? 'bad_signature' };
  }
  return { valid: false, reason: 'unsupported_scheme' };
}

/** Header names that carry credentials. They are never stored or shown. */
export const CREDENTIAL_HEADERS = Object.freeze(['authorization', 'cookie', 'x-api-key', 'x-signature', 'x-vap-signature']);
